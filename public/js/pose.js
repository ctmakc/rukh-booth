const INDICES = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

const validPoint = (point) => point && Number.isFinite(point.x) && Number.isFinite(point.y);
const confidence = (point) => validPoint(point)
  ? (point.visibility == null ? 1 : Number.isFinite(point.visibility)
    ? Math.max(0, Math.min(1, point.visibility)) : 0) : 0;

/**
 * Convert MediaPipe's 33 normalized landmarks to the 13-point body frame.
 * aspect is the source picture's width / height (default 1). Body x is
 * mirrored to match the coach; x is the unmirrored normalized hip centre for
 * Slots (null if hips are missing). Left/right names are anatomical. Confidence
 * is landmark visibility capped by the least visible torso anchor; absent visibility is 1.
 * Missing points and invalid torso frames have zero confidence.
 */
export function toBody(landmarks, aspect = 1) {
  if (!Number.isFinite(aspect) || aspect <= 0) throw new RangeError('aspect must be positive');
  const source = landmarks || [];
  const anchors = [source[11], source[12], source[23], source[24]];
  const hipsValid = validPoint(anchors[2]) && validPoint(anchors[3]);
  const x = hipsValid ? (anchors[2].x + anchors[3].x) / 2 : null;
  const empty = () => ({ points: INDICES.map(() => [0, 0]), conf: INDICES.map(() => 0), x });
  if (!anchors.every(validPoint)) return empty();

  const hipY = (anchors[2].y + anchors[3].y) / 2;
  const shoulderX = (anchors[0].x + anchors[1].x) / 2;
  const shoulderY = (anchors[0].y + anchors[1].y) / 2;
  const torso = Math.hypot((shoulderX - x) * aspect, shoulderY - hipY);
  if (torso < 1e-8 || !Number.isFinite(torso)) return empty();
  const anchorConf = Math.min(...anchors.map(confidence));
  return {
    points: INDICES.map((index) => validPoint(source[index])
      ? [(x - source[index].x) * aspect / torso, (source[index].y - hipY) / torso] : [0, 0]),
    conf: INDICES.map((index) => Math.min(anchorConf, confidence(source[index]))),
    x,
  };
}

/**
 * Track up to four bodies by their unmirrored normalized x position.
 * update(bodies) returns count entries (body or null). New bodies fill free
 * slots in mirrored left-to-right order; missing slots are reserved for
 * maxMissing updates (default 15). maxDistance (default .25) limits matching
 * in normalized x units. Position matching cannot identify crossing people.
 */
export class Slots {
  constructor(count = 4, { maxDistance = 0.25, maxMissing = 15 } = {}) {
    if (!Number.isInteger(count) || count < 1 || count > 4) throw new RangeError('count must be 1..4');
    if (!Number.isFinite(maxDistance) || maxDistance < 0) throw new RangeError('invalid maxDistance');
    if (!Number.isInteger(maxMissing) || maxMissing < 0) throw new RangeError('invalid maxMissing');
    this.count = count;
    this.maxDistance = maxDistance;
    this.maxMissing = maxMissing;
    this.reset();
  }

  reset() {
    this.tracks = Array(this.count).fill(null);
  }

  update(bodies) {
    const candidates = bodies.filter((body) => body && Number.isFinite(body.x))
      .slice().sort((a, b) => b.x - a.x);
    const active = this.tracks.map((track, i) => track ? i : -1).filter((i) => i >= 0);
    let best = null;

    // Maximize retained tracks first, then minimize total movement.
    const match = (index, used, pairs, distance) => {
      if (index === active.length) {
        if (!best || pairs.length > best.pairs.length ||
          (pairs.length === best.pairs.length && distance < best.distance)) {
          best = { pairs: pairs.slice(), distance };
        }
        return;
      }
      const slot = active[index];
      match(index + 1, used, pairs, distance);
      candidates.forEach((body, candidate) => {
        const delta = Math.abs(body.x - this.tracks[slot].x);
        if (used.has(candidate) || delta > this.maxDistance) return;
        used.add(candidate);
        pairs.push([slot, candidate]);
        match(index + 1, used, pairs, distance + delta);
        pairs.pop();
        used.delete(candidate);
      });
    };
    match(0, new Set(), [], 0);

    const output = Array(this.count).fill(null);
    const used = new Set();
    for (const [slot, candidate] of best.pairs) {
      const body = candidates[candidate];
      output[slot] = body;
      this.tracks[slot] = { x: body.x, missing: 0 };
      used.add(candidate);
    }
    for (const slot of active) {
      if (output[slot]) continue;
      if (++this.tracks[slot].missing > this.maxMissing) this.tracks[slot] = null;
    }
    candidates.forEach((body, candidate) => {
      if (used.has(candidate)) return;
      const slot = this.tracks.indexOf(null);
      if (slot < 0) return;
      output[slot] = body;
      this.tracks[slot] = { x: body.x, missing: 0 };
    });
    return output;
  }
}

