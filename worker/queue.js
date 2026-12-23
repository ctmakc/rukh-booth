// The Room adapter owns persistence, socket bindings, the trusted clock and the TV's time zone.
// Never send state or a transition result to clients: use project() for each authenticated socket.
const ACTIVE = new Set(['waiting', 'called', 'playing']);
const SCREEN_COMMANDS = new Set(['q-call', 'q-start', 'q-done', 'q-skip', 'q-clear']);
const GUEST_COMMANDS = new Set(['q-join', 'q-resume', 'q-leave']);
const KEEP_FINISHED = 100;
const BLOCKED = ['fuck', 'shit', 'cunt', 'nigger', 'faggot'];

export function createQueue() {
  return { tickets: [], nextNumber: 1, phase: null, round: [], board: null };
}

function nameFor(input) {
  if (typeof input !== 'string') return null;
  const clean = input.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  const name = Array.from(clean).slice(0, 12).join('').trim();
  const folded = name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (Array.from(name).length < 2 || BLOCKED.some((word) => folded.includes(word))) return null;
  return name;
}

function ticketFor(state, id) {
  return typeof id === 'string' && id ? state.tickets.find((ticket) => ticket.id === id) : undefined;
}

function dayAt(now, timeZone) {
  if (!Number.isFinite(now) || typeof timeZone !== 'string' || !timeZone) throw new TypeError('now and timeZone are required');
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type) => parts.find((p) => p.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function copyState(state) {
  return {
    ...state,
    tickets: state.tickets.map((ticket) => ({ ...ticket })),
    round: state.round.slice(),
    board: state.board && { ...state.board, entries: state.board.entries.map((entry) => ({ ...entry })) },
  };
}

function publicTicket(ticket) {
  return { id: ticket.id, n: ticket.n, name: ticket.name, state: ticket.state, at: ticket.at, calledAt: ticket.calledAt ?? null };
}

// actor.ticketId is the server-side socket binding, never a field copied from a message.
// newId() must return a cryptographically random, unguessable string from the adapter.
export function transition(state, actor, message, { now, timeZone, newId }) {
  const type = message?.type, role = actor?.role;
  const fail = (error) => ({ ok: false, error, state });
  if (SCREEN_COMMANDS.has(type)) {
    if (role !== 'screen') return fail('unauthorized');
  } else if (GUEST_COMMANDS.has(type)) {
    if (role !== 'guest') return fail('unauthorized');
  } else return fail('unknown-command');
  if (!Number.isFinite(now)) throw new TypeError('now is required');

  const bound = ticketFor(state, actor.ticketId);
  if (type === 'q-join') {
    if (bound && ACTIVE.has(bound.state)) return fail('active-ticket');
    const name = nameFor(message.name);
    if (!name) return fail('invalid-name');
    if (state.tickets.filter((t) => t.state === 'waiting').length >= 60) return fail('queue-full');
    if (typeof newId !== 'function') throw new TypeError('newId is required');
    let id;
    for (let i = 0; i < 8; i++) {
      const candidate = newId();
      if (typeof candidate === 'string' && candidate.length > 0 && candidate.length <= 256 && !ticketFor(state, candidate)) {
        id = candidate;
        break;
      }
    }
    if (!id) return fail('id-unavailable');
    const next = copyState(state);
    // The whole queue is one storage value: keep only the latest finished tickets so a busy day cannot outgrow it.
    let extra = next.tickets.filter((t) => !ACTIVE.has(t.state)).length - KEEP_FINISHED;
    if (extra > 0) next.tickets = next.tickets.filter((t) => ACTIVE.has(t.state) || extra-- <= 0);
    next.tickets.push({ id, n: next.nextNumber++, name, state: 'waiting', at: now });
    return { ok: true, state: next, ticketId: id };
  }

  if (type === 'q-resume') {
    if (bound && ACTIVE.has(bound.state) && bound.id !== message.id) return fail('active-ticket');
    const ticket = ticketFor(state, message.id);
    if (!ticket) return fail('not-found');
    return { ok: true, state, ticketId: ticket.id };
  }

  if (type === 'q-leave') {
    if (!bound || bound.id !== message.id) return fail('unauthorized');
    if (!ACTIVE.has(bound.state)) return fail('not-active');
    const next = copyState(state), ticket = ticketFor(next, bound.id);
    ticket.state = 'left';
    if (next.phase === 'called') {
      next.round = next.round.filter((id) => id !== ticket.id);
      if (!next.round.length) next.phase = null;
    }
    return { ok: true, state: next };
  }

  if (type === 'q-call') {
    const count = message.count === undefined ? 1 : message.count;
    if (!Number.isInteger(count) || count < 1 || count > 4) return fail('invalid-count');
    if (state.phase) return fail('round-active');
    const next = copyState(state);
    const group = next.tickets.filter((t) => t.state === 'waiting').slice(0, count);
    if (!group.length) return fail('queue-empty');
    for (const ticket of group) { ticket.state = 'called'; ticket.calledAt = now; }
    next.round = group.map((ticket) => ticket.id);
    next.phase = 'called';
    return { ok: true, state: next };
  }

  if (type === 'q-skip') {
    const ticket = ticketFor(state, message.id);
    if (!ticket || ticket.state !== 'called' || state.phase !== 'called') return fail('not-called');
    if (now - ticket.calledAt < 45000) return fail('too-soon');
    const next = copyState(state);
    ticketFor(next, ticket.id).state = 'skipped';
    next.round = next.round.filter((id) => id !== ticket.id);
    if (!next.round.length) next.phase = null;
    return { ok: true, state: next };
  }

  if (type === 'q-start') {
    if (state.phase !== 'called' || !state.round.length) return fail('no-called');
    const next = copyState(state);
    for (const id of next.round) ticketFor(next, id).state = 'playing';
    next.phase = 'playing';
    return { ok: true, state: next };
  }

  if (type === 'q-done') {
    if (state.phase !== 'playing') return fail('no-playing');
    if (!Array.isArray(message.results) || message.results.length !== state.round.length) return fail('invalid-results');
    for (let i = 0; i < message.results.length; i++) {
      const score = message.results[i];
      if (score !== null && (typeof score !== 'number' || !Number.isFinite(score) || score < 0)) return fail('invalid-results');
    }
    const day = dayAt(now, timeZone), next = copyState(state);
    if (!next.board || next.board.day !== day || next.board.timeZone !== timeZone) next.board = { day, timeZone, entries: [] };
    next.round.forEach((id, i) => {
      const ticket = ticketFor(next, id), score = message.results[i];
      if (ticket.state !== 'playing') return;
      ticket.state = 'done';
      if (score !== null) next.board.entries.push({ n: ticket.n, name: ticket.name, score });
    });
    next.board.entries.sort((a, b) => b.score - a.score || a.n - b.n);
    next.board.entries = next.board.entries.slice(0, 10);
    next.round = [];
    next.phase = null;
    return { ok: true, state: next };
  }

  const next = copyState(state);
  for (const ticket of next.tickets) if (ACTIVE.has(ticket.state)) ticket.state = 'left';
  next.round = [];
  next.phase = null;
  return { ok: true, state: next };
}

// The adapter must supply the same trusted time zone for all sockets in a room.
export function project(state, actor, { now, timeZone, groupSize = 1 }) {
  if (actor?.role !== 'screen' && actor?.role !== 'guest') return null;
  if (!Number.isInteger(groupSize) || groupSize < 1 || groupSize > 4) throw new TypeError('groupSize must be 1–4');
  const day = dayAt(now, timeZone);
  const board = state.board?.day === day && state.board.timeZone === timeZone
    ? state.board.entries.map((entry) => ({ ...entry })) : [];
  const waiting = state.tickets.filter((ticket) => ticket.state === 'waiting');
  if (actor.role === 'screen') {
    return { waiting: waiting.map(publicTicket), round: state.round.map((id) => publicTicket(ticketFor(state, id))), phase: state.phase, board };
  }
  const ticket = ticketFor(state, actor.ticketId);
  if (!ticket) return { ticket: null, board };
  const position = ticket.state === 'waiting' ? waiting.findIndex((t) => t.id === ticket.id) + 1 : null;
  const roundsToWait = position !== null ? Math.floor((position - 1) / groupSize) + (state.phase ? 1 : 0)
    : ticket.state === 'called' || ticket.state === 'playing' ? 0 : null;
  return { ticket: { ...publicTicket(ticket), position, roundsToWait }, board };
}