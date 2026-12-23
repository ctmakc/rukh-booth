# RUKH Booth: a walk-up dance game for an event booth

A visitor scans a QR, types a nickname and gets a place in line. When the group is called, up to four people stand in front of the
TV, copy the coach for 45 seconds and see their score. The next group is called by itself. The booth needs one laptop with a
webcam and a TV. No app, no account, no staff explanation.

## Files and owners
- A: `worker/index.js`, `public/js/socket.js`, `public/join.html`, `public/js/join.js`, `public/css/join.css`, `wrangler.toml`,
  `package.json`, `public/_headers`, `tests/queue.test.mjs`, `tests/room.test.mjs`
- B: `public/js/coach.js`, `public/js/music.js`, `public/js/score.js`, `tests/coach.test.mjs`, `tests/score.test.mjs`
- C: `public/index.html`, `public/booth.html`, `public/js/booth.js`, `public/js/pose.js`, `public/js/draw.js`,
  `public/css/base.css`, `public/css/booth.css`, `public/css/home.css`, `tests/pose.test.mjs`
- Given, do not rewrite: `worker/queue.js`, `public/vendor/*`, `public/models/*`, `public/fonts/*`, `public/css/fonts.css`

## A. Server and phone
- Cloudflare Worker with static assets (`public/`) and one Durable Object class `Room` (SQLite migration, binding `ROOMS`).
  `run_worker_first = ["/ws/*"]`. Route `/ws/CODE?role=screen|guest`, CODE is `[A-Z0-9]{4,6}`, upgrade required, bad input gets 400/426.
  A screen also requires exactly one `key` query value of 32 lowercase hex characters; invalid or missing keys get 400.
- `Room` is only the queue: it wraps `transition` and `project` from `worker/queue.js`, keeps `{state,timeZone,groupSize,hostKey,lastScreenAt}` in
  storage under one key, handles messages one after another, uses WebSocket hibernation and an auto-response for `ping`/`pong`.
  The first screen's key owns the room. A screen with that key replaces the old socket with close code 4000; another key is accepted and
  immediately closed with 4003. After 12 hours with no screen connected, a different key takes the room and clears the queue. Update
  `lastScreenAt` on screen connect and close; never send the key to guests or include it in errors or logs. Up to 200 guests. Ticket id is stored in the socket
  attachment. Messages over 2 KB are dropped, more than 20 messages in 10 s from one socket closes it with 1008.
- Extra screen message `q-sync {timeZone, groupSize}`. After any change every socket gets `{type:'q-state', ...project(...)}`.
  Errors go only to the sender: `{type:'q-error', error}`.
- `public/js/socket.js` exports `class RoomSocket { constructor(code, role, {onMessage, onState}); send(obj) -> boolean; close();
  get open(); state }`, states `connecting|open|closed|replaced|denied`. Screen clients generate a key with `crypto.getRandomValues`,
  keep it under `rukh-booth.host.CODE` in localStorage (or memory when unavailable), and send it only on screen connections; 4003 is final
  `denied`. Reconnect with backoff up to 5 s, heartbeat every 10 s, and drop and reconnect after 25 s without incoming data, checking
  immediately on `online` and when the tab becomes visible. `send` never queues.
- `/join?room=CODE`: port the given `public/join.html` and `public/js/join.js` from the old `Signal` class to `RoomSocket`, link only
  `/css/fonts.css`, `/css/base.css`, `/css/join.css`. Same behaviour: ticket number, place in line, rounds to wait, big "YOU ARE UP", missed turn, leave,
  resume from localStorage after reload. Works at 360 px wide, touch targets at least 48 px, vibrates when called.
- `_headers`: CSP `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
  media-src 'self' blob:; connect-src 'self' wss:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'`, `Permissions-Policy: camera=(self), microphone=()`,
  nosniff, `Referrer-Policy: no-referrer`.

## B. Coach, music, score (pure modules, no DOM)
- Body model: 13 points `[x, y]` in a body frame, y down, hip centre at 0,0, torso length 1. Order and names in
  `POINTS = ['head','lSho','rSho','lElb','rElb','lWri','rWri','lHip','rHip','lKne','rKne','lAnk','rAnk']`.
  Left and right are the dancer's own. The coach is drawn as in a mirror: a dancer copies the side they see.
- `coach.js` exports `POINTS`, `ROUTINES` (3 items: `{id, title, bpm, level, moves}`; `tape-check` 100 BPM easy, `side-out` 112 BPM medium,
  `last-round` 124 BPM hard) and `poseAt(routine, beat) -> points`. Moves are our own choreography: at least 8 different eight-count moves
  (step touch, arm wave, box step, punch out, shoulder roll, low bounce, cross and open, star freeze and so on), written as joint angles per
  count and interpolated with an ease that hits the shape on the count. Limb lengths never change. Hips bounce on every beat. No foot sliding
  below the floor. `moveAt(routine, beat) -> {name, count}` gives the name of the current move and the count 1..8.
