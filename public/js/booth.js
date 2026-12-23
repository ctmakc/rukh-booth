import { RoomSocket } from './socket.js';
import { ROUTINES, poseAt, moveAt } from './coach.js';
import { Track } from './music.js';
import { Dancer } from './score.js';
import { PoseCamera, Slots } from './pose.js';
import { drawCoach, drawStage } from './draw.js';
import qrcode from '../vendor/qrcode.mjs';

const $ = (id) => document.getElementById(id);
const colors = ['#ff4f8b', '#3dd6f5', '#c5f04a', '#ff9a3c'];
const demoNames = ['Nova', 'Pixel', 'Juno', 'Mika'];
const params = new URLSearchParams(location.search);
const validRoom = (code) => /^[A-Z0-9]{4,6}$/.test(code || '');
const room = chooseRoom();
const length = Math.max(5, Math.min(300, Number(params.get('len')) || 45));
const demoCount = Math.max(0, Math.min(4, Math.floor(Number(params.get('demo')) || 0)));
const accent = /^[0-9a-f]{6}$/i.test(params.get('accent') || '') ? `#${params.get('accent')}` : colors[0];
const routineIndex = Math.max(0, ROUTINES.findIndex((item) => item.id === params.get('routine')));

const state = {
  screen: 'lobby', queue: { waiting: [], round: [], board: [], phase: null },
  online: false, groupSize: demoCount || 4, routineIndex, round: [], dancers: [],
  players: [], cameraStatus: demoCount ? 'DEMO FLOOR' : 'NO CAMERA', cameraMessage: '',
  cameraStarted: false, cameraStarting: false, cameraIndex: 0, lastVideoTime: -1,
  readySince: null, startAt: 0, resultsAt: 0, results: [], donePending: false,
  doneSent: false, autoCall: !!demoCount, firstDemoCall: !!demoCount, callPending: false, startPending: false,
  autoCallSince: null, terminal: false, soundGesture: false,
  muted: false, audio: null, track: null, lastHitCount: -1, lastRender: 0,
};
const camera = new PoseCamera($('video'));
let slots = new Slots(4);
let socket;

function chooseRoom() {
  let code = (params.get('room') || '').toUpperCase();
  if (!validRoom(code)) {
    try { code = sessionStorage.getItem('rukh.booth.room') || ''; } catch {}
    if (!validRoom(code)) {
      const bytes = new Uint8Array(4);
      crypto.getRandomValues(bytes);
      code = Array.from(bytes, (byte) => String.fromCharCode(65 + byte % 26)).join('');
    }
  }
  try { sessionStorage.setItem('rukh.booth.room', code); } catch {}
  params.set('room', code);
  const search = params.toString();
  history.replaceState(null, '', `${location.pathname}?${search}${location.hash}`);
  return code;
}

function makeQR() {
  const url = new URL('/join', location.origin);
  url.searchParams.set('room', room);
  $('joinUrl').textContent = `${url.host}${url.pathname}`;
  const qr = qrcode(0, 'M');
  qr.addData(url.href);
  qr.make();
  const canvas = $('qr');
  const count = qr.getModuleCount();
  const scale = 8, margin = 4;
  canvas.width = canvas.height = (count + margin * 2) * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      if (qr.isDark(y, x)) ctx.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale);
    }
  }
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setScreen(screen) {
  state.screen = screen;
  document.body.dataset.screen = screen;
  state.readySince = null;
  $('countOverlay').hidden = screen !== 'countin';
  $('roundStatus').textContent = ({ lobby: 'THE FLOOR IS OPEN', called: 'GROUP CALLED', countin: 'GET READY', playing: 'ROUND IN PROGRESS', results: 'ROUND COMPLETE' })[screen];
  $('danceEyebrow').textContent = screen === 'called' ? 'YOUR TURN' : 'FOLLOW THE COACH';
  $('danceTitle').textContent = screen === 'called' ? 'TAKE YOUR PLACES' : screen === 'countin' ? 'GET READY' : 'MAKE YOUR MOVE';
  $('startText').textContent = ({ lobby: state.autoCall ? 'BOOTH OPEN / CALL GROUP' : 'OPEN BOOTH', called: 'START ROUND', countin: 'ROUND STARTING', playing: 'ROUND IN PROGRESS', results: 'NEXT GROUP AUTOMATIC' })[screen];
  document.querySelectorAll('[data-action="start"]').forEach((button) => {
    button.disabled = !['lobby', 'called'].includes(screen);
  });
  $('hostHint').textContent = screen === 'lobby' ? (state.autoCall ? 'Enter calls the next group. Escape closes the booth.' : 'Enter to open the booth and start the camera.')
    : screen === 'called' ? 'Stand in your colour. Start is automatic when everyone is in view, or press Enter.'
    : screen === 'results' ? 'Next group is called automatically. Escape cancels.' : 'Follow the coach. Escape cancels the round.';
  renderLobby();
}

