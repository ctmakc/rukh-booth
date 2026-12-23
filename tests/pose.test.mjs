import test from 'node:test';
import assert from 'node:assert/strict';
import { toBody, Slots, PoseCamera } from '../public/js/pose.js';

function landmarks() {
  const result = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }));
  result[0] = { x: 0.5, y: 0.25, visibility: 0.9 };
  result[11] = { x: 0.4, y: 0.4, visibility: 1 };
  result[12] = { x: 0.6, y: 0.4, visibility: 1 };
  result[23] = { x: 0.45, y: 0.7, visibility: 1 };
  result[24] = { x: 0.55, y: 0.7, visibility: 1 };
  return result;
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);
}

test('toBody mirrors body x while preserving point order, confidence, and pixel aspect ratio', () => {
  const input = landmarks();
  input[13] = { x: 0.35, y: 0.5, visibility: 0.4 };
  const body = toBody(input, 16 / 9);
  assert.equal(body.points.length, 13);
  assert.equal(body.conf.length, 13);
  close(body.x, 0.5);
  close(body.points[0][1], -1.5);
  close(body.points[1][0], 16 / 27);
  close(body.points[3][0], 8 / 9);
  close(body.points[3][1], -2 / 3);
  assert.equal(body.conf[0], 0.9);
  assert.equal(body.conf[3], 0.4);
  close((body.points[7][0] + body.points[8][0]) / 2, 0);
  close((body.points[7][1] + body.points[8][1]) / 2, 0);
  close(toBody(input, 1).points[1][0], 1 / 3);
});

test('toBody handles missing joints and unreliable or degenerate anchors', () => {
  const input = landmarks();
  input[15] = undefined;
  assert.deepEqual(toBody(input).points[5], [0, 0]);
  assert.equal(toBody(input).conf[5], 0);
  input[16].visibility = NaN;
  assert.equal(toBody(input).conf[6], 0);
  delete input[16].visibility;
  assert.equal(toBody(input).conf[6], 1);
  input[11].visibility = 0.2;
  assert.equal(toBody(input).conf[0], 0.2);
  input[11] = undefined;
  assert.ok(toBody(input).conf.every((value) => value === 0));
  close(toBody(input).x, 0.5);
  input[23] = undefined;
  assert.equal(toBody(input).x, null);
  const flat = landmarks();
  flat[11].y = flat[12].y = 0.7;
  assert.ok(toBody(flat).conf.every((value) => value === 0));
  close(toBody(flat).x, 0.5);
  assert.ok(toBody([]).conf.every((value) => value === 0));
  assert.throws(() => toBody(landmarks(), 0), RangeError);
});

test('toBody uses both axes when measuring a leaning torso', () => {
  const input = landmarks();
  input[11].x += 0.1;
  input[12].x += 0.1;
  const body = toBody(input, 2);
  const shoulderX = (body.points[1][0] + body.points[2][0]) / 2;
  const shoulderY = (body.points[1][1] + body.points[2][1]) / 2;
  close(Math.hypot(shoulderX, shoulderY), 1);
  assert.ok(shoulderX < 0);
});

test('toBody leaves slot x unmirrored and does not swap anatomical landmarks', () => {
  const input = landmarks();
  input.forEach(point => { point.x += 0.15; });
  input[15] = { x: 0.38, y: 0.3, visibility: 0.6 };
  input[16] = { x: 0.81, y: 0.6, visibility: 0.8 };
  const body = toBody(input);
  close(body.x, 0.65);
  close(body.points[5][0], 0.9);
  close(body.points[6][0], -8 / 15);
  close(body.points[5][1], -4 / 3);
  close(body.points[6][1], -1 / 3);
  assert.equal(body.conf[5], 0.6);
  assert.equal(body.conf[6], 0.8);
});

test('Slots initially assigns mirrored left-to-right and keeps identities across reordered detections', () => {
  const slots = new Slots(3);
  const left = { x: 0.8 }, right = { x: 0.2 };
  assert.deepEqual(slots.update([right, left]), [left, right, null]);
  const movedLeft = { x: 0.72 }, movedRight = { x: 0.28 };
  assert.deepEqual(slots.update([movedRight, movedLeft]), [movedLeft, movedRight, null]);
  assert.deepEqual(slots.update([movedRight]), [null, movedRight, null]);
  assert.deepEqual(slots.update([movedLeft, movedRight]), [movedLeft, movedRight, null]);
});

test('Slots makes a global match, reserves briefly missing players, and resets', () => {
  const slots = new Slots(2, { maxDistance: 0.3, maxMissing: 1 });
  slots.update([{ x: 0.7 }, { x: 0.4 }]);
  const flexible = { x: 0.5 }, onlyFirst = { x: 0.9 };
  assert.deepEqual(slots.update([flexible, onlyFirst]), [onlyFirst, flexible]);
  assert.deepEqual(slots.update([]), [null, null]);
  const newcomer = { x: 0.1 };
  assert.deepEqual(slots.update([newcomer]), [newcomer, null]);
  slots.reset();
  assert.deepEqual(slots.update([{ x: null }, { x: NaN }, { x: 0.2 }, { x: 0.8 }]).map((body) => body.x), [0.8, 0.2]);
});

