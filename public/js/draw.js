const FLOOR = '#141519';
const LINE = '#2b2e36';
const CHALK = '#ece8df';
const TAPES = ['#ff4f8b', '#3dd6f5', '#c5f04a', '#ff9a3c'];

const ARMS = [[1, 3], [3, 5], [2, 4], [4, 6]];
const LEGS = [[7, 9], [9, 11], [8, 10], [10, 12]];
const BODY = [[1, 2], [1, 7], [2, 8], [7, 8]];
const LANDMARKS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

function prepare(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rect = typeof canvas.getBoundingClientRect === 'function'
    ? canvas.getBoundingClientRect() : null;
  const width = rect ? rect.width : canvas.clientWidth || canvas.width;
  const height = rect ? rect.height : canvas.clientHeight || canvas.height;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;

  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, width: w, height: h };
}

function pointAt(points, conf, index, x, y, scale, mirror = false) {
  const point = points?.[index];
  if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
  if (conf && (!Number.isFinite(conf[index]) || conf[index] < 0.3)) return null;
  return [x + point[0] * scale * (mirror ? -1 : 1), y + point[1] * scale];
}

function segment(ctx, a, b) {
  if (!a || !b) return;
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
}

function lines(ctx, points, pairs, color, width) {
  ctx.beginPath();
  for (const [a, b] of pairs) segment(ctx, points[a], points[b]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function circle(ctx, point, radius, color) {
  if (!point) return;
  ctx.beginPath();
  ctx.arc(point[0], point[1], radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function figure(ctx, points, conf, x, y, scale, color, mirror, coach = false, solid = false, feet = false) {
  if (!points) return;
  const p = Array.from({ length: 13 }, (_, i) => pointAt(points, conf, i, x, y, scale, mirror));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const bodyColor = coach ? CHALK : color;
  lines(ctx, p, BODY, bodyColor, scale * (coach || solid ? 0.2 : 0.12));
  if ((coach || solid) && p[1] && p[2] && p[7] && p[8]) {
    ctx.beginPath();
    ctx.moveTo(...p[1]);
    for (const index of [2, 8, 7]) ctx.lineTo(...p[index]);
    ctx.closePath();
    ctx.fillStyle = bodyColor;
    ctx.fill();
  }
  if ((coach || solid || feet) && p[1] && p[2]) {
    const shoulders = [(p[1][0] + p[2][0]) / 2, (p[1][1] + p[2][1]) / 2];
    lines(ctx, [p[0], shoulders], [[0, 1]], bodyColor, scale * 0.18);
  }
  const limbWidth = scale * (coach ? 0.16 : solid ? 0.22 : 0.12);
  lines(ctx, p, LEGS, bodyColor, limbWidth);
  lines(ctx, p, ARMS, color, scale * (coach ? 0.18 : solid ? 0.2 : 0.12));
  if (coach || solid || feet) {
    for (const [index, direction] of [[11, -1], [12, 1]]) {
      if (p[index]) lines(ctx, [p[index], [p[index][0] + direction * scale * 0.22, p[index][1]]], [[0, 1]], bodyColor, limbWidth);
    }
  }
  circle(ctx, p[0], scale * (coach || solid ? 0.2 : 0.16), bodyColor);
  if (!coach && !solid) {
    for (let i = 1; i < p.length; i++) circle(ctx, p[i], scale * 0.075, color);
  }
}

function floorLayout(points, width, height, floor, conf, limbWidth = 0.16, widthUnits = 3) {
  const valid = (i) => pointAt(points, conf, i, 0, 0, 1);
  const ankles = [valid(11), valid(12)].filter(Boolean);
  const bottom = ankles.length ? Math.max(...ankles.map((point) => point[1])) + limbWidth / 2 : 1.5;
  // Keep the scale fixed as knees bend; only the floor-anchored origin moves.
  const scale = Math.min(width / widthUnits, height * 0.85 / 3.45);
  return { scale, y: floor - bottom * scale };
}

function demoWidth(points) {
  const distance = (a, b) => Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]);
  const armReach = [[1, 3, 5], [2, 4, 6]].map(([shoulder, elbow, wrist]) =>
    Math.abs(points[shoulder][0]) + distance(shoulder, elbow) + distance(elbow, wrist));
  const legReach = [[7, 9, 11], [8, 10, 12]].map(([hip, knee, ankle]) =>
    Math.abs(points[hip][0]) + distance(hip, knee) + distance(knee, ankle) + 0.22);
  return 2 * (Math.max(...armReach, ...legReach, Math.abs(points[0][0]) + 0.2) + 0.08);
}

function shadow(ctx, points, conf, x, y, scale, floor) {
  const ankles = [11, 12].map((i) => pointAt(points, conf, i, x, y, scale)).filter(Boolean);
  if (!ankles.length) return;
  const left = Math.min(...ankles.map((point) => point[0]));
  const right = Math.max(...ankles.map((point) => point[0]));
  ctx.beginPath();
  ctx.ellipse((left + right) / 2, floor, (right - left) / 2 + scale * 0.4, scale * 0.1, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#0c0d0f';
  ctx.fill();
}

function label(ctx, text, x, y, width, color, size) {
  if (typeof text !== 'string' || !text) return;
  ctx.fillStyle = color;
  ctx.font = `700 ${size}px "Schibsted Grotesk", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y, width);
}

export function drawCoach(canvas, points, options = {}) {
  const surface = prepare(canvas);
  if (!surface) return;
  const { ctx, width: w, height: h } = surface;
  const { accent = TAPES[0] } = options || {};
  const floor = h * 0.92;
  const { scale, y } = floorLayout(points, w * 0.96, h, floor);
  const x = w / 2;

  ctx.fillStyle = FLOOR;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = LINE;
  ctx.fillRect(0, floor, w, Math.max(1, h * 0.003));
  shadow(ctx, points, null, x, y, scale, floor);
  figure(ctx, points, null, x, y, scale, accent || TAPES[0], false, true);
}

function standHere(ctx, x, width, height, color) {
  const points = [
    [0, -1.25], [-0.3, -1], [0.3, -1], [-0.48, -0.55], [0.48, -0.55],
    [-0.55, -0.1], [0.55, -0.1], [-0.2, 0], [0.2, 0],
    [-0.25, 0.68], [0.25, 0.68], [-0.3, 1.36], [0.3, 1.36]
  ];
  const floor = height * 0.78;
  const { scale, y } = floorLayout(points, width * 0.7, height * 0.7, floor, null, 0.22);
  ctx.save();
  ctx.globalAlpha = 0.7;
  figure(ctx, points, null, x, y, scale, color, false, false, true);
  ctx.restore();
  const fontSize = Math.max(10, Math.min(24, width * 0.11, height * 0.05));
  label(ctx, 'STAND HERE', x, height * 0.9, width * 0.9, CHALK, fontSize * 0.75);
}

export function drawStage(canvas, state = {}) {
  const surface = prepare(canvas);
  if (!surface) return;
  const { ctx, width: w, height: h } = surface;
  const { video, demo, players, called } = state || {};
  const people = Array.isArray(players) ? players.slice(0, 4) : [];
  const spots = Array.isArray(called) ? called.slice(0, 4) : [];
  ctx.fillStyle = FLOOR;
  ctx.fillRect(0, 0, w, h);

  let videoRect = null;
  if (!demo && video && video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) {
    const scale = Math.max(w / video.videoWidth, h / video.videoHeight);
    const vw = video.videoWidth * scale;
    const vh = video.videoHeight * scale;
    videoRect = { x: (w - vw) / 2, y: (h - vh) / 2, width: vw, height: vh };
    ctx.save();
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
    try {
      ctx.drawImage(video, (w - vw) / 2, (h - vh) / 2, vw, vh);
    } catch (error) {
      // A stream can stop between checking its dimensions and drawing it.
      videoRect = null;
    }
    ctx.restore();
  }

  if (demo) {
    ctx.fillStyle = LINE;
    ctx.fillRect(0, h * 0.9, w, Math.max(1, h * 0.003));
  }

  const lanes = Math.max(spots.length, people.length, 1);
  const laneWidth = w / lanes;
  spots.forEach((spot, i) => {
    if (!spot || people[i]) return;
    standHere(ctx, laneWidth * (i + 0.5), laneWidth, h, spot.color || TAPES[i]);
  });

  people.forEach((player, i) => {
    if (!player) return;
    let x = laneWidth * (i + 0.5);
    if (Number.isFinite(player.x)) {
      const position = Math.max(0, Math.min(1, player.x));
      // Camera x is in the unmirrored source; demo x is already a stage position.
      x = demo ? w * position : w - (videoRect ? videoRect.x + position * videoRect.width : w * position);
    }
    const floor = h * 0.9;
    // Neighbours on the demo floor may cross arms, but nobody leaves the picture.
    const reach = demo ? demoWidth(player.points) : 0;
    const { scale, y } = demo
      ? floorLayout(player.points, w * 0.96, h * 0.92, floor, player.conf, 0.15, reach + 2.3 * (lanes - 1))
      : { scale: Math.min(laneWidth / 3.8, h / 4.8), y: h * 0.51 };
    if (demo && lanes > 1) {
      const edge = scale * reach / 2 + w * 0.02;
      x = edge + i * (w - 2 * edge) / (lanes - 1);
    }
    const color = player.color || TAPES[i];
    if (!demo && videoRect && player.landmarks) {
      const points = LANDMARKS.map((index) => {
        const point = player.landmarks[index];
        return point && Number.isFinite(point.x) && Number.isFinite(point.y)
          ? [(videoRect.x + point.x * videoRect.width - w / 2) / scale,
            (videoRect.y + point.y * videoRect.height - h / 2) / scale] : null;
      });
      figure(ctx, points, player.conf, w / 2, h / 2, scale, color, true);
    } else {
      if (demo) shadow(ctx, player.points, player.conf, x, y, scale, floor);
      // Body-frame x already matches the mirrored camera picture.
      figure(ctx, player.points, player.conf, x, y, scale, color, false, false, false, demo);
    }
  });
}