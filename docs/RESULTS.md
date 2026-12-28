# Results

Only the owner marks a gate as passed. Steps are in [PHASE-0-STEPS.md](PHASE-0-STEPS.md).

## Devices

| | Surface | Phone |
|---|---|---|
| Model | | OPPO Find X9 Pro |
| Pen | | None |
| Browser and version | | |
| Copied readings kept? | | |

## Phase 0A: Surface, with the pen

| Check | Pass | Borderline | Fail | Result | Verdict |
|---|---|---|---|---|---|
| Pen delay, middle of 20 | 40 ms or less | 41–55 | Over 55 | | |
| Slower than OneNote by | 15 ms or less | 16–25 | Over 25 | | |
| Strokes lost in 200 | 0 | 1 | 2 or more | | |
| Palm marks in 5 minutes | 0 | 1–2 | 3 or more | | |
| Pressure changes the line | Yes | – | No | | |
| Tilt reported | Yes | No | – | | |
| Flipping the pen erases | Yes | No; use the toolbar | – | | |
| Flight mode, close, reopen | All ink there | – | Any loss | | |
| **Would I use this every day?** | Yes | | No | | |

### Pen delay by way of drawing

Delay = frames between the pen passing a point and the ink reaching it, × 4.17 ms (at 240 frames a second).

| Way of drawing | Middle delay | Notes: gaps, flicker, overshoot |
|---|---|---|
| Plain canvas | | |
| Desynchronized | | |
| Desynchronized + prediction | | |
| Ink API | | |
| OneNote | | |

## Phase 0A: phone, with a finger

| Check | Pass | Result | Verdict |
|---|---|---|---|
| Strokes lost in 100 | 0 | | |
| Two-finger scroll leaves no marks | None | | |
| Two-finger tap undoes, no marks | None | | |
| Line keeps up well enough | Yes | | |
| Flight mode, close, reopen | All ink there | | |

## Phase 0B: Google

| Check | Surface | Phone |
|---|---|---|
| Personal mode accepted a web client | | – |
| Signed in on (date and time) | | |
| New access token | | |
| Create and read a Drive file | | |
| Sees both devices' files | | |
| Today's events listed | | |
| **Day 8: run again without signing in** (date) | | |

## Gate

| | Decision | Date |
|---|---|---|
| Phase 0, may start Phase 1 | Owner: "testing of the pen seemed to be great. I'd consider that a pass for now." Made with only the phone to hand. Surface and Google checks still to do | 28 Dec 2026 |
| Day 8 check, may pass Phase 3 | | |

## Phase 1: a notebook on one device

**Gate:** write ten pages over three days. Kill the app mid-page ten times. Nothing is lost.

| Check | Surface | Phone |
|---|---|---|
| Day 1: pages written | | |
| Day 2: pages written | | |
| Day 3: pages written | | |
| Killed mid-page, out of 10 | | |
| Strokes lost | | |

| | Decision | Date |
|---|---|---|
| Phase 1, may start Phase 2 | Owner: "start Phase 2". The three-day check above is still open | 28 Dec 2026 |

### Tested by machine, 28 December 2026

Simulated input in desktop Chromium. This does not count towards the gate.

- Killed part way through a stroke ten times, with no network: every finished stroke was there.
- Killed at once after the pen lifted, 40 times: every stroke was there. With strokes only about 2 ms apart, far quicker than a hand, the last few were lost.
- A full disk is reported at once, and ink written meanwhile is saved when space returns.
- 60,000 random histories give the same result in a shuffled order. Every clash in section 9.4 except text blocks was tried in every order.
- Phase 0 test ink copied across, original left alone.
- 60,000 random eraser passes: only the ink beneath is taken.
- Erase, undo and redo, folders, rename, move and sort.

## Phase 2: the full feel

**Gate:** a 2,000-stroke page adds no more than 10 ms of delay. Page change under 100 ms from cache. The user signs off the feel.

| Check | Surface | Phone |
|---|---|---|
| Each pen feels right. Note any to change | | |
| A very full page writes as quickly as an empty one | | |
| Turning pages feels instant | | |
| Fingers: scroll, pinch, swipe, two-finger tap | | |
| Any gesture that clashes with the system's own | | |
| Lasso: move, resize, turn | | |
| Barrel button lassos (optional) | | – |
| Read and Write modes, writing strip | – | |

| | Decision | Date |
|---|---|---|
| Phase 2, may start Phase 3 | | |

### Tested by machine, 28 December 2026

Simulated input in desktop Chromium, without a graphics card. This does not count towards the gate.

- Event to finished frame while writing, middle: 21.9 ms on an empty page, 21.3 ms with 2,000 strokes. Lifting the pen: 21.6 ms on both. This compares the two pages. It is not the full pen delay.
- Turning to or from the 2,000-stroke page, once drawn ahead: 10 to 29 ms over four runs. Not drawn ahead: about 90 to 155 ms.
- The slowest single scroll step on that page was 61 to 64 ms.
- 4,000 random histories of up to 30 changes each were undone and redone, with the screen compared with what was saved after every step.
- Earlier ink draws exactly as before.
- All nine pens, papers, layers, lasso, snapping, pages view, gestures, Read and Write modes and the strip.

## Phase 0, already tested by machine

Simulated input in desktop Chromium, 28 December 2026. This does not count towards any gate.

- Drawing and saving in all four ways; pressure, tilt and the flipped pen read correctly.
- Touch ignored near the pen and for 300 ms after; second finger inside 100 ms leaves no mark; two-finger tap undoes.
- Browser killed after a stroke, reopened with no network: all ink there.
- Sign-in with a pretend Google: wrong account, altered cookie, wrong origin and expired sign-in are all refused.

Not tested: real pens and fingers, real pen delay, real Google, Netlify itself.
