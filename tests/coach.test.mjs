import test from 'node:test';
import assert from 'node:assert/strict';
import { POINTS, ROUTINES, moveAt, poseAt } from '../public/js/coach.js';
import { Track } from '../public/js/music.js';

const limbs = [[1, 3], [3, 5], [2, 4], [4, 6], [7, 9], [9, 11], [8, 10], [10, 12], [7, 8], [1, 2]];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

test('routines expose the contracted identities and distinct eight-count moves', () => {
  assert.deepEqual(POINTS, ['head', 'lSho', 'rSho', 'lElb', 'rElb', 'lWri', 'rWri', 'lHip', 'rHip', 'lKne', 'rKne', 'lAnk', 'rAnk']);
  assert.deepEqual(ROUTINES.map(({ id, bpm, level }) => [id, bpm, level]), [
    ['tape-check', 100, 'easy'], ['side-out', 112, 'medium'], ['last-round', 124, 'hard']
  ]);
  const names = new Set();
  for (const routine of ROUTINES) {
    assert.ok(routine.title);
    assert.ok(routine.moves.length >= 8);
    for (let i = 0; i < routine.moves.length; i++) {
      const move = moveAt(routine, i * 8);
      names.add(move.name);
      assert.equal(move.count, 1);
      assert.equal(moveAt(routine, i * 8 + 7.9).count, 8);
    }
    assert.deepEqual(moveAt(routine, -1), moveAt(routine, routine.moves.length * 8 - 1));
  }
  assert.ok(names.size >= 8);
  assert.notDeepEqual(ROUTINES[0].moves, ROUTINES[1].moves);
  assert.notDeepEqual(ROUTINES[1].moves, ROUTINES[2].moves);
});

test('poses have fixed limb lengths, a centred hip frame and no feet below the floor', () => {
  for (const routine of ROUTINES) {
    const reference = poseAt(routine, 0);
    const lengths = limbs.map(([a, b]) => distance(reference[a], reference[b]));
    for (let beat = 0; beat < routine.moves.length * 8; beat += 0.125) {
      const points = poseAt(routine, beat);
      assert.equal(points.length, 13);
      assert.ok(points.every(point => point.length === 2 && point.every(Number.isFinite)));
      assert.ok(Math.abs((points[7][0] + points[8][0]) / 2) < 1e-10);
      assert.ok(Math.abs((points[7][1] + points[8][1]) / 2) < 1e-10);
      assert.ok(Math.abs(Math.hypot((points[1][0] + points[2][0]) / 2, (points[1][1] + points[2][1]) / 2) - 1) < 1e-10);
      for (const [i, [a, b]] of limbs.entries()) {
        assert.ok(Math.abs(distance(points[a], points[b]) - lengths[i]) < 1e-10);
      }
      assert.ok(points[11][1] <= 1.45 && points[12][1] <= 1.45);
    }
  }
});

test('hips rock within every beat', () => {
  for (const routine of ROUTINES) {
    for (let beat = 0; beat < routine.moves.length * 8; beat++) {
      const positions = [0, 0.25, 0.5, 0.75, 1].map(offset => poseAt(routine, beat + offset)[7][1]);
      assert.ok(Math.max(...positions) - Math.min(...positions) > 0.005, `${routine.id} at ${beat}`);
    }
  }
});

test('animation is continuous even at move and routine boundaries', () => {
  for (const routine of ROUTINES) {
    const end = routine.moves.length * 8;
    let previous = poseAt(routine, -1 / 32);
    for (let beat = 0; beat <= end + 1 / 32; beat += 1 / 32) {
      const current = poseAt(routine, beat);
      for (let i = 0; i < current.length; i++) {
        assert.ok(distance(previous[i], current[i]) <= 0.25, `${routine.id} at ${beat}, point ${POINTS[i]}`);
      }
      previous = current;
    }
  }
});