- `music.js` exports `class Track { constructor(audioContext, routine); start(when, beats); stop(); beatAt(time) -> beat }`. All sound is synthesised
  with Web Audio: kick, clap, hat, bass, a chord stab and a short lead phrase, different for each routine; 8 count-in ticks before beat 0
  (`beatAt` is negative there). Lookahead scheduler of 100 ms, limiter on the master.
- `score.js` exports `class Dancer { constructor(routine); push(beat, points, conf); hitAt(count) ; total(); summary() }`.
  `push` gets the player's 13 points in the same body frame and per-point confidence 0..1. For every whole beat the class takes the best match in the window
  -0.3..+0.45 beat, compares the directions of 8 limbs (upper arms 1.3, forearms 1.3, thighs 0.8, shins 0.6) and torso lean 0.5; 15 degrees or less is full,
  60 or more is zero. Limbs that moved in the coach since the previous count must move in the player too: a player who stands still gets
  under 25 % of the maximum. Unseen limbs are left out, less than half of the weight seen gives no hit. Hit = `{beat, value 0..1, label: 'SHARP'|'SOLID'|'LOOSE'|'LOST', timing: 'EARLY'|'ON'|'LATE'}`.
  `total()` is 0..10000 for the whole round (`setLength(beats)`), with a small streak bonus inside that maximum. `summary()` returns
  `{total, sharp, solid, best: move name, streak}`.
- Tests: a perfect copy scores at least 9500, a copy with 6 degrees of noise and 0.1 beat delay at least 7500, a wrong routine under 5000,
  standing still under 2500, nobody in view 0, limb lengths constant, `poseAt` continuous (no jump over 0.25 between 1/32 beats).

## C. TV
- `/booth?room=CODE&len=45&brand=TEXT&accent=RRGGBB&demo=N&routine=ID`. Without `room` the page makes a random 4-letter code and keeps it in
  sessionStorage and in the address. 1920x1080 is the main size, 1280x720 and 1440x900 must fit without scroll; readable from 3 m.
- Screens: LOBBY (coach dancing in the attract loop, big QR "Scan to play" to `/join?room=CODE`, next 5 in line, today's top 10, host hint line),
  CALLED (names big, each name with its colour and place from left to right, "Stand here" silhouettes over the camera picture, the round starts by itself when
  that many bodies are seen for 2 s, or with Enter), COUNT-IN (5 6 7 8), PLAY (coach large on the left, mirrored camera on the right with the coloured
  skeletons, eight-count ruler under the coach, name of the current move and of the next one, a lane for each player with name, score, last label), RESULTS (places, scores, best move, 12 s, then the
  next group is called by itself; Escape cancels).
- Host keys: Enter call/start, 1-4 group size, S skip after 45 s, R change routine, F full screen, C choose the next camera, M mute, Escape cancel. On-screen buttons for the same actions, because a booth may have only a mouse.
- `pose.js`: camera with `getUserMedia` (prefer 1280x720) and MediaPipe `PoseLandmarker` from `/vendor/mediapipe/vision_bundle.mjs`, model `/models/pose_landmarker_lite.task`,
  GPU delegate with CPU fallback, `numPoses` 4. Exports `toBody(landmarks) -> {points, conf, x}` (33 landmarks to the 13 points in the body frame, using the picture's aspect ratio),
  `class Slots` that keeps a player in the same slot by position, first assigned from left to right as seen on the mirrored picture. The camera is asked for only when the host starts, never on page load.
- Demo: `demo=N` (1-4) needs no camera. The page opens N guest sockets with nicknames (`Nova`, `Pixel`, `Juno`, `Mika`), so the line is real, and the players' bodies are the coach pose with a per-player delay
  and noise, drawn on a plain floor instead of the camera picture. The scores differ between players. After results the same nicknames join again, so the demo can run unattended.
- Results go with `q-start` and `q-done {results}` in the order of `round`.
- `/`: a short page for a judge or an event host: what it is, two buttons "Open the booth" (`/booth`) and "Watch a demo round" (`/booth?demo=3`), setup in four steps, privacy line, link to the source `https://github.com/ctmakc/rukh-booth`. At 390 px and 1440 px without horizontal scroll.
- Look ("spike tape on a rehearsal floor"): floor #141519, plate #1d1f25, line #2b2e36, chalk #ece8df, dim #a4a5ae; player tapes #ff4f8b, #3dd6f5, #c5f04a, #ff9a3c, flat and never glowing;
  Dela Gothic One for scores and headings, Schibsted Grotesk for text, Martian Mono for codes and counts; square corners; tape strips with a small tilt and a torn end. The coach is drawn on canvas from
  wide flat strips of tape with a round head, a shadow on the floor and an accent colour on the arms. No gradients on text, no emoji, no cards inside cards. `prefers-reduced-motion` stops decoration only.
- States that must have words: no camera, camera refused, model loading, line offline, empty line, one body fewer than names.
