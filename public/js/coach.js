export const POINTS = ['head', 'lSho', 'rSho', 'lElb', 'rElb', 'lWri', 'rWri', 'lHip', 'rHip', 'lKne', 'rKne', 'lAnk', 'rAnk'];

// Angles are in degrees from down, with the dancer's left on the left.
const arms = {
  down: [-25, 25, -18, 18],
  open: [-95, 95, -95, 95],
  high: [-150, 150, -165, 165],
  leftHigh: [-150, 60, -165, 85],
  rightHigh: [-60, 150, -85, 165],
  leftPunch: [-95, 28, -95, 120],
  rightPunch: [-28, 95, -120, 95],
  cross: [-45, 45, 65, -65],
  low: [-55, 55, -65, 65],
  leftWave: [-125, 55, -70, 105],
  rightWave: [-55, 125, -105, 70],
  goal: [-90, 90, -180, 180],
  leftSweep: [-105, -55, -105, -70],
  rightSweep: [55, 105, 70, 105]
};

// Each leg has an independent thigh and shin angle, so knees can bend.
const legs = {
  together: [8, -8, 0, 0],
  wide: [-25, 25, -18, 18],
  left: [-30, 8, 8, -6],
  right: [-8, 30, 6, -8],
  bend: [-32, 32, 30, -30],
  leftBend: [-35, 8, 30, -10],
  rightBend: [-8, 35, 10, -30],
  crossLeft: [24, 6, 8, 0],
  crossRight: [-6, -24, 0, -8]
};

const frame = (lean, hip, arm, leg) => [lean, hip, ...arms[arm], ...legs[leg]];
const move = (name, counts) => ({ name, counts });

const moves = {
  step: move('Step touch', [
    frame(-10, -7, 'leftPunch', 'left'), frame(-4, 5, 'down', 'together'),
    frame(10, 7, 'rightPunch', 'right'), frame(4, -5, 'down', 'together'),
    frame(-10, -7, 'leftPunch', 'left'), frame(-4, 5, 'low', 'together'),
    frame(10, 7, 'rightPunch', 'right'), frame(4, -5, 'low', 'together')
  ]),
  wave: move('Arm wave', [
    frame(-8, -6, 'leftWave', 'left'), frame(-3, 6, 'leftHigh', 'bend'),
    frame(8, 6, 'rightWave', 'right'), frame(3, -6, 'rightHigh', 'bend'),
    frame(-8, -6, 'leftWave', 'left'), frame(-3, 6, 'leftHigh', 'bend'),
    frame(8, 6, 'rightWave', 'right'), frame(3, -6, 'rightHigh', 'bend')
  ]),
  box: move('Box step', [
    frame(-9, -7, 'leftSweep', 'crossLeft'), frame(-4, 6, 'open', 'wide'),
    frame(9, 7, 'rightSweep', 'crossRight'), frame(4, -6, 'down', 'together'),
    frame(9, 7, 'rightSweep', 'crossRight'), frame(4, -6, 'open', 'wide'),
    frame(-9, -7, 'leftSweep', 'crossLeft'), frame(-4, 6, 'down', 'together')
  ]),
  punch: move('Punch out', [
    frame(-12, -8, 'leftPunch', 'leftBend'), frame(2, 6, 'cross', 'bend'),
    frame(12, 8, 'rightPunch', 'rightBend'), frame(-2, -6, 'cross', 'bend'),
    frame(-12, -8, 'leftPunch', 'leftBend'), frame(2, 6, 'cross', 'bend'),
    frame(12, 8, 'rightPunch', 'rightBend'), frame(-2, -6, 'goal', 'wide')
  ]),
  roll: move('Shoulder roll', [
    frame(-14, -8, 'low', 'leftBend'), frame(-6, 7, 'leftWave', 'bend'),
    frame(14, 8, 'low', 'rightBend'), frame(6, -7, 'rightWave', 'bend'),
    frame(-14, -8, 'low', 'leftBend'), frame(-6, 7, 'leftWave', 'bend'),
    frame(14, 8, 'low', 'rightBend'), frame(6, -7, 'open', 'wide')
  ]),
  bounce: move('Low bounce', [
    frame(-28, -8, 'low', 'leftBend'), frame(4, 7, 'goal', 'wide'),
    frame(28, 8, 'low', 'rightBend'), frame(-4, -7, 'goal', 'wide'),
    frame(-28, -8, 'cross', 'leftBend'), frame(4, 7, 'open', 'wide'),
    frame(28, 8, 'cross', 'rightBend'), frame(-4, -7, 'open', 'wide')
  ]),
  cross: move('Cross and open', [
    frame(-10, -7, 'cross', 'crossLeft'), frame(4, 7, 'open', 'wide'),
    frame(10, 7, 'cross', 'crossRight'), frame(-4, -7, 'open', 'wide'),
    frame(-10, -7, 'cross', 'crossLeft'), frame(4, 7, 'high', 'wide'),
    frame(10, 7, 'cross', 'crossRight'), frame(-4, -7, 'open', 'wide')
  ]),
  star: move('Star freeze', [
    frame(-6, -7, 'high', 'wide'), frame(6, 7, 'open', 'wide'),
    frame(-6, -7, 'high', 'wide'), frame(6, 7, 'open', 'wide'),
    frame(-8, -7, 'leftHigh', 'left'), frame(8, 7, 'rightHigh', 'right'),
    frame(-6, -7, 'high', 'wide'), frame(6, 7, 'open', 'wide')
  ]),
  reach: move('High reach', [
    frame(-12, -8, 'leftHigh', 'left'), frame(5, 6, 'down', 'bend'),
    frame(12, 8, 'rightHigh', 'right'), frame(-5, -6, 'down', 'bend'),
    frame(-12, -8, 'leftHigh', 'left'), frame(5, 6, 'high', 'wide'),
    frame(12, 8, 'rightHigh', 'right'), frame(-5, -6, 'high', 'wide')
  ]),
  sweep: move('Side sweep', [
    frame(-12, -8, 'leftSweep', 'left'), frame(-4, 6, 'cross', 'together'),
    frame(12, 8, 'rightSweep', 'right'), frame(4, -6, 'cross', 'together'),
    frame(-12, -8, 'leftSweep', 'leftBend'), frame(-4, 6, 'open', 'wide'),
    frame(12, 8, 'rightSweep', 'rightBend'), frame(4, -6, 'open', 'wide')
  ])
};

