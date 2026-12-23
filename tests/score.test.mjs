import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTINES, poseAt, moveAt } from '../public/js/coach.js';
import { Dancer } from '../public/js/score.js';

const routine = ROUTINES[0];
const visible = Array(13).fill(1);
const limbs = [[1, 3], [3, 5], [2, 4], [4, 6], [7, 9], [9, 11], [8, 10], [10, 12]];

function rotatePoint([x, y], degrees) {
  const angle = degrees * Math.PI / 180;
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
}

function noisy(points, beat) {
  const result = points.map(point => [...point]);
  for (const [index, [parent, child]] of limbs.entries()) {
    const vector = [points[child][0] - points[parent][0], points[child][1] - points[parent][1]];
    const [x, y] = rotatePoint(vector, (index + beat) % 2 ? 6 : -6);
    result[child] = [result[parent][0] + x, result[parent][1] + y];
  }
  return result;
}

function round(player, beats = 64, delay = 0) {
  const dancer = new Dancer(routine);
  dancer.setLength(beats);
  for (let beat = 0; beat < beats; beat++) {
    dancer.push(beat + delay, player(beat), visible);
  }
  return dancer;
}

test('perfect and slightly noisy delayed copies score highly', () => {
  for (const coach of ROUTINES) {
    const perfect = new Dancer(coach);
    const copy = new Dancer(coach);
    perfect.setLength(64);
    copy.setLength(64);
    for (let beat = 0; beat < 64; beat++) {
      perfect.push(beat, poseAt(coach, beat), visible);
      copy.push(beat + 0.1, noisy(poseAt(coach, beat), beat), visible);
    }
    assert.ok(perfect.total() >= 9500, `${coach.id} perfect: ${perfect.total()}`);
    assert.ok(copy.total() >= 7500, `${coach.id} noisy delayed: ${copy.total()}`);
    assert.ok(perfect.total() <= 10000);
    assert.ok(copy.total() <= 10000);
  }
});

test('a different routine, standing still and nobody in view score poorly', () => {
  for (const coach of ROUTINES) {
    for (const other of ROUTINES.filter(item => item !== coach)) {
      const wrong = new Dancer(coach);
      wrong.setLength(64);
      for (let beat = 0; beat < 64; beat++) wrong.push(beat, poseAt(other, beat), visible);
      assert.ok(wrong.total() < 5000, `${coach.id} vs ${other.id}: ${wrong.total()}`);
    }
    const stillPose = poseAt(coach, 0);
    const still = new Dancer(coach);
    const nobody = new Dancer(coach);
    still.setLength(64);
    nobody.setLength(64);
    for (let beat = 0; beat < 64; beat++) {
      still.push(beat, stillPose, visible);
      nobody.push(beat, stillPose, Array(13).fill(0));
    }
    assert.ok(still.total() < 2500, `${coach.id} standing still: ${still.total()}`);
    assert.equal(nobody.total(), 0);
    assert.equal(nobody.hitAt(0), null);
  }
});

test('wrong routines stay below 5000 for each 45-second round', () => {
  for (const coach of ROUTINES) {
    const beats = Math.ceil(45 * coach.bpm / 60);
    for (const other of ROUTINES.filter(item => item !== coach)) {
      const dancer = new Dancer(coach);
      dancer.setLength(beats);
      for (let beat = 0; beat < beats; beat++) dancer.push(beat, poseAt(other, beat), visible);
      assert.ok(dancer.total() < 5000, `${coach.id} vs ${other.id}: ${dancer.total()}`);
    }
  }
});

test('direction matching is full through 15 degrees and zero from 60 degrees', () => {
  const points = poseAt(routine, 0);
  for (const [degrees, expected] of [[0, 1], [15, 1], [30, 2 / 3], [60, 0], [90, 0]]) {
    const dancer = new Dancer(routine);
    dancer.setLength(1);
    dancer.push(0, points.map(point => rotatePoint(point, degrees)), visible);
    assert.ok(Math.abs(dancer.hitAt(0).value - expected) < 1e-8, `${degrees} degrees: ${dancer.hitAt(0).value}`);
  }
});

test('hit labels distinguish sharp, solid, loose and lost matches', () => {
  const points = poseAt(routine, 0);
  for (const [degrees, expected] of [[0, 'SHARP'], [30, 'SOLID'], [40, 'LOOSE'], [60, 'LOST']]) {
    const dancer = new Dancer(routine);
    dancer.setLength(1);
    dancer.push(0, points.map(point => rotatePoint(point, degrees)), visible);
    assert.equal(dancer.hitAt(0).label, expected);
  }
});

