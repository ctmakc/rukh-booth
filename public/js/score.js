import { moveAt, poseAt } from './coach.js';

const LIMBS = [
  [1, 3, 1.3], [2, 4, 1.3], [3, 5, 1.3], [4, 6, 1.3],
  [7, 9, 0.8], [8, 10, 0.8], [9, 11, 0.6], [10, 12, 0.6]
];
const TOTAL_WEIGHT = 8.5;
const EPSILON = 1e-9;

function seen(points, conf, index) {
  return Number.isFinite(conf?.[index]) && conf[index] >= 0.5 &&
    Number.isFinite(points?.[index]?.[0]) && Number.isFinite(points[index][1]);
}

function vector(points, conf, from, to) {
  if (!seen(points, conf, from) || !seen(points, conf, to)) return null;
  const result = [points[to][0] - points[from][0], points[to][1] - points[from][1]];
  return Math.hypot(...result) > EPSILON ? result : null;
}

function torso(points, conf) {
  if (![1, 2, 7, 8].every(index => seen(points, conf, index))) return null;
  const result = [
    (points[1][0] + points[2][0] - points[7][0] - points[8][0]) / 2,
    (points[1][1] + points[2][1] - points[7][1] - points[8][1]) / 2
  ];
  return Math.hypot(...result) > EPSILON ? result : null;
}

function directions(points, conf) {
  return [...LIMBS.map(([from, to]) => vector(points, conf, from, to)), torso(points, conf)];
}

function angle(a, b) {
  const cosine = (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b));
  return Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
}

function label(value) {
  if (value >= 0.85) return 'SHARP';
  if (value >= 0.65) return 'SOLID';
  if (value >= 0.35) return 'LOOSE';
  return 'LOST';
}

export class Dancer {
  constructor(routine) {
    this.routine = routine;
    this.length = null;
    this.hits = new Map();
  }

  setLength(beats) {
    this.length = Number.isFinite(beats) && beats > 0 ? Math.ceil(beats) : 0;
  }

  push(beat, points, conf) {
    if (!Number.isFinite(beat)) return;
    const count = Math.floor(beat + 0.3 + EPSILON);
    const offset = beat - count;
    if (count < 0 || (this.length !== null && count >= this.length) ||
        offset < -0.3 - EPSILON || offset > 0.45 + EPSILON) return;

    const coach = directions(poseAt(this.routine, count), Array(13).fill(1));
    const player = directions(points, conf);
    const previous = this.hits.get(count - 1);
    const previousCoach = previous ? directions(poseAt(this.routine, count - 1), Array(13).fill(1)) : null;
    let weight = 0;
    let score = 0;
    let coachMotion = 0;
    let playerMotion = 0;

    for (let index = 0; index < player.length; index++) {
      if (!player[index] || !coach[index]) continue;
      const limbWeight = index < LIMBS.length ? LIMBS[index][2] : 0.5;
      const difference = angle(player[index], coach[index]);
      let match = Math.max(0, Math.min(1, (60 - difference) / 45));
      if (previous?.directions[index] && previousCoach[index]) {
        const expected = angle(coach[index], previousCoach[index]);
        const actual = angle(player[index], previous.directions[index]);
        coachMotion += expected * limbWeight;
        playerMotion += actual * limbWeight;
        // Allow for tracking noise while still requiring moving limbs to move.
        if (expected > 1 && actual < 0.1) match = 0;
        else if (expected > 15) match *= Math.min(1, actual / (expected - 12));
      }
      weight += limbWeight;
      score += match * limbWeight;
    }
    if (weight + EPSILON < TOTAL_WEIGHT / 2) return;

    // A stationary pose must not earn credit for matching inactive limbs.
    if (coachMotion > weight * 0.5) score *= Math.min(1, playerMotion / (coachMotion * 0.35));
    const value = Math.max(0, Math.min(1, score / weight));
    const old = this.hits.get(count);
    if (old && (old.hit.value > value + EPSILON ||
        (Math.abs(old.hit.value - value) <= EPSILON && Math.abs(old.offset) <= Math.abs(offset)))) return;

    const timing = offset < -0.1 - EPSILON ? 'EARLY' : offset > 0.1 + EPSILON ? 'LATE' : 'ON';
    this.hits.set(count, {
      hit: { beat: count, value, label: label(value), timing },
      directions: player,
      offset
    });
  }

  hitAt(count) {
    if (count < 0 || (this.length !== null && count >= this.length)) return null;
    const hit = this.hits.get(count)?.hit;
    return hit ? { ...hit } : null;
  }

  summary() {
    let sum = 0;
    let sharp = 0;
    let solid = 0;
    let streak = 0;
    let bestStreak = 0;
    const moves = new Map();
    const length = this.length ?? 0;
    for (let count = 0; count < length; count++) {
      const hit = this.hits.get(count)?.hit;
      if (!hit) {
        streak = 0;
        continue;
      }
      if (hit.label === 'SHARP') sharp++;
      if (hit.label === 'SOLID') solid++;
      streak = hit.label === 'SHARP' || hit.label === 'SOLID' ? streak + 1 : 0;
      bestStreak = Math.max(bestStreak, streak);
      sum += hit.value * (0.95 + 0.05 * Math.min(streak / 4, 1));
      const name = moveAt(this.routine, count).name;
      const move = moves.get(name) ?? { sum: 0, count: 0 };
      move.sum += hit.value;
      move.count++;
      moves.set(name, move);
    }
    let best = '';
    let bestAverage = -1;
    for (const [name, move] of moves) {
      if (move.sum / move.count > bestAverage) {
        best = name;
        bestAverage = move.sum / move.count;
      }
    }
    return {
      total: length ? Math.round(10000 * sum / length) : 0,
      sharp,
      solid,
      best,
      streak: bestStreak
    };
  }

  total() {
    return this.summary().total;
  }
}