function abortError() {
  return new DOMException('Camera start cancelled', 'AbortError');
}

/**
 * PoseCamera(video, {mediaDevices, loadVision}) controls a local camera.
 * The optional dependencies are for embedding/tests; defaults use browser APIs
 * and the bundled MediaPipe module. No permission is requested in the constructor.
 * cameras() lists video inputs; start(deviceId?) and change(deviceId) start one,
 * replacing any previous stream. stop() releases the stream and model.
 * detect(timestampMs = performance.now()) synchronously returns {landmarks,
 * bodies}, in matching order. Call only for fresh frames with increasing times,
 * after start resolves and the video has nonzero intrinsic dimensions.
 */
export class PoseCamera {
  constructor(video, { mediaDevices, loadVision = () => import('../vendor/mediapipe/vision_bundle.mjs') } = {}) {
    this.video = video;
    this.mediaDevices = mediaDevices;
    this.loadVision = loadVision;
    this.stream = null;
    this.model = null;
    this.generation = 0;
  }

  #devices() {
    return this.mediaDevices || globalThis.navigator?.mediaDevices;
  }

  async cameras() {
    const devices = await this.#devices().enumerateDevices();
    return devices.filter((device) => device.kind === 'videoinput');
  }

  async start(deviceId) {
    this.stop();
    const generation = this.generation;
    const check = () => { if (this.generation !== generation) throw abortError(); };
    try {
      const video = { width: { ideal: 1280 }, height: { ideal: 720 } };
      if (deviceId) video.deviceId = { exact: deviceId };
      const stream = await this.#devices().getUserMedia({ audio: false, video });
      if (this.generation !== generation) {
        stream.getTracks().forEach((track) => track.stop());
        throw abortError();
      }
      this.stream = stream;
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.srcObject = stream;
      await this.video.play();
      check();
      const { FilesetResolver, PoseLandmarker } = await this.loadVision();
      check();
      const files = await FilesetResolver.forVisionTasks('/vendor/mediapipe/wasm');
      check();
      const create = (delegate) => PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: '/models/pose_landmarker_lite.task', delegate },
        runningMode: 'VIDEO',
        numPoses: 4,
      });
      let model;
      try {
        model = await create('GPU');
      } catch (error) {
        check();
        model = await create('CPU');
      }
      if (this.generation !== generation) {
        model.close();
        throw abortError();
      }
      this.model = model;
    } catch (error) {
      if (this.generation === generation) this.stop();
      else if (error.name !== 'AbortError') throw abortError();
      throw error;
    }
  }

  change(deviceId) {
    return this.start(deviceId);
  }

  stop() {
    this.generation++;
    if (this.model) this.model.close();
    this.model = null;
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      if (this.video.srcObject === this.stream) this.video.srcObject = null;
    }
    this.stream = null;
  }

  detect(timestamp = performance.now()) {
    if (!this.model || !this.video.videoWidth || !this.video.videoHeight) {
      throw new Error('Camera and model must be ready before detection');
    }
    const result = this.model.detectForVideo(this.video, timestamp);
    const landmarks = result.landmarks || [];
    const aspect = this.video.videoWidth / this.video.videoHeight;
    return { landmarks, bodies: landmarks.map((pose) => toBody(pose, aspect)) };
  }
}