test('each limb and torso contributes its specified weight', () => {
  const points = poseAt(routine, 0);
  const parts = [
    [1, 3, 5, 1.3], [2, 4, 6, 1.3], [3, 5, null, 1.3], [4, 6, null, 1.3],
    [7, 9, 11, 0.8], [8, 10, 12, 0.8], [9, 11, null, 0.6], [10, 12, null, 0.6]
  ];
  for (const [parent, child, descendant, weight] of parts) {
    const altered = points.map(point => [...point]);
    const vector = [points[child][0] - points[parent][0], points[child][1] - points[parent][1]];
    const rotated = rotatePoint(vector, 60);
    const delta = [rotated[0] - vector[0], rotated[1] - vector[1]];
    for (const index of [child, descendant].filter(index => index !== null)) {
      altered[index] = [points[index][0] + delta[0], points[index][1] + delta[1]];
    }
    const dancer = new Dancer(routine);
    dancer.setLength(1);
    dancer.push(0, altered, visible);
    assert.ok(Math.abs(dancer.hitAt(0).value - (1 - weight / 8.5)) < 1e-8, `limb ${parent}-${child}`);
  }

  const altered = points.map(point => [...point]);
  const torso = [
    (points[1][0] + points[2][0] - points[7][0] - points[8][0]) / 2,
    (points[1][1] + points[2][1] - points[7][1] - points[8][1]) / 2
  ];
  const rotated = rotatePoint(torso, 60);
  for (const index of [1, 2, 3, 4, 5, 6]) {
    altered[index] = [points[index][0] + rotated[0] - torso[0], points[index][1] + rotated[1] - torso[1]];
  }
  const dancer = new Dancer(routine);
  dancer.setLength(1);
  dancer.push(0, altered, visible);
  assert.ok(Math.abs(dancer.hitAt(0).value - (1 - 0.5 / 8.5)) < 1e-8);
});

test('a stationary player cannot earn a matching pose when the coach moves', () => {
  const dancer = new Dancer(routine);
  dancer.setLength(2);
  const points = poseAt(routine, 1);
  dancer.push(0, points, visible);
  dancer.push(1, points, visible);
  assert.ok(dancer.hitAt(1).value < 0.25);
});

test('a moving coach limb must move even when the rest of the player moves', () => {
  let candidate;
  for (let beat = 1; beat < 64 && !candidate; beat++) {
    const previous = poseAt(routine, beat - 1);
    const current = poseAt(routine, beat);
    for (const [parent, child, descendant, weight] of [
      [1, 3, 5, 1.3], [2, 4, 6, 1.3], [7, 9, 11, 0.8], [8, 10, 12, 0.8]
    ]) {
      const before = [previous[child][0] - previous[parent][0], previous[child][1] - previous[parent][1]];
      const after = [current[child][0] - current[parent][0], current[child][1] - current[parent][1]];
      const difference = Math.abs(Math.atan2(before[0] * after[1] - before[1] * after[0],
        before[0] * after[0] + before[1] * after[1]) * 180 / Math.PI);
      if (difference > 2 && difference < 14) {
        candidate = { beat, previous, current, parent, child, descendant, weight, before, after };
        break;
      }
    }
  }
  assert.ok(candidate, 'routine should contain a small limb movement');
  const { beat, previous, current, child, descendant, weight, before, after } = candidate;
  const frozen = current.map(point => [...point]);
  for (const index of [child, descendant]) {
    frozen[index] = [current[index][0] + before[0] - after[0], current[index][1] + before[1] - after[1]];
  }
  const dancer = new Dancer(routine);
  dancer.setLength(64);
  dancer.push(beat - 1, previous, visible);
  dancer.push(beat, frozen, visible);
  assert.ok(dancer.hitAt(beat).value <= 1 - weight / 8.5 + 1e-8);
});

