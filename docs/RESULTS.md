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
| Phase 2, may start Phase 3 | Owner: "Continue with the build". The checks above are still open | 28 Dec 2026 |

### Tested by machine, 28 December 2026

Simulated input in desktop Chromium, without a graphics card. This does not count towards the gate.

- Event to finished frame while writing, middle: 21.9 ms on an empty page, 21.3 ms with 2,000 strokes. Lifting the pen: 21.6 ms on both. This compares the two pages. It is not the full pen delay.
- Turning to or from the 2,000-stroke page, once drawn ahead: 10 to 29 ms over four runs. Not drawn ahead: about 90 to 155 ms.
- The slowest single scroll step on that page was 61 to 64 ms.
- 4,000 random histories of up to 30 changes each were undone and redone, with the screen compared with what was saved after every step.
- Earlier ink draws exactly as before.
- All nine pens, papers, layers, lasso, snapping, pages view, gestures, Read and Write modes and the strip.

## Phase 3: both devices

**Gate:** 10,000 random operation orders give identical pages. Both devices edit one page offline and merge. Killing an upload loses and duplicates nothing. A restore works. The day 8 check in Phase 0B must also pass.

| Check, with the real Google Drive | Result |
|---|---|
| Connect Google in Settings, on each device | |
| A note made on one device appears on the other | |
| Flight mode on both, write on the same page, reconnect: both have everything | |
| Close the app straight after writing, reopen: nothing lost or doubled | |
| Trash on one, Restore on the other | |
| A weekly backup appears in Drive, and its PDFs open | |
| Restore from backup makes a new folder with the right notes | |

| | Decision | Date |
|---|---|---|
| Phase 3, may start Phase 4 | Owner: "Move onto next phase as planned". The checks above, and the day 8 check, are still open | 28 Dec 2026 |

### Tested by machine, 28 December 2026

With a pretend Google Drive. This does not count towards the gate: the real Drive has not been tried at all.

- 10,000 random histories give the same notes in a shuffled order, with some operations heard twice.
- 60 random runs of two devices, with requests lost on the way out and on the way back, and restarts: both ended the same, and Drive held every change exactly once.
- An upload stopped at each of 14 steps, two ways each: nothing lost, nothing doubled.
- 400 random mixes of writing, undo and the other device's changes: screen and disk matched after every step.
- In the browser, as a Surface and a phone: connecting, live arrival on an open page, offline merge, Trash, weekly backup, restore from Drive and from a file, a damaged backup refused, an expired sign-in.
- Notes saved by the Phase 2 app open after the storage upgrade.

## Phase 4: calendar

**Gate:** a week of real meetings run from the app; edits appear correctly in Google; no guest is emailed by accident.

| Check, with the real Google Calendar | Result |
|---|---|
| Events match Google Calendar, on each device | |
| Change a title and time here: Google shows it | |
| Change one date, then all dates, of a repeating event | |
| An event with a guest, saved without emailing: the guest got nothing | |
| Make note from a meeting, and open it on the other device | |
| Attach a note, and open it from Google Calendar | |
| A week of real meetings | |

| | Decision | Date |
|---|---|---|
| Phase 4, may start Phase 5 | Owner: "Move onto Phase 5". The checks above, and Phase 3's, are still open | 28 Dec 2026 |

### Tested by machine, 28 December 2026

With a pretend Google Calendar. This does not count towards the gate: the real one has not been tried at all.

- First load, later changes, removals, and a full reload after Google drops its token.
- Edits that clash with one made in Google, edits whose answer was lost, one date and all dates of a repeating event.
- The pretend Google counts every email it would send. There were none except where emailing was chosen, and then one each, even after a retry.
- In the browser, as a Surface and a phone: day, week, agenda, details, new, edit, guests, Make note, a repeating notebook, Attach note, offline, disconnect.

## Phase 5: typing, reading and search

**Gate:** the 20-page handwriting test, and finding any known note within ten seconds.

| Check, on the real devices | Result |
|---|---|
| Type on the phone, with its own keyboard and with voice | |
| Type on the Surface | |
| Ink written beside a paragraph moves when a line is added above | |
| Convert 20 of your own pages, correcting the words. Score, from Settings | |
| Find a known note within ten seconds, on each device | |

| | Decision | Date |
|---|---|---|
| Phase 5, may start Phase 6 | Owner: "Move onto Phase 6". The checks above, and those of Phases 3 and 4, are still open | 28 Dec 2026 |

### Tested by machine, 28 December 2026

With a pretend reader. This does not count towards the gate: no real handwriting has been read, and the real Claude API has not been called.

- Titles, headings, lists, tick boxes, bold: saved, still there after the app is killed, and in the same place on the page as in the editor.
- Random mixes of typing, ink beside words, undo and the other device's changes: screen and disk matched after every step.
- Both devices changing one paragraph while apart: both versions kept, the same on each.
- Reading: refused without sign-in, key or cap; the cap held with four requests at once; pages declined, cut short or garbled change nothing.
- Search over 5,000 made-up pages in under half a second, and in the browser with no connection.
- As a phone, with the space a keyboard leaves: the line being typed stays in view and one finger scrolls. A real phone keyboard has not been tried.

