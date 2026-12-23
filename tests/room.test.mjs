import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { Room } from '../worker/index.js';
import { RoomSocket } from '../public/js/socket.js';

const NativeResponse = globalThis.Response;
globalThis.Response = class extends NativeResponse {
  constructor(body, options = {}) {
    if (options.status === 101) return { status: 101, webSocket: options.webSocket };
    super(body, options);
  }
};
globalThis.WebSocketRequestResponsePair = class {
  constructor(request, response) { Object.assign(this, { request, response }); }
};

class Socket {
  constructor() { this.readyState = 1; this.messages = []; }
  serializeAttachment(value) { this.attachment = structuredClone(value); }
  deserializeAttachment() { return structuredClone(this.attachment); }
  send(value) { this.messages.push(JSON.parse(value)); }
  close(code, reason) { this.readyState = 3; this.closed = { code, reason }; }
}
globalThis.WebSocketPair = class {
  constructor() { this[0] = new Socket(); this[1] = new Socket(); }
};

class FakeState {
  constructor() {
    this.sockets = [];
    this.values = new Map();
    this.puts = 0;
    this.storage = {
      get: async (key) => structuredClone(this.values.get(key)),
      put: async (key, value) => {
        await Promise.resolve();
        this.puts++;
        this.values.set(key, structuredClone(value));
      },
    };
  }
  blockConcurrencyWhile(fn) { return fn(); }
  setWebSocketAutoResponse(pair) { this.autoResponse = pair; }
  acceptWebSocket(socket) { this.sockets.push(socket); }
  getWebSockets() { return this.sockets.filter((socket) => socket.readyState !== 3); }
}

const request = (path = '/ws/ABCD?role=guest', upgrade = 'websocket') => new Request(`https://example.test${path}`, {
  headers: upgrade ? { Upgrade: upgrade } : {},
});
const HOST_KEY = '0123456789abcdef0123456789abcdef';
const OTHER_KEY = 'abcdef0123456789abcdef0123456789';
const send = (room, socket, message) => room.webSocketMessage(socket, typeof message === 'string' ? message : JSON.stringify(message));
const last = (socket) => socket.messages.at(-1);
async function connect(room, state, role = 'guest', key = HOST_KEY) {
  const response = await room.fetch(request(`/ws/ABCD?role=${role}${role === 'screen' ? `&key=${key}` : ''}`));
  assert.equal(response.status, 101);
  return state.sockets.at(-1);
}

test('worker validates and routes upgrades, and delegates other assets', async () => {
  const calls = [];
  const env = {
    ASSETS: { fetch: async () => new Response('asset') },
    ROOMS: { idFromName: (name) => { calls.push(name); return name; }, get: () => ({ fetch: async () => new Response('room') }) },
  };
  assert.equal(await (await worker.fetch(request('/hello'), env)).text(), 'asset');
  for (const path of ['/ws/abc?role=guest', '/ws/ABCDEXX?role=guest', '/ws/ABCD?role=other', '/ws/ABCD?role=guest&role=screen', '/ws/ABCD/x?role=guest', '/ws/ABCD?role=screen', '/ws/ABCD?role=screen&key=ABC', `/ws/ABCD?role=screen&key=${HOST_KEY.toUpperCase()}`, `/ws/ABCD?role=screen&key=${HOST_KEY}%0A`, `/ws/ABCD?role=screen&key=${HOST_KEY}&key=${OTHER_KEY}`]) {
    assert.equal((await worker.fetch(request(path), env)).status, 400);
  }
  assert.equal((await worker.fetch(request('/ws/ABCD?role=guest', ''), env)).status, 426);
  assert.equal(await (await worker.fetch(request(`/ws/A1BC?role=screen&key=${HOST_KEY}`), env)).text(), 'room');
  assert.deepEqual(calls, ['A1BC']);
});