test('only samples in the beat window count; best match wins and timing is reported', () => {
  const points = poseAt(routine, 0);
  const bad = points.map(point => rotatePoint(point, 45));
  const dancer = new Dancer(routine);
  dancer.setLength(2);
  dancer.push(-0.31, points, visible);
  assert.equal(dancer.hitAt(0), null);
  dancer.push(-0.3, bad, visible);
  assert.equal(dancer.hitAt(0).timing, 'EARLY');
  dancer.push(0.1, points, visible);
  assert.equal(dancer.hitAt(0).timing, 'ON');
  assert.ok(dancer.hitAt(0).value > 0.99);
  dancer.push(0.45, bad, visible);
  assert.equal(dancer.hitAt(0).timing, 'ON');
  dancer.push(0.46, points, visible);
  assert.equal(dancer.hitAt(1), null);

  const late = new Dancer(routine);
  late.setLength(1);
  late.push(0.45, points, visible);
  assert.equal(late.hitAt(0).timing, 'LATE');
  assert.ok(late.hitAt(0).value > 0.99);

  const next = new Dancer(routine);
  next.setLength(2);
  next.push(0.69, poseAt(routine, 1), visible);
  assert.equal(next.hitAt(1), null);
  next.push(0.7, poseAt(routine, 1), visible);
  assert.equal(next.hitAt(1).timing, 'EARLY');
});

test('unseen or degenerate limbs are omitted and less than half the weight yields no hit', () => {
  const points = poseAt(routine, 0);
  const arms = Array(13).fill(0);
  for (const index of [1, 2, 3, 4, 5, 6]) arms[index] = 1;
  const dancer = new Dancer(routine);
  dancer.setLength(1);
  dancer.push(0, points, arms);
  assert.equal(dancer.hitAt(0).value, 1);

  const oneArm = Array(13).fill(0);
  for (const index of [1, 3, 5]) oneArm[index] = 1;
  const hidden = new Dancer(routine);
  hidden.setLength(1);
  hidden.push(0, points, oneArm);
  assert.equal(hidden.hitAt(0), null);
  assert.equal(hidden.total(), 0);

  const justBelowHalf = Array(13).fill(0);
  for (const index of [1, 3, 5, 7, 8, 9, 10]) justBelowHalf[index] = 1;
  const threshold = new Dancer(routine);
  threshold.setLength(1);
  threshold.push(0, points, justBelowHalf);
  assert.equal(threshold.hitAt(0), null); // One arm and both thighs: 4.2 of 8.5.
  justBelowHalf[11] = 1;
  threshold.push(0, points, justBelowHalf);
  assert.equal(threshold.hitAt(0).value, 1);

  const degenerate = points.map(point => [...point]);
  for (const index of [3, 5, 4, 6, 9, 11, 10, 12]) degenerate[index] = [...degenerate[index % 2 ? 7 : 8]];
  const invalid = new Dancer(routine);
  invalid.setLength(1);
  invalid.push(0, degenerate, visible);
  assert.equal(invalid.hitAt(0), null);
  invalid.push(0, null, null);
  invalid.push(NaN, points, visible);
  assert.equal(invalid.hitAt(0), null);
});

test('setLength normalizes the entire round and excludes out-of-round beats', () => {
  const dancer = new Dancer(routine);
  dancer.setLength(4);
  dancer.push(0, poseAt(routine, 0), visible);
  assert.ok(dancer.total() <= 2500);
  dancer.push(4, poseAt(routine, 4), visible);
  assert.equal(dancer.hitAt(4), null);
  const before = dancer.total();
  dancer.setLength(8);
  assert.ok(Math.abs(dancer.total() * 2 - before) <= 1);
});

test('hits and summary expose the specified fields and move names', () => {
  const dancer = round(beat => poseAt(routine, beat), 16);
  const hit = dancer.hitAt(0);
  assert.deepEqual(Object.keys(hit).sort(), ['beat', 'label', 'timing', 'value']);
  assert.equal(hit.beat, 0);
  assert.equal(hit.label, 'SHARP');
  assert.ok(hit.value >= 0 && hit.value <= 1);
  const summary = dancer.summary();
  assert.deepEqual(Object.keys(summary).sort(), ['best', 'sharp', 'solid', 'streak', 'total']);
  assert.equal(summary.total, dancer.total());
  assert.equal(summary.sharp, 16);
  assert.equal(summary.solid, 0);
  assert.equal(summary.streak, 16);
  assert.ok(Array.from({ length: 16 }, (_, beat) => moveAt(routine, beat).name).includes(summary.best));
});

test('missing beats break the streak and cannot earn a round score', () => {
  const dancer = new Dancer(routine);
  dancer.setLength(5);
  assert.deepEqual(dancer.summary(), { total: 0, sharp: 0, solid: 0, best: '', streak: 0 });
  for (const beat of [0, 1, 3, 4]) dancer.push(beat, poseAt(routine, beat), visible);
  const summary = dancer.summary();
  assert.equal(summary.sharp, 4);
  assert.equal(summary.streak, 2);
  assert.ok(summary.total < 8000);
});