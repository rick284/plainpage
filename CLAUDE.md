# CLAUDE.md

Plainpage: a calm paper notebook for one person. `docs/BUILD-SPEC.md` is the source of truth.
Choices that add to or differ from it are in `docs/DECISIONS.md`. Gate results are in `docs/RESULTS.md`.

## Standing rules

1. Build one phase at a time. Do not begin the next until its gate is recorded as passed in `docs/RESULTS.md`.
2. Ink is never lost. Every completed stroke is saved on the device before anything else happens. If a change risks this, stop and say so.
3. Recreate from public observation only. No reMarkable code, firmware, app files, private cloud API, fonts, icons, logo, name, template artwork or help text may enter this repo. Do not decompile anything.
4. Do not copy code from Saber, Butterfly, Xournal++ or Rnote (GPL/AGPL). Learning from their behaviour is fine. Do not port brush formulae from `rmc`: its licence history is unclear.
5. No secrets in the client or in git. The Google client secret, refresh token and Claude API key live only on the server.
6. Never overwrite a file the user may have edited elsewhere. Make a new copy.
7. No rounded corners, shadows, gradients, ripples, slides, fades or bounces.
8. TypeScript strict. Small modules. A new dependency needs a one-line reason in `docs/DECISIONS.md`.
9. Everything works offline except features that plainly need the network. Those say so.
10. Report what was tested and what was not. Never mark a hardware gate as passed: only the user can.

## Commands

- `npm test`: unit tests
- `npm run build`: type check and build to `dist/`
- `npm run check:browser`: drives the built app and ink test page with simulated input. Build first. Needs Playwright. `ONLY=lasso node tests/browser/tools.mjs` runs matching checks.
- `npm run dev`: local page, without the service worker or the sign-in functions

## Where things are

- `src/main.ts`: starts the app and switches screens. Screens are in `src/ui`.
- `src/model`: types, point encoding, and `reduce.ts`, which turns operations into records in any order
- `src/store/idb.ts`: saving. Changes go to the journal first, then are filed into the tables.
- `src/ink`: pen input (`WebInkSurface.ts`), fingers (`gestures.ts`), brushes, papers, snapping, and `View.ts`, which draws a page in tiles. The page can be turned on screen: go between page and screen only through `place.ts`.
- `src/ui/session.ts`: one open document and its undo. Every change to pages or ink goes through it.
- `tests/session.test.ts`: random changes, undone and redone, comparing screen with disk. Add new document actions to its list.
- `src/sync/sync.ts`: sends and takes in files of changes. Read its comments on file order and fixed file IDs before changing it: lost or doubled ink would start there.
- `src/text`: typed words. `layout.ts` decides where every line goes, `anchor.ts` ties ink to a paragraph. The editor is `src/ui/editor.ts`.
- `src/search`, `src/recognise`: search on the device, and pictures of ink sent to be read. The server side is `netlify/lib/recognise.ts`, with the monthly cap in `purse.ts`.
- `src/google/account.ts`: the sign-in shared by Drive and Calendar
- `src/google/calendar.ts`: every request to Google Calendar. `sendUpdates` is always sent, and is `none` unless the person has just chosen otherwise.
- `src/calendar`: this device's copy of the calendar, in its own database, edits, and the printed heading on a meeting note. `tests/fakeCalendar.ts` pretends to be Google Calendar.
- `src/google/drive.ts`: every request to Drive. `tests/fakeDrive.ts` pretends to be Drive for the unit and browser checks.
- `src/files`: backups, with our own ZIP and PDF writers. Files brought in: `bring.ts` checks them, `shelf.ts` keeps them, `pdfs.ts` reads them, `backdrops.ts` draws them under ink, `flat.ts` makes the PDF that is sent.
- `src/files/office.ts`: Word, slides and sheets into pages through a temporary copy in Drive. `src/files/word.ts` writes Word files. `src/text/html.ts` takes words out of HTML, which is never shown.
- `netlify/lib/picker.ts`: Google's own file chooser, alone in a frame. `src/ui/drive.ts` opens it.
- `netlify/lib/fetchPage.ts`: fetches web pages for the owner, and refuses private addresses. `src/files/web.ts` finds the article.
- `src/ui/receive.ts`: things shared, dropped, pasted or opened with the app. `src/files/inbox.ts` keeps them until they have a place; `src/sw.template.js` writes to it too.
- `src/sync/files.ts`: copies whole files to and from Drive, after notes and apart from them
- `src/ink/dim.ts`: Dim page. `src/ink/encode.ts`: pictures of pages for work someone is waiting on; `toBlob` can stall for seconds.
- `src/files/uses.ts`: which files notes still need. Nothing may leave a device without asking it.
- `spike/`, `ink.html`, `google.html`: the Phase 0 test pages, kept until their checks are done
- `netlify/lib/auth.ts`: all sign-in logic. The files in `netlify/functions` only connect it to Netlify.