test('connections project separately, bind tickets and serialize concurrent joins', async () => {
  const state = new FakeState(), room = new Room(state, {});
  const screen = await connect(room, state, 'screen');
  const a = await connect(room, state), b = await connect(room, state);
  assert.ok(state.autoResponse instanceof WebSocketRequestResponsePair);
  assert.deepEqual({ ...state.autoResponse }, { request: 'ping', response: 'pong' });
  assert.deepEqual(last(a), { type: 'q-state', ticket: null, board: [] });
  await Promise.all([send(room, a, { type: 'q-join', name: 'Ada' }), send(room, b, { type: 'q-join', name: 'Bea' })]);
  const aId = a.deserializeAttachment().ticketId, bId = b.deserializeAttachment().ticketId;
  assert.ok(aId && bId && aId !== bId);
  assert.equal(last(a).ticket.id, aId);
  assert.equal(last(b).ticket.id, bId);
  assert.equal(last(a).waiting, undefined);
  assert.deepEqual(last(screen).waiting.map((ticket) => ticket.name), ['Ada', 'Bea']);
  assert.equal(state.values.size, 1);
  assert.deepEqual(Object.keys([...state.values.values()][0]).sort(), ['groupSize', 'hostKey', 'lastScreenAt', 'state', 'timeZone']);
  const count = screen.messages.length;
  await send(room, a, { type: 'q-leave', id: bId, ticketId: bId });
  assert.deepEqual(last(a), { type: 'q-error', error: 'unauthorized' });
  assert.equal(screen.messages.length, count);
});

test('sync validates role and settings, stores them, and affects guest projections', async () => {
  const state = new FakeState(), room = new Room(state, {});
  const screen = await connect(room, state, 'screen');
  const guests = [];
  for (const name of ['Ada', 'Bea', 'Cat']) {
    const guest = await connect(room, state);
    guests.push(guest);
    await send(room, guest, { type: 'q-join', name });
  }
  await send(room, guests[0], { type: 'q-sync', timeZone: 'UTC', groupSize: 2 });
  assert.equal(last(guests[0]).error, 'unauthorized');
  const puts = state.puts;
  await send(room, screen, { type: 'q-sync', timeZone: 'Not/AZone', groupSize: 2 });
  assert.equal(last(screen).type, 'q-error');
  await send(room, screen, { type: 'q-sync', timeZone: 'UTC', groupSize: 0 });
  assert.equal(last(screen).type, 'q-error');
  assert.equal(state.puts, puts);
  await send(room, screen, { type: 'q-sync', timeZone: 'Europe/London', groupSize: 2 });
  assert.equal(last(guests[2]).ticket.roundsToWait, 1);
  const stored = [...state.values.values()][0];
  assert.equal(stored.timeZone, 'Europe/London');
  assert.equal(stored.groupSize, 2);
});

test('hibernation restores state, attachments and rate history; resume rebinds a socket', async () => {
  const state = new FakeState();
  let room = new Room(state, {});
  const screen = await connect(room, state, 'screen');
  await send(room, screen, { type: 'q-sync', timeZone: 'Europe/London', groupSize: 3 });
  const a = await connect(room, state);
  await send(room, a, { type: 'q-join', name: 'Ada' });
  const id = a.deserializeAttachment().ticketId;
  room = new Room(state, {});
  await send(room, screen, { type: 'q-call' });
  await send(room, screen, { type: 'q-start' });
  await send(room, screen, { type: 'q-done', results: [300] });
  assert.equal(last(screen).board[0].score, 300);
  assert.equal([...state.values.values()][0].state.board.timeZone, 'Europe/London');
  await send(room, a, { type: 'q-leave', id });
  assert.equal(last(a).error, 'not-active');
  const b = await connect(room, state);
  await send(room, b, { type: 'q-resume', id });
  assert.equal(b.deserializeAttachment().ticketId, id);
  assert.equal(last(b).ticket.state, 'done');
});

