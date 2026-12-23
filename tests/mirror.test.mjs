import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTINES, poseAt } from '../public/js/coach.js';
import { toBody, Slots } from '../public/js/pose.js';
import { Dancer } from '../public/js/score.js';

const indices = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const opposite = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11];

function webcamLandmarks(points, aspect, hipX, swapped = false) {
  const torsoHeight = 0.16;
  const landmarks = Array.from({ length: 33 }, () => ({ x: hipX, y: 0.5, visibility: 1 }));
  // The unmirrored camera reverses screen x, not the anatomical landmark labels.
  indices.forEach((index, i) => {
    const [x, y] = points[swapped ? opposite[i] : i];
    landmarks[index] = {
      x: hipX + (swapped ? x : -x) * torsoHeight / aspect,
      y: 0.5 + y * torsoHeight,
      visibility: 1
    };
  });
  return landmarks;
}

test('webcam copies score highly while dancers swapping left and right score lower', () => {
  for (const routine of ROUTINES) {
    for (const aspect of [4 / 3, 16 / 9]) {
      const copy = new Dancer(routine);
      const swapped = new Dancer(routine);
      const swappedReference = new Dancer(routine);
      copy.setLength(32);
      swapped.setLength(32);
      swappedReference.setLength(32);
      for (let beat = 0; beat < 32; beat++) {
        const pose = poseAt(routine, beat);
        const landmarks = webcamLandmarks(pose, aspect, 0.65);
        assert.equal(landmarks.length, 33);
        assert.ok(landmarks.every(({ x, y }) => x >= 0 && x <= 1 && y >= 0 && y <= 1));
        const body = toBody(landmarks, aspect);
        const wrong = toBody(webcamLandmarks(pose, aspect, 0.65, true), aspect);
        const wrongPose = opposite.map(index => [-pose[index][0], pose[index][1]]);
        assert.ok(Math.abs(body.x - 0.65) < 1e-10);
        wrongPose.forEach(([x, y], i) => {
          assert.ok(Math.abs(wrong.points[i][0] - x) < 1e-10);
          assert.ok(Math.abs(wrong.points[i][1] - y) < 1e-10);
        });
        copy.push(beat, body.points, body.conf);
        swapped.push(beat, wrong.points, wrong.conf);
        swappedReference.push(beat, wrongPose, Array(13).fill(1));
      }
      assert.ok(copy.total() >= 9500, `${routine.id} copy: ${copy.total()}`);
      assert.equal(swapped.total(), swappedReference.total());
      assert.ok(copy.total() - swapped.total() >= 2500, `${routine.id} swapped: ${swapped.total()}`);
    }
  }
});

test('webcam conversion preserves every coach point in the mirrored body frame', () => {
  for (const routine of ROUTINES) {
    for (let beat = 0; beat < 32; beat++) {
      const pose = poseAt(routine, beat);
      const body = toBody(webcamLandmarks(pose, 16 / 9, 0.65), 16 / 9);
      pose.forEach(([x, y], i) => {
        assert.ok(Math.abs(body.points[i][0] - x) < 1e-10, `${routine.id} beat ${beat} point ${i} x`);
        assert.ok(Math.abs(body.points[i][1] - y) < 1e-10, `${routine.id} beat ${beat} point ${i} y`);
      });
    }
  }
});

test('webcam hip x gives slots mirrored screen order without changing body coordinates', () => {
  const pose = poseAt(ROUTINES[0], 0);
  const right = toBody(webcamLandmarks(pose, 16 / 9, 0.25), 16 / 9);
  const left = toBody(webcamLandmarks(pose, 16 / 9, 0.75), 16 / 9);
  const slots = new Slots(2);
  assert.deepEqual(slots.update([right, left]), [left, right]);
  const movedLeft = toBody(webcamLandmarks(pose, 16 / 9, 0.7), 16 / 9);
  const movedRight = toBody(webcamLandmarks(pose, 16 / 9, 0.3), 16 / 9);
  assert.deepEqual(slots.update([movedRight, movedLeft]), [movedLeft, movedRight]);
});