function renderLobby() {
  $('emptyLine').textContent = state.autoCall ? 'Booth is open. The first group is called when guests join.' : 'The line is empty. Scan to be first.';
  $('lobbyCameraMessage').textContent = state.cameraMessage;
  $('lobbyCameraMessage').hidden = !state.cameraMessage;
}

function renderQueue() {
  const waiting = state.queue.waiting || [], board = state.queue.board || [];
  $('waitingList').replaceChildren(...waiting.slice(0, 5).map((ticket) => {
    const row = element('li');
    row.append(element('span', '', ticket.name), element('strong', '', `#${ticket.n}`));
    return row;
  }));
  $('boardList').replaceChildren(...board.slice(0, 10).map((entry, index) => {
    const row = element('li');
    row.append(element('span', '', `${index + 1}. ${entry.name}`), element('strong', '', Number(entry.score).toLocaleString('en-US')));
    return row;
  }));
  $('emptyLine').hidden = waiting.length > 0;
  $('emptyBoard').hidden = board.length > 0;
  $('resultsBoardList').replaceChildren(...board.slice(0, 10).map((entry, index) => {
    const roundIndex = state.round.findIndex((ticket) => ticket.n === entry.n);
    const row = element('li', roundIndex >= 0 ? 'current-player' : '');
    if (roundIndex >= 0) row.style.setProperty('--tape', colors[roundIndex]);
    row.append(element('span', '', `${index + 1}. ${entry.name}`),
      element('strong', '', Number(entry.score).toLocaleString('en-US')));
    return row;
  }));
  $('resultsBoardEmpty').hidden = board.length > 0;
}

function renderLanes() {
  $('lanes').style.gridTemplateColumns = `repeat(${Math.max(1, state.round.length)}, minmax(0, 1fr))`;
  $('lanes').replaceChildren(...state.round.map((ticket, index) => {
    const lane = element('div', 'lane');
    lane.style.setProperty('--tape', colors[index]);
    const dancer = state.dancers[index];
    const hit = state.lastHitCount >= 0 ? dancer?.hitAt(state.lastHitCount) || dancer?.hitAt(state.lastHitCount - 1) : null;
    lane.append(element('strong', 'lane-name', `${index + 1} / ${ticket.name}`),
      element('span', 'lane-score', (dancer?.total() || 0).toLocaleString('en-US')),
      element('span', 'lane-label', hit ? `${hit.label} / ${hit.timing}` : state.screen === 'playing' ? 'STEP IN' : 'READY'));
    return lane;
  }));
}

function renderResults() {
  const sorted = state.results.slice().sort((a, b) => b.total - a.total);
  $('resultsList').replaceChildren(...sorted.map((result, index) => {
    const row = element('li');
    row.style.setProperty('--tape', result.color);
    const info = element('div');
    info.append(element('div', 'result-name', result.name), element('div', 'result-best', `BEST MOVE / ${result.total && result.best ? result.best : 'No moves seen'}`));
    row.append(element('span', 'result-place', String(index + 1).padStart(2, '0')), info,
      element('strong', 'result-score', result.total.toLocaleString('en-US')));
    return row;
  }));
}

