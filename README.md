# RUKH Booth

A walk-up dance game for an event booth. A visitor scans a QR code, types a nickname and gets a place in line. When the group is called, up to four people stand in front of the TV, copy the coach for 45 seconds and see their score. Then the next group is called.

**Play it:** https://rukh-booth.mmix.biz
**No camera at hand?** Watch a full round with demo players: https://rukh-booth.mmix.biz/booth?demo=3

Made for the Cloud9 × JetBrains hackathon, category 3 (Event Mini Game). Written with JetBrains Junie; the working notes are in [AI_SHOWCASE.md](AI_SHOWCASE.md).

## What it does

- **The line runs itself.** Guests join from their phone, with no app and no account. The phone shows the ticket number, the place in line and how many rounds are left, then says "YOU ARE UP". The TV calls the next group after every round.
- **One to four players at once.** The camera finds each body and keeps it in its own colour and lane.
- **Scoring on every beat.** The game compares the direction of arms, legs and lean with the coach on each count. Standing still scores low, and so does dancing a different routine.
- **Today's top 10** stays on the TV between rounds.
- **Three routines** at 100, 112 and 124 BPM. The choreography, the coach and the music are all made by the code in this repository: no videos, no samples.
- **The camera picture stays in the browser.** Pose tracking runs on the laptop. The server only knows nicknames, places and scores.

## Set up a booth

You need a laptop with a webcam and a current Chrome, a TV, and about 3 metres of free floor.

1. Open https://rukh-booth.mmix.biz/booth on the laptop, put it on the TV and press `F` for full screen.
2. Let guests scan the QR code.
3. Press `Enter` and allow the camera. The first group is called.
4. The round starts when everyone is in view, or when you press `Enter` again.

| Key | Action |
|---|---|
| `Enter` | call the group, start the round |
| `1` to `4` | group size |
| `S` | skip a player who did not come |
| `R` | next routine |
| `C` | next camera |
| `M` | sound on or off |
| `F` | full screen |
| `Esc` | cancel |

Every action also has a button on the screen.

Address options for `/booth`: `room=CODE`, `len=45` (round length in seconds), `brand=TEXT`, `accent=RRGGBB`, `routine=tape-check|side-out|last-round`, `demo=1..4`.

## Run it yourself

Node 22 or newer. There is no build step and nothing to install.

```sh
git clone https://github.com/ctmakc/rukh-booth.git
cd rukh-booth
npm run dev      # http://localhost:8787
npm test
```

A browser gives the camera only to `localhost` or an https address. Phones cannot open the laptop's `localhost`, so for a real line put the booth on your own Cloudflare account: remove the `routes` line in `wrangler.toml`, then `npm run deploy`.

## What is in this repository

Everything the booth needs: the TV screen, the phone page, the server for the line, the coach, the music, the scoring and the tests. RUKH is also the name of a larger dance game. Its code is closed, is not here and is not needed to run the booth.

## How it is built

| Part | Files |
|---|---|
| Line and rooms: a Cloudflare Worker and one Durable Object per room | `worker/` |
| Phone page | `public/join.html`, `public/js/join.js` |
| TV screens | `public/booth.html`, `public/js/booth.js`, `public/js/draw.js` |
| Camera and body tracking (MediaPipe Pose Landmarker) | `public/js/pose.js` |
| Coach, music, scoring | `public/js/coach.js`, `music.js`, `score.js` |
| Contract between the parts | `docs/SPEC.md` |

## Limits

- The game sees a flat picture: a step towards the camera barely counts.
- The camera round was tested with drawn dancers fed in as a webcam. It has not been tested with a live crowd yet.
- People who stand behind each other hide each other. Four players need about 4 metres of width.
- Dim light makes tracking worse. A lamp facing the players helps.

## License

MIT for the code in this repository, see [LICENSE](LICENSE). Fonts, the pose model, MediaPipe and the QR library keep their own licenses: [THIRD_PARTY.md](THIRD_PARTY.md).
