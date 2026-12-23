import { createQueue, project, transition } from './queue.js';

const STORAGE_KEY = 'room';
const MAX_MESSAGE_BYTES = 2048;
const SCREEN_EXPIRY_MS = 12 * 60 * 60 * 1000;
const encoder = new TextEncoder();

function route(request) {
  const url = new URL(request.url);
  const match = /^\/ws\/([A-Z0-9]{4,6})$/.exec(url.pathname);
  const roles = url.searchParams.getAll('role');
  if (!match || roles.length !== 1 || !['screen', 'guest'].includes(roles[0])) {
    return { error: new Response('Bad request', { status: 400 }) };
  }
  const keys = url.searchParams.getAll('key');
  if (roles[0] === 'screen' && (keys.length !== 1 || keys[0].length !== 32 || !/^[0-9a-f]{32}$/.test(keys[0]))) {
    return { error: new Response('Bad request', { status: 400 }) };
  }
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return { error: new Response('WebSocket upgrade required', { status: 426 }) };
  }
  return { code: match[1], role: roles[0], key: roles[0] === 'screen' ? keys[0] : null };
}

export default {
  fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path !== '/ws' && !path.startsWith('/ws/')) return env.ASSETS.fetch(request);
    const parsed = route(request);
    if (parsed.error) return parsed.error;
    return env.ROOMS.get(env.ROOMS.idFromName(parsed.code)).fetch(request);
  },
};

function validTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 100) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.tail = ctx.blockConcurrencyWhile(async () => {
      this.data = await ctx.storage.get(STORAGE_KEY) || { state: createQueue(), timeZone: 'UTC', groupSize: 1 };
    });
  }

  serial(fn) {
    const result = this.tail.then(fn);
    this.tail = result.catch(() => {});
    return result;
  }

  fetch(request) {
    const parsed = route(request);
    if (parsed.error) return Promise.resolve(parsed.error);
    return this.serial(async () => {
      const allSockets = this.ctx.getWebSockets();
      const sockets = allSockets.filter((socket) => socket.readyState === 1);
      if (parsed.role === 'guest' && sockets.filter((socket) => socket.deserializeAttachment()?.role === 'guest').length >= 200) {
        return new Response('Room full', { status: 503 });
      }
      let reset = false;
      if (parsed.role === 'screen') {
        const now = Date.now();
        const active = allSockets.some((socket) => socket.readyState < 3 && socket.deserializeAttachment()?.role === 'screen');
        const differentKey = this.data.hostKey && this.data.hostKey !== parsed.key;
        const expired = !active && Number.isFinite(this.data.lastScreenAt) && now - this.data.lastScreenAt >= SCREEN_EXPIRY_MS;
        if (differentKey && !expired) {
          const pair = new WebSocketPair();
          this.ctx.acceptWebSocket(pair[1]);
          pair[1].serializeAttachment({ role: 'denied' });
          try { pair[1].close(4003, 'Denied'); } catch {}
          return new Response(null, { status: 101, webSocket: pair[0] });
        }
        reset = Boolean(differentKey && expired);
        const next = {
          ...this.data, hostKey: parsed.key, lastScreenAt: now,
          ...(reset ? { state: createQueue() } : {}),
        };
        try {
          await this.ctx.storage.put(STORAGE_KEY, next);
          this.data = next;
        } catch {
          return new Response('Storage unavailable', { status: 503 });
        }
        for (const socket of allSockets) {
          const attachment = socket.deserializeAttachment();
          if (attachment?.role !== 'screen') continue;
          socket.serializeAttachment({ ...attachment, role: 'replaced' });
          try { socket.close(4000, 'Replaced'); } catch {}
        }
      }
      const pair = new WebSocketPair();
      const client = pair[0], socket = pair[1];
      this.ctx.acceptWebSocket(socket);
      socket.serializeAttachment({ role: parsed.role, ticketId: null, messages: [] });
      if (reset) this.broadcast(Date.now());
      else this.sendState(socket, Date.now());
      return new Response(null, { status: 101, webSocket: client });
    });
  }

  send(socket, value) {
    try { socket.send(JSON.stringify(value)); } catch {}
  }

  sendState(socket, now) {
    if (socket.readyState !== 1) return;
    const actor = socket.deserializeAttachment();
    if (actor?.role !== 'guest' && actor?.role !== 'screen') return;
    const { state, timeZone, groupSize } = this.data;
    this.send(socket, { type: 'q-state', ...project(state, actor, { now, timeZone, groupSize }) });
  }

  broadcast(now) {
    for (const socket of this.ctx.getWebSockets()) this.sendState(socket, now);
  }

  async save(socket, next) {
    try {
      await this.ctx.storage.put(STORAGE_KEY, next);
      this.data = next;
      return true;
    } catch {
      this.send(socket, { type: 'q-error', error: 'storage-error' });
      return false;
    }
  }

  webSocketMessage(socket, message) {
    return this.serial(async () => {
      const actor = socket.deserializeAttachment();
      if (!actor || (actor.role !== 'screen' && actor.role !== 'guest') || socket.readyState !== 1) return;
      const now = Date.now();
      actor.messages = (actor.messages || []).filter((time) => time > now - 10000);
      actor.messages.push(now);
      socket.serializeAttachment(actor);
      if (actor.messages.length > 20) {
        try { socket.close(1008, 'Rate limit'); } catch {}
        return;
      }
      const size = typeof message === 'string'
        ? (message.length > MAX_MESSAGE_BYTES ? Infinity : encoder.encode(message).byteLength)
        : message.byteLength;
      if (size > MAX_MESSAGE_BYTES) return;
      let command;
      try {
        if (typeof message !== 'string') throw new TypeError();
        command = JSON.parse(message);
        if (!command || typeof command !== 'object' || Array.isArray(command)) throw new TypeError();
      } catch {
        this.send(socket, { type: 'q-error', error: 'invalid-message' });
        return;
      }

      if (command.type === 'q-sync') {
        if (actor.role !== 'screen') return this.send(socket, { type: 'q-error', error: 'unauthorized' });
        if (!validTimeZone(command.timeZone)) return this.send(socket, { type: 'q-error', error: 'invalid-time-zone' });
        if (!Number.isInteger(command.groupSize) || command.groupSize < 1 || command.groupSize > 4) {
          return this.send(socket, { type: 'q-error', error: 'invalid-group-size' });
        }
        const next = { ...this.data, timeZone: command.timeZone, groupSize: command.groupSize };
        if (!await this.save(socket, next)) return;
        this.broadcast(now);
        return;
      }

      const result = transition(this.data.state, actor, command, {
        now, timeZone: this.data.timeZone, newId: () => crypto.randomUUID(),
      });
      if (!result.ok) return this.send(socket, { type: 'q-error', error: result.error });
      if (result.state !== this.data.state) {
        const next = { ...this.data, state: result.state };
        if (!await this.save(socket, next)) return;
      }
      if (result.ticketId) socket.serializeAttachment({ ...actor, ticketId: result.ticketId });
      this.broadcast(now);
    });
  }

  webSocketClose(socket, code, reason) {
    return this.serial(async () => {
      const attachment = socket.deserializeAttachment();
      if (attachment?.role === 'screen') {
        socket.serializeAttachment({ ...attachment, role: 'closed' });
        const next = { ...this.data, lastScreenAt: Date.now() };
        this.data = next;
        try { await this.ctx.storage.put(STORAGE_KEY, next); } catch {}
      }
      try {
        if (code === 1005 || code === 1006 || code === 1015) socket.close();
        else socket.close(code, reason);
      } catch {}
    });
  }

  webSocketError(socket) {
    return this.webSocketClose(socket, 1011, 'WebSocket error');
  }
}