test('choreography changes arm shapes, stance and hip tilt', () => {
  for (const routine of ROUTINES) {
    const poses = Array.from({ length: routine.moves.length * 8 }, (_, beat) => poseAt(routine, beat));
    const spans = poses.map(p => Math.abs(p[5][0] - p[6][0]));
    const stances = poses.map(p => Math.abs(p[11][0] - p[12][0]));
    const hipTilts = poses.map(p => p[7][1] - p[8][1]);
    const levels = poses.map(p => p[0][1]);
    assert.ok(Math.max(...spans) > 1.6);
    assert.ok(Math.max(...spans) - Math.min(...spans) > 0.8);
    assert.ok(Math.max(...stances) - Math.min(...stances) > 0.3);
    assert.ok(Math.max(...hipTilts) > 0 && Math.min(...hipTilts) < 0);
    assert.ok(Math.max(...levels) - Math.min(...levels) > 0.1);
  }
});

function audioContext() {
  const starts = [];
  const parameter = () => ({ value: 0, setValueAtTime(value) { this.value = value; }, exponentialRampToValueAtTime() {} });
  const node = () => ({ connect() {}, disconnect() {} });
  const source = kind => ({
    ...node(), kind, frequency: parameter(),
    start(time) { starts.push({ time, kind, type: this.type, pitch: this.frequency.value }); },
    stop() {}
  });
  return {
    currentTime: 0, sampleRate: 16000, destination: {}, starts,
    createDynamicsCompressor: () => ({ ...node(), threshold: parameter(), knee: parameter(), ratio: parameter(), attack: parameter(), release: parameter() }),
    createGain: () => ({ ...node(), gain: parameter() }),
    createOscillator: () => source('tone'),
    createBufferSource: () => source('noise'),
    createBiquadFilter: () => ({ ...node(), frequency: parameter() }),
    createBuffer: (_, length) => ({ getChannelData: () => new Float32Array(length) })
  };
}

test('tracks schedule eight count-in ticks and distinct synthesised arrangements', () => {
  const signatures = [];
  for (const routine of ROUTINES) {
    const context = audioContext();
    const track = new Track(context, routine);
    const beatLength = 60 / routine.bpm;
    try {
      track.start(0, 4);
      const start = (-track.beatAt(0) - 8) * beatLength;
      assert.ok(start >= 0 && start <= 0.01);
      assert.ok(Math.abs(track.beatAt(start) + 8) < 1e-10);
      assert.ok(Math.abs(track.beatAt(start + 8 * beatLength)) < 1e-10);
      for (let time = 0.02; time < 12 * beatLength + 0.2; time += 0.02) {
        context.currentTime = time;
        track.schedule(track.session);
      }
      const ticks = context.starts.filter(event => event.time < start + 8 * beatLength - 1e-8);
      assert.equal(ticks.length, 8);
      for (let i = 0; i < 8; i++) assert.ok(Math.abs(ticks[i].time - start - i * beatLength) < 1e-8);
      const music = context.starts.filter(event => event.time >= start + 8 * beatLength - 1e-8);
      assert.ok(music.some(event => event.kind === 'noise'));
      assert.ok(music.some(event => event.pitch === 150));
      const leadWave = { 'tape-check': 'triangle', 'side-out': 'square', 'last-round': 'sawtooth' }[routine.id];
      assert.ok(music.some(event => event.type === leadWave && event.pitch > 200));
      signatures.push(music.map(({ kind, type, pitch }) => [kind, type, pitch]));
    } finally {
      track.stop();
    }
    assert.equal(track.session, null);
  }
  assert.notDeepEqual(signatures[0], signatures[1]);
  assert.notDeepEqual(signatures[1], signatures[2]);
});

test('an advancing audio clock does not lose the first count-in tick', () => {
  const context = audioContext();
  let now = 0;
  Object.defineProperty(context, 'currentTime', {
    get() { now += 0.001; return now; },
    set(value) { now = value; }
  });
  const track = new Track(context, ROUTINES[0]);
  try {
    track.start(undefined, 1);
    assert.equal(context.starts.length, 1);
    assert.ok(context.starts[0].time >= now);
    assert.ok(Math.abs(track.beatAt(context.starts[0].time) + 8) < 1e-10);
    for (let time = 0.02; time < 5; time += 0.02) {
      context.currentTime = time;
      track.schedule(track.session);
    }
    assert.equal(context.starts.filter(event => track.beatAt(event.time) < -1e-8).length, 8);
  } finally {
    track.stop();
  }
});