test('screen replacement prevents old screen commands and guests are limited', async () => {
  const state = new FakeState(), room = new Room(state, {});
  const old = await connect(room, state, 'screen');
  const newer = await connect(room, state, 'screen');
  assert.equal(old.closed.code, 4000);
  old.readyState = 1;
  const before = newer.messages.length;
  await send(room, old, { type: 'q-clear' });
  assert.equal(newer.messages.length, before);
  for (let i = 0; i < 200; i++) await connect(room, state);
  assert.notEqual((await room.fetch(request())).status, 101);
  state.sockets.find((socket) => socket.deserializeAttachment().role === 'guest').readyState = 2;
  assert.equal((await room.fetch(request())).status, 101);
});

test('screen ownership survives hibernation and rejects another key without leaking it', async () => {
  const state = new FakeState();
  let room = new Room(state, {});
  const first = await connect(room, state, 'screen');
  const guest = await connect(room, state);
  await send(room, guest, { type: 'q-join', name: 'Ada' });
  room = new Room(state, {});
  const intruder = await connect(room, state, 'screen', OTHER_KEY);
  assert.equal(intruder.closed.code, 4003);
  assert.equal(intruder.messages.length, 0);
  assert.equal(first.readyState, 1);
  assert.equal(JSON.stringify(guest.messages).includes(HOST_KEY), false);
  assert.equal(JSON.stringify(intruder.closed).includes(OTHER_KEY), false);
  const replacement = await connect(room, state, 'screen');
  assert.equal(first.closed.code, 4000);
  assert.equal(last(replacement).waiting[0].name, 'Ada');
});

test('screen ownership expires only after twelve hours disconnected and clears the queue', async () => {
  const originalNow = Date.now;
  let now = 100000000;
  Date.now = () => now;
  try {
    const state = new FakeState();
    let room = new Room(state, {});
    const first = await connect(room, state, 'screen');
    const guest = await connect(room, state);
    await send(room, guest, { type: 'q-join', name: 'Ada' });
    now += 13 * 60 * 60 * 1000;
    assert.equal((await connect(room, state, 'screen', OTHER_KEY)).closed.code, 4003);
    await room.webSocketClose(first, 1000, '');
    assert.equal([...state.values.values()][0].lastScreenAt, now);
    now += 12 * 60 * 60 * 1000 - 1;
    assert.equal((await connect(room, state, 'screen', OTHER_KEY)).closed.code, 4003);
    now++;
    room = new Room(state, {});
    const next = await connect(room, state, 'screen', OTHER_KEY);
    assert.deepEqual(last(next).waiting, []);
    assert.equal(last(guest).ticket, null);
    assert.equal([...state.values.values()][0].hostKey, OTHER_KEY);
    assert.equal((await connect(room, state, 'screen', HOST_KEY)).closed.code, 4003);
    await send(room, guest, { type: 'q-join', name: 'Bea' });
    assert.equal(last(guest).ticket.n, 1);
  } finally {
    Date.now = originalNow;
  }
});

test('a failed ownership write cannot replace or authorize a screen', async () => {
  const state = new FakeState(), room = new Room(state, {});
  const first = await connect(room, state, 'screen');
  state.storage.put = async () => { throw new Error('disk error'); };
  const response = await room.fetch(request(`/ws/ABCD?role=screen&key=${HOST_KEY}`));
  assert.equal(response.status, 503);
  assert.equal(first.readyState, 1);
});

test('closing and errored screens preserve the ownership timeout', async () => {
  const originalNow = Date.now;
  let now = 100000000;
  Date.now = () => now;
  try {
    const state = new FakeState(), room = new Room(state, {});
    const first = await connect(room, state, 'screen');
    now += 13 * 60 * 60 * 1000;
    first.readyState = 2;
    assert.equal((await connect(room, state, 'screen', OTHER_KEY)).closed.code, 4003);
    const replacement = await connect(room, state, 'screen');
    now += 1000;
    await room.webSocketClose(first, 1000, '');
    assert.equal([...state.values.values()][0].lastScreenAt, now - 1000);
    await room.webSocketError(replacement);
    assert.equal([...state.values.values()][0].lastScreenAt, now);
    now += 1000;
    await room.webSocketClose(replacement, 1000, '');
    assert.equal([...state.values.values()][0].lastScreenAt, now - 1000);
    assert.equal((await connect(room, state, 'screen', OTHER_KEY)).closed.code, 4003);
  } finally {
    Date.now = originalNow;
  }
});