function cameraHarness() {
  const streams = [];
  const calls = [];
  const models = [];
  const mediaDevices = {
    async getUserMedia(constraints) {
      calls.push(constraints);
      const track = { stopped: false, stop() { this.stopped = true; } };
      const stream = { track, getTracks: () => [track] };
      streams.push(stream);
      return stream;
    },
    async enumerateDevices() {
      return [{ kind: 'audioinput' }, { kind: 'videoinput', deviceId: 'cam' }];
    },
  };
  const delegates = [];
  const loadVision = async () => ({
    FilesetResolver: { forVisionTasks: async (path) => ({ path }) },
    PoseLandmarker: { async createFromOptions(files, options) {
      delegates.push({ files, options });
      if (options.baseOptions.delegate === 'GPU') throw new Error('GPU unavailable');
      const model = {
        closed: false,
        close() { this.closed = true; },
        detectForVideo(video, time) { return { landmarks: [landmarks()], video, time }; },
      };
      models.push(model);
      return model;
    } },
  });
  const video = { videoWidth: 1280, videoHeight: 720, srcObject: null, async play() {} };
  return { streams, calls, models, delegates, mediaDevices, loadVision, video };
}

test('PoseCamera requests only on start, falls back to CPU, detects, changes and stops', async () => {
  const h = cameraHarness();
  const camera = new PoseCamera(h.video, h);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(await camera.cameras(), [{ kind: 'videoinput', deviceId: 'cam' }]);
  await camera.start();
  assert.deepEqual(h.calls[0], { audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
  assert.deepEqual(h.delegates.map((item) => item.options.baseOptions.delegate), ['GPU', 'CPU']);
  assert.equal(h.delegates[0].files.path, '/vendor/mediapipe/wasm');
  assert.equal(h.delegates[0].options.baseOptions.modelAssetPath, '/models/pose_landmarker_lite.task');
  assert.equal(h.delegates[0].options.numPoses, 4);
  assert.equal(h.delegates[0].options.runningMode, 'VIDEO');
  const result = camera.detect(123);
  assert.equal(result.landmarks.length, 1);
  close(result.bodies[0].points[1][0], 16 / 27);
  await camera.change('cam');
  assert.equal(h.calls[1].video.deviceId.exact, 'cam');
  assert.equal(h.streams[0].track.stopped, true);
  assert.equal(h.models[0].closed, true);
  camera.stop();
  assert.equal(h.streams[1].track.stopped, true);
  assert.equal(h.models[1].closed, true);
  assert.equal(h.video.srcObject, null);
  assert.throws(() => camera.detect(124));
});

test('PoseCamera closes a stream that arrives after stop', async () => {
  const h = cameraHarness();
  let resolve;
  const pending = new Promise((done) => { resolve = done; });
  h.mediaDevices.getUserMedia = () => pending;
  const camera = new PoseCamera(h.video, h);
  const starting = camera.start();
  camera.stop();
  const track = { stopped: false, stop() { this.stopped = true; } };
  resolve({ getTracks: () => [track] });
  await assert.rejects(starting, { name: 'AbortError' });
  assert.equal(track.stopped, true);
  assert.equal(h.video.srcObject, null);
});

test('PoseCamera releases the stream on model failure', async () => {
  const h = cameraHarness();
  h.loadVision = async () => ({
    FilesetResolver: { forVisionTasks: async () => ({}) },
    PoseLandmarker: { createFromOptions: async () => { throw new Error('model failed'); } },
  });
  const camera = new PoseCamera(h.video, h);
  await assert.rejects(camera.start(), /model failed/);
  assert.equal(h.streams[0].track.stopped, true);
  assert.equal(h.video.srcObject, null);
});

test('PoseCamera keeps the GPU model when it loads successfully', async () => {
  const h = cameraHarness();
  const delegates = [];
  const model = { closed: false, close() { this.closed = true; } };
  h.loadVision = async () => ({
    FilesetResolver: { forVisionTasks: async () => ({}) },
    PoseLandmarker: { createFromOptions: async (files, options) => {
      delegates.push(options.baseOptions.delegate);
      return model;
    } },
  });
  const camera = new PoseCamera(h.video, h);
  await camera.start();
  assert.deepEqual(delegates, ['GPU']);
  camera.stop();
  assert.equal(model.closed, true);
});

test('PoseCamera closes a model that finishes loading after stop', async () => {
  const h = cameraHarness();
  let resolveModel;
  let modelRequested;
  const requested = new Promise((resolve) => { modelRequested = resolve; });
  h.loadVision = async () => ({
    FilesetResolver: { forVisionTasks: async () => ({}) },
    PoseLandmarker: { createFromOptions: () => {
      modelRequested();
      return new Promise((resolve) => { resolveModel = resolve; });
    } },
  });
  const camera = new PoseCamera(h.video, h);
  const starting = camera.start();
  await requested;
  camera.stop();
  const model = { closed: false, close() { this.closed = true; } };
  resolveModel(model);
  await assert.rejects(starting, { name: 'AbortError' });
  assert.equal(h.streams[0].track.stopped, true);
  assert.equal(model.closed, true);
});