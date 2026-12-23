import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueue, project, transition } from '../worker/queue.js';

const screen = { role: 'screen' };
const guest = { role: 'guest' };
const now = Date.parse('2026-03-01T12:00:00Z');
const options = (overrides = {}) => ({ now, timeZone: 'UTC', newId: () => 'ticket', ...overrides });

function send(state, actor, message, overrides) {
  return transition(state, actor, message, options(overrides));
}

function join(state, name, id) {
  const result = send(state, guest, { type: 'q-join', name }, { newId: () => id });
  assert.equal(result.ok, true);
  assert.equal(result.ticketId, id);
  return result.state;
}

test('joins normalize names, number tickets, and reject invalid or duplicate active joins', () => {
  const initial = createQueue();
  const state = join(initial, '  A\u0301da\u0000  ', 'a');
  assert.equal(initial.tickets.length, 0);
  assert.equal(state.tickets[0].name, 'Áda');
  assert.equal(state.tickets[0].n, 1);
  assert.equal(send(state, { ...guest, ticketId: 'a' }, { type: 'q-join', name: 'Jo' }).error, 'active-ticket');
  assert.equal(send(state, guest, { type: 'q-join', name: 'x' }).error, 'invalid-name');
  assert.equal(send(state, guest, { type: 'q-join', name: 'sh.it' }).error, 'invalid-name');
  assert.equal(send(state, guest, { type: 'q-join', name: 'Good' }, { newId: () => 'a' }).error, 'id-unavailable');
  assert.equal(join(state, 'abcdefghijklmnop', 'b').tickets[1].name, 'abcdefghijkl');
});

test('commands enforce roles and bind leave and resume to the socket', () => {
  let state = join(createQueue(), 'Ada', 'a');
  state = join(state, 'Bea', 'b');
  assert.equal(send(state, guest, { type: 'q-call' }).error, 'unauthorized');
  assert.equal(send(state, screen, { type: 'q-join', name: 'Cat' }).error, 'unauthorized');
  assert.equal(send(state, guest, { type: 'q-leave', id: 'a' }).error, 'unauthorized');
  assert.equal(send(state, { ...guest, ticketId: 'a' }, { type: 'q-leave', id: 'b' }).error, 'unauthorized');
  assert.equal(send(state, { ...guest, ticketId: 'a' }, { type: 'q-resume', id: 'b' }).error, 'active-ticket');
  assert.equal(send(state, guest, { type: 'q-resume', id: 'missing' }).error, 'not-found');
  assert.equal(send(state, guest, { type: 'q-resume', id: 'a' }).ticketId, 'a');
  const left = send(state, { ...guest, ticketId: 'a' }, { type: 'q-leave', id: 'a' });
  assert.equal(left.ok, true);
  assert.equal(left.state.tickets[0].state, 'left');
  assert.equal(state.tickets[0].state, 'waiting');
});

test('projections expose only the bound guest and compute rounds with an active group', () => {
  let state = createQueue();
  for (const id of ['a', 'b', 'c', 'd', 'e']) state = join(state, `Name ${id}`, id);
  const view = (ticketId, groupSize = 2) => project(state, { ...guest, ticketId }, options({ groupSize }));
  assert.deepEqual(view('missing'), { ticket: null, board: [] });
  assert.equal(view('a').ticket.position, 1);
  assert.equal(view('c').ticket.roundsToWait, 1);
  assert.equal(view('e').ticket.roundsToWait, 2);
  assert.equal('waiting' in view('a'), false);
  state = send(state, screen, { type: 'q-call', count: 2 }).state;
  assert.equal(view('a').ticket.state, 'called');
  assert.equal(view('a').ticket.roundsToWait, 0);
  assert.equal(view('c').ticket.position, 1);
  assert.equal(view('c').ticket.roundsToWait, 1);
  assert.deepEqual(project(state, screen, options()).round.map((t) => t.id), ['a', 'b']);
});

test('call, start and done preserve round order and roll the daily leaderboard', () => {
  let state = join(join(createQueue(), 'Ada', 'a'), 'Bea', 'b');
  assert.equal(send(state, screen, { type: 'q-call', count: 5 }).error, 'invalid-count');
  state = send(state, screen, { type: 'q-call', count: 2 }).state;
  assert.equal(send(state, screen, { type: 'q-call' }).error, 'round-active');
  assert.equal(send(state, screen, { type: 'q-done', results: [1, 2] }).error, 'no-playing');
  state = send(state, screen, { type: 'q-start' }).state;
  assert.equal(send(state, screen, { type: 'q-done', results: [10] }).error, 'invalid-results');
  assert.equal(send(state, screen, { type: 'q-done', results: [10, -1] }).error, 'invalid-results');
  state = send(state, screen, { type: 'q-done', results: [100, 200] }).state;
  assert.equal(state.phase, null);
  assert.deepEqual(state.tickets.map((t) => t.state), ['done', 'done']);
  assert.deepEqual(project(state, screen, options()).board.map((entry) => entry.name), ['Bea', 'Ada']);
  assert.deepEqual(project(state, screen, options({ now: now + 86400000 })).board, []);
  assert.deepEqual(project(state, screen, options({ timeZone: 'Europe/London' })).board, []);
});

test('skip observes the 45 second deadline and leave removes a called ticket', () => {
  let state = join(join(createQueue(), 'Ada', 'a'), 'Bea', 'b');
  state = send(state, screen, { type: 'q-call', count: 2 }).state;
  assert.equal(send(state, screen, { type: 'q-skip', id: 'a' }, { now: now + 44999 }).error, 'too-soon');
  state = send(state, screen, { type: 'q-skip', id: 'a' }, { now: now + 45000 }).state;
  assert.equal(state.tickets[0].state, 'skipped');
  state = send(state, { ...guest, ticketId: 'b' }, { type: 'q-leave', id: 'b' }).state;
  assert.deepEqual(state.round, []);
  assert.equal(state.phase, null);
});

test('waiting queue is capped at 60 and clearing releases active tickets', () => {
  let state = createQueue();
  for (let i = 0; i < 60; i++) state = join(state, `Dancer ${i}`, `id-${i}`);
  assert.equal(send(state, guest, { type: 'q-join', name: 'Next' }).error, 'queue-full');
  state = send(state, screen, { type: 'q-clear' }).state;
  assert.ok(state.tickets.every((ticket) => ticket.state === 'left'));
  assert.equal(join(state, 'Next', 'next').tickets.at(-1).n, 61);
});