## Phase 6: bringing in and sending out

Built in the spec's order. **All of it is built.**

**Gate:** the checks below.

| PDF, on the real devices | Result |
|---|---|
| Five real PDFs go in, are drawn on, and come back with Send | |
| Ink drawn on the Surface sits in the same place on the phone (needs Google) | |
| A 200-page PDF turns pages without holding up the pen | |
| One opens in flight mode after it has been opened once | |
| The original is unchanged | |
| A rotated and a cropped PDF line up | |

| Moving the page, asked for by the owner | Result |
|---|---|
| Phone: two fingers move, zoom and turn the page every time | |
| Surface: the same, and the pen still lands where it touches on a turned page | |
| Turning the phone turns the app | |

| Placing on a page, on the real devices | Result |
|---|---|
| One page of a real PDF goes on the page being written on, and is moved and resized | |
| Five real photos go in, the right way up, are drawn on, and come back with Send | |
| A photo is taken from inside the app on the phone | |
| The dot follows the real Surface pen while it hovers | |
| A second tap chooses a real handwritten word, and no more or less | |
| Right click, the pen's side button and holding still open the menu | |
| The Pointer chooses a placed PDF again with a finger, and with the pen | |

| Word, Docs, slides and sheets, on the real devices | Result |
|---|---|
| The words of five real Word files come in | |
| Five real Word files and five Google Docs are drawn on and come back (needs Google) | |
| Two slide files and two sheets are drawn on (needs Google) | |
| A file is chosen in Google Drive (needs Google and `GOOGLE_PICKER_KEY`) | |
| A note sent as Word opens in Word, and as a Google Doc in Docs | |

| Asked for by the owner, on the Surface | Result |
|---|---|
| Resting a hand and then writing does not move or zoom the page | |
| Page setup changes lines, margin and size | |
| Justified text, indents, superscript and highlighter colours look right on the phone and Surface | |
| A week, month and year planner are comfortable to write on with the pen | |
| Signing in with Google works on both devices | Owner, 29 December: Surface and phone both connected |
| The calendar shows real events; adding, moving and editing work | Owner, 29 December: synced, can add, move and edit |
| Deleting an event works, and asks first | |
| The colour box follows the pen and a finger, and faint pens and pencils build up shading well | |
| Arrange: a photo in front of and behind real handwriting, and the same order on the other device | |
| Both pencils look and shade like pencils, with the real pen | |
| Dragging events with the mouse, the pen and a finger; the right-click and held-finger menu; colours show in Google Calendar | |
| Pinching and turning work with the pen in use | Failed twice, 29 December: jumpy, sometimes nothing. Rules replaced, to be tried again |
| Each side of a selection stretches | |
| Typed words stand on the lines, also on a page that was plain first | |
| Fonts, sizes, underline, alignment and spacing work as in Word | |
| A right click on words opens the app's own menu | |

| Web pages and sharing, on the real devices | Result |
|---|---|
| Five real web pages are drawn on (needs Google) | |
| A link, a photo and a PDF arrive from the phone's Share menu | |
| A file dragged in, a picture pasted, and a PDF opened with the app, on the Surface | |

### Tested by machine, 29 December 2026

Against a pretend Google, with files made for the test. This does not count towards the gate.

- Words of a Word file: title, bold, bullets, numbers, a table as plain lines, macrons, over several pages, with undo.
- Written on: the original kept byte for byte, the temporary copy deleted, the PDF sent back with the right pages. A 10 MB refusal, no connection, a damaged file and no sign-in each say why.
- Sent as Word: words, headings, lists and page breaks are words, and ink is a picture. Not opened in Word itself.
- A hand that moves and spreads before the pen comes, one that lifts just before, a wide touch, one that grows wide, and one Windows takes back: the page ends up exactly as it was. The touches were made up, so the real width of a palm on the Surface is untested.

### Tested by machine, 28 December 2026

With PDFs made for the test, not real ones, and a pretend Google Drive. This does not count towards the gate.

- Pages turned 90, 180 and 270 degrees, and a cropped one: each part lands within 3 pixels of where it should.
- Drawn on, sent, and brought back in: ink within 3 pixels of where it was, for a plain, a turned and a cropped page. The eraser leaves the page alone.
- The original kept here, and the copy in the pretend Drive, are the same byte for byte.
- 200 pages: about 2 seconds to open, page turns under 60 ms, and nothing held up for longer than 75 ms while pages were drawn.
- Some or all pages added before or after a page, with undo. Damaged, locked and wrong files are refused with a reason.
- The slider changes the next line, old thickness settings carry over, the dot and ring show and hide, and the Pointer chooses a placed PDF again after a pen was used, with pen, mouse and finger, and marks nothing.
- Choosing ink by a tap, a second tap for the word, and a dragged box with pen and finger. Adding and taking out with Shift, Ctrl and Select more. Right-click menus on ink, page, overview and files, with deleting and undo.
- A second device lists the PDF at once, fetches it only when opened, and then shows it with no connection.

