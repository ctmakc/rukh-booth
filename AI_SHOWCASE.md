# How RUKH Booth was built with Junie

The game was written with the JetBrains Junie CLI. This file says what we asked for, what came back, and what went wrong on the way. The guidelines Junie worked under are in [.junie/guidelines.md](.junie/guidelines.md), and the contract it built against is [docs/SPEC.md](docs/SPEC.md). The spec, the review notes and the drafts of these documents were prepared with Claude Code, which also made a few small fixes at the end: the size of the demo figures and the header of the home page.

## The idea came from a line of people

We already had a dance product that one person plays at home. At a booth the dancing is the easy part. The hard part is the line: who is next, who walked away, who explains the rules for the hundredth time. So the first thing Junie wrote was the queue, as a pure function with no network and no screen. It is still in `worker/queue.js`, and its tests cover missed turns, reconnects and the daily table.

## Three sessions at once, one contract

For this repository we wanted a game that anyone can clone and run, so the camera, coach, music, scoring and TV screens were written from zero. We wrote the contract first: thirteen body points, their order, the message shapes, the screen states. Then three Junie sessions worked at the same time, each in its own copy of the repository, each owning its own files:

1. **Server and phone:** rooms on a Durable Object, the phone page, reconnects.
2. **Coach, music, scoring:** choreography as joint angles, synthesised sound, the score.
3. **TV:** camera, body tracking, drawing, the booth screens.

The three parts were merged without a conflict and played a complete demo round on the first start. The file ownership list at the top of the spec did most of that work.

## The bug the tests did not see

All 52 tests passed and the demo round looked right. Reading the code next to the contract showed a problem that neither could catch: the coach is drawn as a mirror image, but the camera points went into scoring unmirrored. Your left arm was compared with the coach's right arm. The demo players never go through the camera, so they scored well.

We told Junie what was wrong and asked for a test that starts from the webcam's side: 33 landmarks of a person facing the camera, 32 beats, through the same functions as the live game. An exact copy of the dance scored **3,270** of 10,000 before the fix and **9,977** after it. That test is `tests/mirror.test.mjs`.

## What we would tell another team

- **Give Junie a contract, then split by files.** Our three sessions never shared a file, so putting their work together was a copy.
- **Ask for tests with a number in them.** "A perfect copy scores at least 9,500, standing still under 2,500" left no room for a scoring function that only looks plausible.
- **Test from the outside edge.** Our demo mode skipped the camera, so it skipped the camera's bug too.
- **Look at the screen yourself.** Tests did not tell us that the coach floated above the floor or that the score was too small to read from three metres. A screenshot did, and Junie fixed both from a numbered list.
