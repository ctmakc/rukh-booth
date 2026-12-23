import { RoomSocket } from './socket.js';

const $ = (id) => document.getElementById(id);
const active = new Set(['waiting', 'called', 'playing']);
const validRoom = (value) => /^[A-Z0-9]{4,6}$/.test(value);
const keyFor = (code) => `rukh.booth.ticket.${code}`;
let room = '', socket = null, ticket = null, ticketId = '', pending = null;
let connected = false, ready = false, failed = false, showForm = true, storageFailed = false;
let generation = 0;

function storage(method, value) {
  try {
    if (method === 'get') return localStorage.getItem(keyFor(room)) || '';
    if (method === 'set') localStorage.setItem(keyFor(room), value);
    else localStorage.removeItem(keyFor(room));
  } catch {
    storageFailed = true;
  }
  return '';
}

function message(text) {
  $('message').textContent = text;
  $('message').hidden = !text;
}

function fieldError(input, error, text) {
  $(error).textContent = text;
  if (text) $(input).setAttribute('aria-invalid', 'true');
  else $(input).removeAttribute('aria-invalid');
}

function render() {
  const status = $('connection');
  status.dataset.state = connected ? 'open' : socket?.state === 'replaced' ? 'replaced' : 'closed';
  status.textContent = !socket ? 'Enter a room code to connect.'
    : socket.state === 'replaced' ? 'Connection closed. Try connecting again.'
    : !connected ? (ticketId ? 'Line offline. Reconnecting… Your ticket stays in line.' : 'Line offline. Connecting to the room…')
    : failed ? 'Connected, but the line is unavailable.'
    : !ready ? 'Connected. Checking your ticket…' : 'Connected to the line';
  $('retry').hidden = !failed && socket?.state !== 'replaced';
  $('storageWarning').hidden = !storageFailed;
  $('nameForm').hidden = !showForm;
  $('ticket').hidden = showForm || !ticket;
  const canAct = connected && ready && !pending && !failed;
  $('joinButton').disabled = !canAct;
  $('joinButton').textContent = pending === 'join' ? 'Joining…' : 'Get a ticket';
  $('leaveButton').disabled = !canAct;
  $('leaveButton').textContent = pending === 'leave' ? 'Leaving…' : 'Leave the line';
  $('againButton').disabled = !canAct;
  $('changeRoom').hidden = (!!ticket && active.has(ticket.state)) || !!pending;
  if (!ticket) return;

  const states = {
    waiting: ['You’re in line.', 'Keep this page open and watch the TV for your turn.'],
    called: ['YOU ARE UP', 'Head to the dance floor now.'],
    playing: ['Time to dance.', 'Your round is in progress.'],
    done: ['Round complete.', 'Thanks for dancing. Want another turn?'],
    skipped: ['Missed your turn.', 'Your turn was skipped. Join the line again when you’re ready.'],
    left: ['You left the line.', 'You can join again whenever you’re ready.'],
  };
  const state = states[ticket.state] || ['Ticket update', 'Watch the TV for your turn.'];
  $('ticket').dataset.state = ticket.state;
  $('ticketNumber').textContent = `#${ticket.n}`;
  $('ticketName').textContent = ticket.name;
  $('ticketHeading').textContent = state[0];
  $('ticketDescription').textContent = state[1];
  $('ticketStats').hidden = ticket.state !== 'waiting';
  $('position').textContent = Number.isInteger(ticket.position) ? String(ticket.position) : '—';
  $('rounds').textContent = Number.isInteger(ticket.roundsToWait) ? String(ticket.roundsToWait) : '—';
  $('leaveButton').hidden = !active.has(ticket.state);
  $('againButton').hidden = active.has(ticket.state);
}

function send(obj) {
  if (!socket?.send(obj)) {
    connected = false;
    ready = false;
    pending = null;
    render();
    return false;
  }
  return true;
}

function onState(state) {
  connected = state === 'open';
  ready = false;
  failed = false;
  if (connected) {
    // The first projection belongs to the new, unbound socket, not the saved ticket.
    pending = ticketId ? 'resume' : 'sync';
    if (ticketId) send({ type: 'q-resume', id: ticketId });
  } else {
    if (pending === 'join') message('Your request may have gone through. Ask the host to check before joining again.');
    pending = null;
  }
  render();
}