test('size, malformed messages and rolling rate limits are enforced across hibernation', async () => {
  const state = new FakeState();
  let room = new Room(state, {});
  const guest = await connect(room, state);
  const before = guest.messages.length;
  await send(room, guest, 'é'.repeat(1025));
  assert.equal(guest.messages.length, before);
  await send(room, guest, '{');
  assert.equal(last(guest).type, 'q-error');
  for (let i = 0; i < 18; i++) await send(room, guest, '{}');
  assert.equal(guest.readyState, 1);
  room = new Room(state, {});
  await send(room, guest, '{}');
  assert.equal(guest.closed.code, 1008);
});

test('rate window expires and valid round results reach the board', async () => {
  const originalNow = Date.now;
  let now = Date.parse('2026-03-01T12:00:00Z');
  Date.now = () => now;
  try {
    const state = new FakeState(), room = new Room(state, {});
    const screen = await connect(room, state, 'screen'), guest = await connect(room, state);
    await send(room, guest, { type: 'q-join', name: 'Ada' });
    for (let i = 0; i < 19; i++) await send(room, guest, '{}');
    now += 10000;
    await send(room, guest, '{}');
    assert.equal(guest.readyState, 1);
    await send(room, screen, { type: 'q-call', count: 1 });
    await send(room, screen, { type: 'q-start' });
    await send(room, screen, { type: 'q-done', results: [500] });
    assert.equal(last(guest).ticket.state, 'done');
    assert.equal(last(screen).board[0].score, 500);
  } finally {
    Date.now = originalNow;
  }
});

test('failed storage writes do not publish or apply changes and later messages still work', async () => {
  const state = new FakeState(), room = new Room(state, {});
  const screen = await connect(room, state, 'screen'), guest = await connect(room, state);
  const put = state.storage.put;
  state.storage.put = async () => { throw new Error('disk error'); };
  const before = screen.messages.length;
  await send(room, guest, { type: 'q-join', name: 'Ada' });
  assert.deepEqual(last(guest), { type: 'q-error', error: 'storage-error' });
  assert.equal(guest.deserializeAttachment().ticketId, null);
  assert.equal(screen.messages.length, before);
  state.storage.put = put;
  await send(room, guest, { type: 'q-join', name: 'Ada' });
  assert.equal(last(guest).ticket.n, 1);
  assert.equal(last(screen).waiting.length, 1);
});

test('binary frames and the exact message size boundary are handled safely', async () => {
  const state = new FakeState(), room = new Room(state, {});
  const guest = await connect(room, state);
  await room.webSocketMessage(guest, new Uint8Array(2049).buffer);
  assert.equal(guest.messages.length, 1);
  await room.webSocketMessage(guest, new Uint8Array(1).buffer);
  assert.equal(last(guest).error, 'invalid-message');
  const base = { type: 'q-join', name: 'Ada', padding: '' };
  base.padding = 'x'.repeat(2048 - Buffer.byteLength(JSON.stringify(base)));
  const command = JSON.stringify(base);
  assert.equal(Buffer.byteLength(command), 2048);
  await send(room, guest, command);
  assert.equal(last(guest).ticket.name, 'Ada');
});