export const ROUTINES = [
  { id: 'tape-check', title: 'Tape Check', bpm: 100, level: 'easy', moves: [moves.step, moves.wave, moves.box, moves.step, moves.reach, moves.bounce, moves.cross, moves.star, moves.step, moves.wave, moves.box, moves.star] },
  { id: 'side-out', title: 'Side Out', bpm: 112, level: 'medium', moves: [moves.sweep, moves.punch, moves.cross, moves.roll, moves.box, moves.reach, moves.bounce, moves.wave, moves.sweep, moves.punch, moves.cross, moves.star] },
  { id: 'last-round', title: 'Last Round', bpm: 124, level: 'hard', moves: [moves.bounce, moves.cross, moves.punch, moves.sweep, moves.star, moves.roll, moves.wave, moves.box, moves.reach, moves.punch, moves.sweep, moves.star] }
];

const wrap = (number, length) => ((number % length) + length) % length;

export function moveAt(routine, beat) {
  const count = Math.floor(beat);
  const index = wrap(count, routine.moves.length * 8);
  return { name: routine.moves[Math.floor(index / 8)].name, count: index % 8 + 1 };
}

function anglesAt(routine, count) {
  const index = wrap(count, routine.moves.length * 8);
  return routine.moves[Math.floor(index / 8)].counts[index % 8];
}

export function poseAt(routine, beat) {
  const count = Math.floor(beat);
  const fraction = beat - count;
  const ease = fraction * fraction * (3 - 2 * fraction);
  const start = anglesAt(routine, count);
  const end = anglesAt(routine, count + 1);
  const angles = start.map((value, i) => (value + (end[i] - value) * ease) * Math.PI / 180);
  // Rock the hips through every beat while keeping their centre in the body frame.
  angles[1] += 4 * Math.PI / 180 * Math.sin(Math.PI * beat);
  const [lean, hip, leftUpper, rightUpper, leftFore, rightFore, leftThigh, rightThigh, leftShin, rightShin] = angles;
  const add = (point, length, angle) => [point[0] + length * Math.sin(angle), point[1] + length * Math.cos(angle)];
  const hips = [[-0.22 * Math.cos(hip), -0.22 * Math.sin(hip)], [0.22 * Math.cos(hip), 0.22 * Math.sin(hip)]];
  const shoulderCentre = [Math.sin(lean), -Math.cos(lean)];
  const shoulders = [
    [shoulderCentre[0] - 0.3 * Math.cos(lean), shoulderCentre[1] - 0.3 * Math.sin(lean)],
    [shoulderCentre[0] + 0.3 * Math.cos(lean), shoulderCentre[1] + 0.3 * Math.sin(lean)]
  ];
  const head = add(shoulderCentre, 0.25, Math.PI - lean);
  const elbows = [add(shoulders[0], 0.52, leftUpper), add(shoulders[1], 0.52, rightUpper)];
  const wrists = [add(elbows[0], 0.48, leftFore), add(elbows[1], 0.48, rightFore)];
  const knees = [add(hips[0], 0.68, leftThigh), add(hips[1], 0.68, rightThigh)];
  const ankles = [add(knees[0], 0.68, leftShin), add(knees[1], 0.68, rightShin)];
  return [head, ...shoulders, ...elbows, ...wrists, ...hips, ...knees, ...ankles];
}