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
| Phase 0, may start Phase 1 | | |
| Day 8 check, may pass Phase 3 | | |

## Already tested by machine

Simulated input in desktop Chromium, 28 December 2026. This does not count towards any gate.

- Drawing and saving in all four ways; pressure, tilt and the flipped pen read correctly.
- Touch ignored near the pen and for 300 ms after; second finger inside 100 ms leaves no mark; two-finger tap undoes.
- Browser killed after a stroke, reopened with no network: all ink there.
- Sign-in with a pretend Google: wrong account, altered cookie, wrong origin and expired sign-in are all refused.

Not tested: real pens and fingers, real pen delay, real Google, Netlify itself.