test('browser socket reconnects without queuing and stops when replaced', () => {
  const keys = ['window', 'document', 'WebSocket', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'];
  const original = Object.fromEntries(keys.map((key) => [key, globalThis[key]]));
  const timeouts = new Map(), intervals = new Map(), sockets = [];
  let nextTimer = 0;
  class BrowserSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(value) { this.sent.push(value); }
    close() { this.readyState = 3; }
    open() { this.readyState = 1; this.onopen(); }
    closed(code = 1006) { this.readyState = 3; this.onclose({ code }); }
    message(data) { this.onmessage({ data }); }
  }
  try {
    globalThis.window = Object.assign(new EventTarget(), { location: { protocol: 'https:', host: 'example.test' } });
    globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    globalThis.WebSocket = BrowserSocket;
    globalThis.setTimeout = (fn, delay) => { const id = ++nextTimer; timeouts.set(id, { fn, delay }); return id; };
    globalThis.clearTimeout = (id) => timeouts.delete(id);
    globalThis.setInterval = (fn, delay) => { const id = ++nextTimer; intervals.set(id, { fn, delay }); return id; };
    globalThis.clearInterval = (id) => intervals.delete(id);
    const states = [], messages = [];
    const client = new RoomSocket('ABCD', 'screen', { onState: (state) => states.push(state), onMessage: (message) => messages.push(message) });
    assert.match(sockets[0].url, /^wss:\/\/example\.test\/ws\/ABCD\?role=screen&key=[0-9a-f]{32}$/);
    assert.equal(client.send({ type: 'q-call' }), false);
    sockets[0].open();
    assert.equal(client.open, true);
    assert.equal(client.send({ type: 'q-call' }), true);
    assert.deepEqual(sockets[0].sent, ['{"type":"q-call"}']);
    const heartbeat = [...intervals.values()][0];
    assert.equal(heartbeat.delay, 10000);
    heartbeat.fn();
    assert.equal(sockets[0].sent.at(-1), 'ping');
    sockets[0].message('pong');
    sockets[0].message('{"type":"q-state"}');
    assert.deepEqual(messages, [{ type: 'q-state' }]);
    sockets[0].closed();
    assert.equal(client.state, 'closed');
    assert.equal(intervals.size, 0);
    assert.equal([...timeouts.values()][0].delay, 500);
    window.dispatchEvent(new Event('online'));
    assert.equal(sockets.length, 2);
    assert.equal(sockets[1].url, sockets[0].url);
    sockets[1].closed();
    assert.equal([...timeouts.values()][0].delay, 1000);
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(sockets.length, 3);
    sockets[2].open();
    sockets[2].closed(4000);
    assert.equal(client.state, 'replaced');
    assert.equal(client.send({ type: 'q-call' }), false);
    assert.equal(timeouts.size, 0);
    assert.equal(intervals.size, 0);
    window.dispatchEvent(new Event('online'));
    assert.equal(sockets.length, 3);
    assert.deepEqual(states, ['open', 'closed', 'connecting', 'closed', 'connecting', 'open', 'replaced']);
  } finally {
    for (const key of keys) {
      if (original[key] === undefined) delete globalThis[key];
      else globalThis[key] = original[key];
    }
  }
});

test('browser host keys persist, stay off guest URLs, and denial is final', () => {
  const keys = ['window', 'document', 'WebSocket', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'];
  const original = Object.fromEntries(keys.map((key) => [key, globalThis[key]]));
  const values = new Map(), sockets = [], timers = new Map();
  let timer = 0;
  class BrowserSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 0; sockets.push(this); }
    close() { this.readyState = 3; }
    closed(code) { this.readyState = 3; this.onclose({ code }); }
  }
  try {
    const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
    globalThis.window = Object.assign(new EventTarget(), { location: { protocol: 'https:', host: 'example.test' }, localStorage: storage });
    globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    globalThis.WebSocket = BrowserSocket;
    globalThis.setTimeout = globalThis.setInterval = (fn) => { const id = ++timer; timers.set(id, fn); return id; };
    globalThis.clearTimeout = globalThis.clearInterval = (id) => timers.delete(id);
    const screen = new RoomSocket('K123', 'screen');
    const key = values.get('rukh-booth.host.K123');
    assert.match(key, /^[0-9a-f]{32}$/);
    assert.equal(new URL(sockets[0].url).searchParams.get('key'), key);
    sockets[0].closed(4003);
    assert.equal(screen.state, 'denied');
    assert.equal(timers.size, 0);
    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(sockets.length, 1);
    const again = new RoomSocket('K123', 'screen');
    assert.equal(new URL(sockets[1].url).searchParams.get('key'), key);
    const guest = new RoomSocket('K123', 'guest');
    assert.equal(new URL(sockets[2].url).searchParams.has('key'), false);
    assert.equal(sockets[2].url.includes(key), false);
    again.close();
    guest.close();

    values.set('rukh-booth.host.K789', `${HOST_KEY}\n`);
    const invalidStored = new RoomSocket('K789', 'screen');
    const newKey = values.get('rukh-booth.host.K789');
    assert.match(newKey, /^[0-9a-f]{32}$/);
    assert.equal(new URL(sockets[3].url).searchParams.get('key'), newKey);
    invalidStored.close();

    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('unavailable'); } });
    const memory = new RoomSocket('K456', 'screen');
    const memoryKey = new URL(sockets[4].url).searchParams.get('key');
    assert.match(memoryKey, /^[0-9a-f]{32}$/);
    memory.close();
    const memoryAgain = new RoomSocket('K456', 'screen');
    assert.equal(new URL(sockets[5].url).searchParams.get('key'), memoryKey);
    memoryAgain.close();
  } finally {
    for (const key of keys) {
      if (original[key] === undefined) delete globalThis[key];
      else globalThis[key] = original[key];
    }
  }
});