### Cards, Capture, Add space and kept files, tested by machine, 29 December 2026

With made-up files and a pretend Google Drive. This does not count towards the gate.

- Cards for files and links: moved, copied, undone, searched, opened, and followed from a sent PDF. A file comes back out the same.
- Capture with pen and finger, and the way back to its page. The picture lands in another note.
- Blank margins on any side with ink, typed words and a PDF: everything keeps its place, also in a sent PDF. Random edits with Undo and Redo end the same.
- Not kept, a file leaves the device only when Drive's copy is the same. With a damaged copy, or no Drive, it stayed. It came back when asked, and then opened with no connection. At Surface and phone size.
- A newer version is offered once, opens beside the old one, and the old note keeps its page and ink.
- Send from My files.
- To try for real: change a file in Drive and open its note, and open a kept PDF in flight mode on the phone.

### Linked Google Doc, tested by machine, 29 December 2026

Against a pretend Google Docs written for the test. The real one is untested, and this does not count towards the gate.

- Every kind of paragraph goes across, other tabs stay as they were, and formatting on either side survives changes from the other.
- 6,000 random runs with two devices, a person typing in the Doc, and requests or replies lost: all three always ended the same, and no paragraph was lost that nobody had deleted. The same test fails when any of its safeguards is taken out. An earlier version lost a paragraph once in about 1,600 runs. The cause was found and fixed before it was published, and has a test of its own.
- To try for real: link a note to a new Doc and to an old one, change both sides, and change one paragraph on both sides at once.

| | Decision | Date |
|---|---|---|
| Phase 6, may start Phase 7 | Owner: "Move onto Phase 7". The checks above, and those of Phases 3 to 5, are still open | 29 Dec 2026 |

## Phase 7: finish

**Gate:** a fortnight of daily use, then all eight points below. Only the owner fills these in.

| Finish line | How to check it | Surface | Phone |
|---|---|---|---|
| 1. Open and writing within two seconds | Close the app fully, open it, tap New, Quick sheet, write | | |
| 2. A full page with the pen, no lost strokes or palm marks. A quick note with a finger | Write a page with your hand resting on the glass | | |
| 3. A page appears on the other device, and offline edits on both merge | Flight mode on both, write on the same page, reconnect | | |
| 4. Folders, tags, favourites, search, page overview, layers and undo | Use each once on a real note | | |
| 5. Today's calendar, and one tap makes a meeting note | Tap Note beside today's next event | | |
| 6. Bring in a PDF, Google Doc, Word file, photo and web page, draw on each, put one inside a notebook, send a marked-up PDF back | One real file of each | | |
| 7. Handwriting to text, then to a Google Doc or Word | Needs `ANTHROPIC_API_KEY` and `MONTHLY_CAP_USD` in Netlify | | |
| 8. A weekly backup was made, and one restored | Settings shows the date. Restore from backup, open a note | | |

### Daily use

One line for anything that annoyed, was slow or went wrong. Blank days are fine.

| Day | Device | What happened | Fixed |
|---|---|---|---|
| | | | |

### Tested by machine, 29 December 2026

Simulated input in desktop Chromium. This does not count towards the gate.

- With 300 notes, 1,500 pages and 300,000 strokes, on a processor slowed four times: the app opens in 0.6 s and a new quick sheet is ready 1.1 s later. Opening an old note takes under 1 s.
- 300 full pages are backed up in 14 s.
- A backup with its files, restored in an empty browser with no Google: the PDF opened as itself.
- Dim page on a note and on a PDF: the paper is lowered, ink is as dark as before, and pictures of pages are not dimmed.
- Sort by size, both ways.

## Phase 0, already tested by machine

Simulated input in desktop Chromium, 28 December 2026. This does not count towards any gate.

- Drawing and saving in all four ways; pressure, tilt and the flipped pen read correctly.
- Touch ignored near the pen and for 300 ms after; second finger inside 100 ms leaves no mark; two-finger tap undoes.
- Browser killed after a stroke, reopened with no network: all ink there.
- Sign-in with a pretend Google: wrong account, altered cookie, wrong origin and expired sign-in are all refused.

Not tested: real pens and fingers, real pen delay, real Google, Netlify itself.

Seen once by the owner on the day Arrange and opacity went live: one 512-pixel square of a page was shown without its ink, and put itself right. The ink was safe. The cause was not found. `tests/browser/stale.mjs` does random things to a page and compares the screen with a fresh drawing; 370 steps found no difference. It does not cover changes arriving from another device.
