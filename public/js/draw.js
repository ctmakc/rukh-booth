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

function figure(ctx, points, conf, x, y, scale, color, mirror, coach = false) {
  if (!points) return;
  const p = Array.from({ length: 13 }, (_, i) => pointAt(points, conf, i, x, y, scale, mirror));
  ctx.lineCap = coach ? 'square' : 'round';
  ctx.lineJoin = 'round';
  lines(ctx, p, BODY, coach ? CHALK : color, scale * (coach ? 0.19 : 0.075));
  if (coach && p[1] && p[2] && p[7] && p[8]) {
    const shoulders = [(p[1][0] + p[2][0]) / 2, (p[1][1] + p[2][1]) / 2];
    const hips = [(p[7][0] + p[8][0]) / 2, (p[7][1] + p[8][1]) / 2];
    lines(ctx, [shoulders, hips], [[0, 1]], CHALK, scale * 0.3);
  }
  lines(ctx, p, LEGS, coach ? CHALK : color, scale * (coach ? 0.16 : 0.075));
  lines(ctx, p, ARMS, color, scale * (coach ? 0.18 : 0.075));
  circle(ctx, p[0], scale * (coach ? 0.2 : 0.12), coach ? CHALK : color);
  if (!coach) {
    for (let i = 1; i < p.length; i++) circle(ctx, p[i], scale * 0.055, color);
  }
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
  const { accent = TAPES[0], beat } = options || {};
  const scale = Math.min(w / 5.4, h / 4.8);
  const x = w / 2;
  const y = h * 0.51;

  ctx.fillStyle = FLOOR;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = LINE;
  ctx.fillRect(0, h * 0.9, w, Math.max(1, h * 0.003));
  ctx.beginPath();
  ctx.ellipse(x, h * 0.89, scale * 0.85, scale * 0.12, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#0c0d0f';
  ctx.fill();
  figure(ctx, points, null, x, y, scale, accent || TAPES[0], false, true);

  if (Number.isFinite(beat)) {
    const active = ((Math.floor(beat) % 8) + 8) % 8;
    const markWidth = Math.min(w * 0.065, scale * 0.27);
    const gap = markWidth * 0.4;
    const start = x - (8 * markWidth + 7 * gap) / 2;
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i === active ? accent || TAPES[0] : LINE;
      ctx.fillRect(start + i * (markWidth + gap), h * 0.96, markWidth, Math.max(2, h * 0.008));
    }
  }
}

function standHere(ctx, x, width, height, color, name) {
  const size = Math.min(width * 0.17, height * 0.16);
  const top = height * 0.24;
  ctx.save();
  ctx.globalAlpha = 0.7;
  circle(ctx, [x, top], size * 0.25, color);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = size * 0.28;
  ctx.beginPath();
  segment(ctx, [x, top + size * 0.38], [x, top + size * 1.3]);
  segment(ctx, [x - size * 0.55, top + size * 0.85], [x, top + size * 0.48]);
  segment(ctx, [x, top + size * 0.48], [x + size * 0.55, top + size * 0.85]);
  segment(ctx, [x - size * 0.4, top + size * 2], [x, top + size * 1.25]);
  segment(ctx, [x, top + size * 1.25], [x + size * 0.4, top + size * 2]);
  ctx.stroke();
  ctx.restore();
  const fontSize = Math.max(10, Math.min(24, width * 0.11, height * 0.05));
  label(ctx, name, x, height * 0.75, width * 0.9, color, fontSize);
  label(ctx, 'STAND HERE', x, height * 0.81, width * 0.9, CHALK, fontSize * 0.75);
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
    if (!spot) return;
    standHere(ctx, laneWidth * (i + 0.5), laneWidth, h, spot.color || TAPES[i], spot.name);
  });

  people.forEach((player, i) => {
    if (!player) return;
    let x = laneWidth * (i + 0.5);
    if (Number.isFinite(player.x)) {
      const position = Math.max(0, Math.min(1, player.x));
      // Camera x is in the unmirrored source; demo x is already a stage position.
      x = demo ? w * position : w - (videoRect ? videoRect.x + position * videoRect.width : w * position);
    }
    const scale = Math.min(laneWidth / 3.8, h / 4.8);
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
      figure(ctx, player.points, player.conf, x, h * 0.51, scale, color, !demo);
    }
    label(ctx, player.name, x, h * 0.93, laneWidth * 0.9, color,
      Math.max(10, Math.min(24, laneWidth * 0.1, h * 0.045)));
  });
}