test('browser socket times out after 25 seconds without incoming data and checks on wake', () => {
  const keys = ['window', 'document', 'WebSocket', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'];
  const original = Object.fromEntries(keys.map((key) => [key, globalThis[key]]));
  const originalNow = Date.now, timers = new Map(), sockets = [];
  let now = 0, nextTimer = 0;
  const schedule = (fn, delay, repeat) => {
    const id = ++nextTimer;
    timers.set(id, { fn, at: now + delay, repeat });
    return id;
  };
  const tick = (duration) => {
    const end = now + duration;
    while (true) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      const [id, timer] = next;
      now = timer.at;
      if (timer.repeat) timer.at += timer.repeat;
      else timers.delete(id);
      timer.fn();
    }
    now = end;
  };
  class BrowserSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(value) { this.sent.push(value); }
    close() { this.readyState = 3; }
    open() { this.readyState = 1; this.onopen(); }
    message(data) { this.onmessage({ data }); }
  }
  try {
    Date.now = () => now;
    globalThis.window = Object.assign(new EventTarget(), { location: { protocol: 'https:', host: 'example.test' } });
    globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    globalThis.WebSocket = BrowserSocket;
    globalThis.setTimeout = (fn, delay) => schedule(fn, delay, 0);
    globalThis.setInterval = (fn, delay) => schedule(fn, delay, delay);
    globalThis.clearTimeout = globalThis.clearInterval = (id) => timers.delete(id);
    const client = new RoomSocket('TIME', 'guest');
    sockets[0].open();
    tick(24000);
    assert.deepEqual(sockets[0].sent, ['ping', 'ping']);
    sockets[0].message('pong');
    tick(24999);
    assert.equal(client.open, true);
    tick(1);
    assert.equal(client.state, 'closed');
    assert.equal(sockets[0].readyState, 3);
    tick(500);
    assert.equal(sockets.length, 2);
    sockets[1].open();
    const lateClose = sockets[1].onclose;
    tick(1000);
    window.dispatchEvent(new Event('online'));
    assert.equal(sockets.length, 2);
    now += 25000; // Simulate timers paused in a background tab.
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(sockets.length, 2);
    document.visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(sockets[1].readyState, 3);
    assert.equal(sockets.length, 3);
    lateClose({ code: 4003 });
    sockets[2].open();
    assert.equal(client.state, 'open');
    now += 24999;
    sockets[2].message('not JSON');
    now++;
    window.dispatchEvent(new Event('online'));
    assert.equal(sockets.length, 3);
    now += 24999;
    window.dispatchEvent(new Event('online'));
    assert.equal(sockets[2].readyState, 3);
    assert.equal(sockets.length, 4);
    client.close();
    assert.equal(timers.size, 0);
  } finally {
    Date.now = originalNow;
    for (const key of keys) {
      if (original[key] === undefined) delete globalThis[key];
      else globalThis[key] = original[key];
    }
  }
});