function onMessage(m) {
  if (m.type === 'q-error') {
    const operation = pending;
    pending = null;
    if (operation === 'resume' && m.error === 'not-found') {
      storage('remove');
      ticketId = ''; ticket = null; showForm = true; ready = true;
      message('Your saved ticket was not found. You can join the line again.');
    } else if (operation === 'resume' || operation === 'sync') {
      ready = false; failed = true;
      message('Could not check your ticket. Try the connection again.');
    } else if (m.error === 'invalid-name') {
      fieldError('nameInput', 'nameError', 'Choose a different nickname, 2–12 characters long.');
      $('nameInput').focus();
    } else if (m.error === 'queue-full') {
      message('The line is full. Please try again later.');
    } else {
      message(m.error === 'active-ticket' ? 'You already have an active ticket. Reconnect to check your place.'
        : 'Could not update your ticket. Please try again.');
      if (m.error === 'active-ticket' || m.error === 'not-active' || m.error === 'unauthorized') {
        ready = false; failed = true;
      }
    }
    render();
    return;
  }
  if (m.type !== 'q-state') return;
  const next = m.ticket;
  if (failed && !next) return;
  if (pending === 'resume' && (!next || next.id !== ticketId)) return;
  if (pending === 'join' && (!next || next.id === ticketId)) return;
  if (next && typeof next.id === 'string' && next.id) {
    const joined = pending === 'join';
    const restored = pending === 'resume' && !ticket;
    if (next.state === 'called' && (ticket?.id !== next.id || ticket.state !== 'called')) {
      try { navigator.vibrate?.([200, 100, 200]); } catch { /* Vibration is optional. */ }
    }
    ticket = next;
    ticketId = next.id;
    storage('set', ticketId);
    if (joined || restored) { showForm = false; message(''); }
  } else if (!pending || pending === 'sync') {
    ticket = null;
  }
  if (pending !== 'leave' || !next || !active.has(next.state)) pending = null;
  ready = true;
  failed = false;
  render();
}

function connect(code, preserveTicket = false) {
  const current = ++generation;
  const previousId = preserveTicket && code === room ? ticketId : '';
  socket?.close();
  room = code; ticket = null; pending = null; connected = false; ready = false; failed = false; showForm = true;
  storageFailed = false;
  ticketId = previousId || storage('get');
  message('');
  fieldError('nameInput', 'nameError', '');
  $('roomLabel').textContent = `ROOM ${room}`;
  $('roomLabel').hidden = false;
  $('roomForm').hidden = true;
  $('guestArea').hidden = false;
  const url = new URL(location.href);
  url.searchParams.set('room', room);
  history.replaceState(null, '', url);
  socket = new RoomSocket(room, 'guest', {
    onMessage: (m) => { if (current === generation) onMessage(m); },
    onState: (state) => { if (current === generation) onState(state); },
  });
  render();
}

$('roomForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = $('roomInput').value.trim().toUpperCase();
  if (!validRoom(code)) {
    fieldError('roomInput', 'roomError', 'Enter the 4–6 letter or number code shown on the TV.');
    $('roomInput').focus();
    return;
  }
  fieldError('roomInput', 'roomError', '');
  connect(code);
});

$('nameForm').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!connected || !ready || pending || failed) return;
  const name = $('nameInput').value.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  if (Array.from(name).length < 2 || Array.from(name).length > 12) {
    fieldError('nameInput', 'nameError', 'Enter a nickname with 2–12 characters.');
    $('nameInput').focus();
    return;
  }
  fieldError('nameInput', 'nameError', '');
  message('');
  pending = 'join';
  send({ type: 'q-join', name });
  render();
});

$('leaveButton').addEventListener('click', () => {
  if (!connected || !ready || pending || !ticketId || !active.has(ticket?.state)) return;
  message('');
  pending = 'leave';
  send({ type: 'q-leave', id: ticketId });
  render();
});

$('againButton').addEventListener('click', () => {
  if (!connected || !ready || pending || !ticket || active.has(ticket.state)) return;
  showForm = true;
  message('');
  render();
  $('nameInput').focus();
});

$('retry').addEventListener('click', () => {
  connect(room, true);
});

$('changeRoom').addEventListener('click', () => {
  generation++;
  socket?.close(); socket = null; room = ''; ticket = null; ticketId = ''; pending = null; connected = false; ready = false;
  $('guestArea').hidden = true;
  $('roomLabel').hidden = true;
  $('roomForm').hidden = false;
  const url = new URL(location.href);
  url.searchParams.delete('room');
  history.replaceState(null, '', url);
  render();
  $('roomInput').focus();
});

const initialRoom = (new URLSearchParams(location.search).get('room') || '').trim().toUpperCase();
if (validRoom(initialRoom)) connect(initialRoom);
else {
  $('roomInput').value = initialRoom;
  if (initialRoom) fieldError('roomInput', 'roomError', 'That room code is invalid. Enter the code shown on the TV.');
}