function syncSettings() {
  socket?.send({ type: 'q-sync', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', groupSize: state.groupSize });
  document.querySelectorAll('[data-size]').forEach((button) => {
    button.setAttribute('aria-pressed', String(Number(button.dataset.size) === state.groupSize));
  });
}

function onConnection(status) {
  state.online = status === 'open';
  state.callPending = false;
  state.doneSent = false;
  $('connection').dataset.online = String(state.online);
  $('connection').textContent = state.online ? 'LINE ONLINE' : status === 'replaced' ? 'SCREEN REPLACED' : 'LINE OFFLINE';
  if (status === 'replaced' || status === 'denied') {
    state.terminal = true;
    stopTrack();
    $('roomConflictMessage').textContent = status === 'denied' ? 'ANOTHER SCREEN HOSTS THIS ROOM' : 'THIS SCREEN WAS REPLACED';
    $('roomConflict').hidden = false;
  }
  if (state.online) syncSettings();
}

function onQueueMessage(message) {
  if (message.type === 'q-error') {
    state.callPending = false;
    state.doneSent = false;
    if (state.startPending) {
      state.startPending = false;
      stopTrack();
      setScreen('called');
    }
    $('hostHint').textContent = `Line: ${String(message.error).replaceAll('-', ' ')}.`;
    return;
  }
  if (message.type !== 'q-state') return;
  state.queue = message;
  renderQueue();
  if (message.phase === 'called' && (state.screen === 'lobby' || state.screen === 'called')) {
    state.callPending = false;
    const oldIds = state.round.map((ticket) => ticket.id).join(',');
    state.round = message.round || [];
    if (state.screen !== 'called' || oldIds !== state.round.map((ticket) => ticket.id).join(',')) {
      slots = new Slots(Math.max(1, state.round.length));
      state.players = [];
      state.dancers = [];
      state.lastHitCount = -1;
      setScreen('called');
    }
    renderLanes();
  } else if (message.phase === 'playing') {
    state.startPending = false;
    if (state.screen === 'lobby') {
      // A reloaded screen cannot reconstruct an interrupted round's scores.
      state.round = message.round || [];
      state.results = state.round.map((ticket, i) => ({ name: ticket.name, color: colors[i], total: 0, best: '' }));
      state.donePending = true;
    }
    sendResults();
  } else if (!message.phase) {
    if (state.donePending) {
      state.donePending = false;
      state.doneSent = false;
      state.resultsAt = performance.now();
      renderResults();
      setScreen('results');
    } else if (state.screen === 'called') {
      state.round = [];
      setScreen('lobby');
    }
  }
}

function createDemoGuest(name) {
  let id = '', pending = '', guest;
  const join = () => {
    if (!pending && guest?.open && guest.send({ type: 'q-join', name })) pending = 'join';
  };
  guest = new RoomSocket(room, 'guest', {
    onState(status) {
      pending = '';
      if (status === 'open') {
        if (id && guest.send({ type: 'q-resume', id })) pending = 'resume';
        else join();
      }
    },
    onMessage(message) {
      if (message.type === 'q-error') {
        pending = '';
        if (message.error === 'not-found') { id = ''; join(); }
        return;
      }
      if (message.type !== 'q-state' || !message.ticket) return;
      if (pending === 'join' && message.ticket.id === id) return;
      pending = '';
      id = message.ticket.id;
      if (['done', 'skipped', 'left'].includes(message.ticket.state)) join();
    },
  });
  return guest;
}

async function startCamera(deviceId) {
  if (demoCount || state.cameraStarting || (state.cameraStarted && !deviceId)) return;
  state.cameraStarting = true;
  state.cameraStarted = false;
  state.cameraStatus = 'MODEL LOADING';
  state.cameraMessage = 'Loading camera and pose model…';
  renderLobby();
  try {
    await camera.start(deviceId);
    state.cameraStarted = true;
    state.cameraStatus = 'CAMERA LIVE';
    state.cameraMessage = '';
    state.lastVideoTime = -1;
  } catch (error) {
    state.cameraStarted = false;
    state.cameraStatus = error?.name === 'NotAllowedError' ? 'CAMERA REFUSED' : 'NO CAMERA';
    state.cameraMessage = error?.name === 'NotAllowedError' ? 'Camera permission refused. Allow it in your browser or press Enter to start.'
      : 'Camera or pose model unavailable. Check the camera or press Enter to start.';
  } finally {
    state.cameraStarting = false;
    renderLobby();
  }
}

async function nextCamera() {
  if (demoCount) { state.cameraMessage = 'Demo mode uses a virtual floor.'; renderLobby(); return; }
  try {
    if (!state.cameraStarted) { await startCamera(); return; }
    const devices = await camera.cameras();
    if (!devices.length) { state.cameraMessage = 'No camera found.'; return; }
    const currentId = $('video').srcObject?.getVideoTracks()[0]?.getSettings().deviceId;
    const current = devices.findIndex((device) => device.deviceId === currentId);
    state.cameraIndex = (current + 1 + devices.length) % devices.length;
    await startCamera(devices[state.cameraIndex].deviceId);
  } catch { state.cameraMessage = 'Could not change camera.'; }
  finally { renderLobby(); }
}

function prepareAudio() {
  try {
    if (!state.audio) state.audio = new (window.AudioContext || window.webkitAudioContext)();
    if (state.muted) return;
    const ready = () => {
      if (state.audio.state !== 'running' || state.muted) return;
      $('soundPrompt').hidden = true;
      startTrack();
    };
    if (state.audio.state === 'suspended') state.audio.resume().then(ready).catch(() => {});
    else ready();
  } catch { /* The round can still run without audio. */ }
}

function stopTrack() {
  state.track?.stop();
  state.track = null;
}

function startTrack() {
  if (state.track || state.terminal || !['countin', 'playing'].includes(state.screen) ||
      !state.audio || state.audio.state !== 'running' || state.muted) return;
  const routine = ROUTINES[state.routineIndex];
  state.track = new Track(state.audio, routine);
  // Align a late audio unlock with the visual beat rather than restarting the song.
  const origin = state.audio.currentTime - (performance.now() - state.startAt) / 1000;
  state.track.start(origin, length * routine.bpm / 60);
}

function callGroup() {
  if (!state.online || state.callPending || !state.queue.waiting?.length) return;
  state.callPending = socket.send({ type: 'q-call', count: state.groupSize });
  if (state.callPending) state.firstDemoCall = false;
}

function beginRound() {
  if (state.screen !== 'called' || !state.round.length || state.startPending || !state.online) return;
  if (!socket.send({ type: 'q-start' })) return;
  state.startPending = true;
  const routine = ROUTINES[state.routineIndex];
  const beats = length * routine.bpm / 60;
  state.dancers = state.round.map(() => {
    const dancer = new Dancer(routine);
    dancer.setLength(beats);
    return dancer;
  });
  state.lastHitCount = -1;
  state.startAt = performance.now();
  stopTrack();
  setScreen('countin');
  startTrack();
}

function finishRound() {
  if (state.donePending) return;
  stopTrack();
  state.results = state.round.map((ticket, index) => {
    const summary = state.dancers[index].summary();
    return { name: ticket.name, color: colors[index], total: Math.round(summary.total), best: summary.best };
  });
  state.donePending = true;
  sendResults();
}

function sendResults() {
  if (!state.donePending || state.doneSent || state.queue.phase !== 'playing') return;
  state.doneSent = socket.send({ type: 'q-done', results: state.results.map((result) => result.total) });
}

function cancelRound() {
  stopTrack();
  state.donePending = false;
  state.doneSent = false;
  state.startPending = false;
  state.autoCall = false;
  state.autoCallSince = null;
  if (state.queue.phase || state.callPending) socket.send({ type: 'q-clear' });
  state.callPending = false;
  state.round = [];
  state.dancers = [];
  setScreen('lobby');
}

function hostAction(action, firstGesture = false) {
  if (action === 'new-room') {
    const bytes = new Uint8Array(4);
    let code;
    do {
      crypto.getRandomValues(bytes);
      code = Array.from(bytes, (byte) => String.fromCharCode(65 + byte % 26)).join('');
    } while (code === room);
    const url = new URL(location.href);
    url.searchParams.set('room', code);
    location.assign(url.href);
    return;
  }
  if (state.terminal) return;
  if (action === 'start') {
    prepareAudio();
    if (state.screen === 'lobby') {
      state.autoCall = true;
      state.firstDemoCall = false;
      state.autoCallSince = null;
      setScreen('lobby');
      startCamera();
      callGroup();
    } else if (state.screen === 'called') { startCamera(); beginRound(); }
  } else if (action === 'skip' && state.screen === 'called') {
    const ticket = state.round.find((item) => Date.now() - item.calledAt >= 45000);
    if (ticket) socket.send({ type: 'q-skip', id: ticket.id });
    else $('hostHint').textContent = 'Skip is available 45 seconds after a group is called.';
  } else if (action === 'routine' && ['lobby', 'called', 'results'].includes(state.screen)) {
    state.routineIndex = (state.routineIndex + 1) % ROUTINES.length;
  } else if (action === 'camera') nextCamera();
  else if (action === 'mute') {
    if (firstGesture && !state.muted) return;
    state.muted = !state.muted;
    $('muteText').textContent = state.muted ? 'UNMUTE' : 'MUTE';
    if (state.muted) { stopTrack(); state.audio?.suspend(); }
    else prepareAudio();
  } else if (action === 'fullscreen') {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen?.().catch(() => {});
  } else if (action === 'cancel') cancelRound();
}

function demoPlayers(beat) {
  return state.round.map((ticket, index) => {
    const delay = [0.10, 0.18, 0.23, 0.28][index];
    const amount = [0.35, 0.52, 0.69, 0.84][index];
    const coach = poseAt(ROUTINES[state.routineIndex], Math.max(0, beat - delay));
    const points = coach.map((point) => point.slice());
    const segments = [[1, 3], [2, 4], [3, 5], [4, 6], [7, 9], [8, 10], [9, 11], [10, 12]];
    segments.forEach(([from, to], joint) => {
      const dx = coach[to][0] - coach[from][0], dy = coach[to][1] - coach[from][1];
      const angle = (joint % 2 ? 1 : -1) * amount + 0.08 * Math.sin(beat * 0.7 + joint * 1.7 + index);
      const cos = Math.cos(angle), sin = Math.sin(angle);
      points[to] = [points[from][0] + dx * cos - dy * sin, points[from][1] + dx * sin + dy * cos];
    });
    return { points, conf: Array(13).fill(1), x: (index + 0.5) / state.round.length, name: ticket.name, color: colors[index] };
  });
}

function readPlayers(now, beat) {
  if (demoCount) return demoPlayers(beat);
  if (state.cameraStarted && (!$('video').srcObject?.getVideoTracks().some((track) => track.readyState === 'live') || $('video').readyState < 2)) {
    state.players = [];
    return state.players;
  }
  if (state.cameraStarted && $('video').currentTime !== state.lastVideoTime) {
    state.lastVideoTime = $('video').currentTime;
    try {
      const detection = camera.detect(now);
      const bodies = detection.bodies.map((body, index) => ({ ...body, landmarks: detection.landmarks[index] }))
        .filter((body) => body.conf.filter((value) => value >= 0.5).length >= 7);
      state.players = slots.update(bodies).map((body, index) => body && ({ ...body, name: state.round[index]?.name, color: colors[index] }));
    } catch { state.cameraMessage = 'Camera tracking unavailable.'; }
  }
  return state.players;
}

function updateFloorMessage(players) {
  $('cameraStatus').textContent = state.cameraStatus;
  if (state.cameraMessage) $('floorMessage').textContent = state.cameraMessage;
  else if (!demoCount && !state.cameraStarted) $('floorMessage').textContent = 'No camera. Press Camera to allow access.';
  else if (state.screen === 'called' && players.filter(Boolean).length < state.round.length) {
    const missing = state.round.length - players.filter(Boolean).length;
    $('floorMessage').textContent = `Waiting for ${missing} ${missing === 1 ? 'body' : 'bodies'} in view. Enter starts now.`;
  } else $('floorMessage').textContent = demoCount ? 'Demo floor / no camera needed' : 'Camera stays on this device.';
}

function updateDance(now) {
  const routine = ROUTINES[state.routineIndex];
  const elapsedBeat = (now - state.startAt) / 1000 * routine.bpm / 60 - 8;
  const beat = state.screen === 'called' ? (now / 1000 * routine.bpm / 60) : elapsedBeat;
  const players = readPlayers(now, Math.max(0, beat));
  drawCoach($('coach'), poseAt(routine, Math.max(0, beat)), { accent, beat });
  drawStage($('stage'), { video: $('video'), players, called: state.screen === 'called' ? state.round.map((ticket, index) => ({ name: ticket.name, color: colors[index] })) : [], demo: !!demoCount });
  updateFloorMessage(players);
  $('routineTitle').textContent = routine.title.toUpperCase();
  const currentMove = moveAt(routine, Math.max(0, beat));
  const nextMove = moveAt(routine, Math.floor(Math.max(0, beat) / 8) * 8 + 8);
  $('moveNow').textContent = currentMove.name;
  $('moveNext').textContent = nextMove.name;
  const count = ((Math.floor(Math.max(0, beat)) % 8) + 8) % 8;
  Array.from($('ruler').children).forEach((node, index) => node.classList.toggle('active', index === count));
  $('clock').textContent = String(state.screen === 'called' ? length : Math.max(0, Math.ceil(length - Math.max(0, beat) * 60 / routine.bpm)));

  if (state.screen === 'called') {
    const ready = state.round.length > 0 && players.filter(Boolean).length >= state.round.length;
    if (!ready) state.readySince = null;
    else if (state.readySince === null) state.readySince = now;
    else if (now - state.readySince >= 2000) beginRound();
    return;
  }
  if (state.screen === 'countin') {
    $('countOverlay').textContent = beat < -4 ? 'READY' : String(Math.min(8, Math.floor(beat + 9)));
    if (beat >= 0) { setScreen('playing'); renderLanes(); }
  }
  if (state.screen === 'playing') {
    players.forEach((player, index) => {
      if (player && state.dancers[index]) state.dancers[index].push(beat, player.points, player.conf);
    });
    state.lastHitCount = Math.floor(beat - 0.45);
    if (beat >= length * routine.bpm / 60) finishRound();
  }
  if (now - state.lastRender > 150) { renderLanes(); state.lastRender = now; }
}

function frame(now) {
  if (state.terminal) return;
  if (state.screen === 'lobby') {
    const routine = ROUTINES[state.routineIndex];
    const beat = now / 1000 * routine.bpm / 60;
    drawCoach($('lobbyCoach'), poseAt(routine, beat), { accent, beat });
    const waiting = state.queue.waiting?.length || 0;
    if (!waiting) state.autoCallSince = null;
    else if (state.autoCall && state.online) {
      if (state.autoCallSince === null) state.autoCallSince = now;
      if (waiting >= state.groupSize || (!state.firstDemoCall && now - state.autoCallSince >= 8000)) callGroup();
    }
  } else if (['called', 'countin', 'playing'].includes(state.screen)) updateDance(now);
  else if (state.screen === 'results') {
    const remaining = Math.max(0, 12 - (now - state.resultsAt) / 1000);
    $('resultsTimer').textContent = String(Math.ceil(remaining));
    if (!remaining) { state.autoCall = true; state.autoCallSince = null; setScreen('lobby'); }
  }
  requestAnimationFrame(frame);
}

function init() {
  $('roomCode').textContent = room;
  $('joinCode').textContent = room;
  $('lobbyRoundLength').textContent = String(length);
  $('brand').textContent = (params.get('brand') || 'RUKH BOOTH').slice(0, 40);
  document.body.style.setProperty('--accent', accent);
  for (let i = 1; i <= 8; i++) $('ruler').append(element('span', '', String(i)));
  makeQR();
  socket = new RoomSocket(room, 'screen', { onMessage: onQueueMessage, onState: onConnection });
  for (let i = 0; i < demoCount; i++) createDemoGuest(demoNames[i]);
  $('soundPrompt').hidden = !demoCount;
  document.addEventListener('click', (event) => {
    const firstGesture = !state.soundGesture;
    state.soundGesture = true;
    if (!state.muted && (!state.audio || state.audio.state !== 'running')) prepareAudio();
    const button = event.target.closest('button');
    if (button?.dataset.action) hostAction(button.dataset.action, firstGesture);
    else if (button?.dataset.size) { state.groupSize = Number(button.dataset.size); syncSettings(); }
  });
  document.addEventListener('keydown', (event) => {
    const firstGesture = !state.soundGesture;
    state.soundGesture = true;
    if (!state.muted && (!state.audio || state.audio.state !== 'running')) prepareAudio();
    const key = event.key.toLowerCase();
    if (event.repeat || (event.target instanceof HTMLButtonElement && key !== 'escape')) return;
    const action = { enter: 'start', s: 'skip', r: 'routine', f: 'fullscreen', c: 'camera', m: 'mute', escape: 'cancel' }[key];
    if (action) { event.preventDefault(); hostAction(action, firstGesture); }
    else if (/^[1-4]$/.test(key)) { state.groupSize = Number(key); syncSettings(); }
  });
  setScreen('lobby');
  syncSettings();
  requestAnimationFrame(frame);
}

init();