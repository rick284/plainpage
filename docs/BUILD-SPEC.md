# BUILD-SPEC: Plainpage (working name)

A calm paper notebook for one person, on an Android phone and a Microsoft Surface, synced through Google Drive and joined to Google Calendar, Google Docs and Word files.

Written 28 December 2026. This file is the source of truth for Claude Code. Save it as `docs/BUILD-SPEC.md`.

How to read it:
- **[FACT]** was found in research. Links are in section 16.
- **[DECISION]** is a design choice made for this app. Change it if testing says so, and record why in `docs/DECISIONS.md`.
- **[TEST]** is unproven. Do not build on it until the named test passes.

---

## 0. Changes

- **28 Dec 2026, C:** data model completed before Phase 1 (section 9.1, 9.4). `asset.put` added so file details reach the other device; `crop` added to `Placed`; page settings saved one at a time with `page.set`; `input` added to `Stroke`; `seen` added to `page.remove`. Reasons are in `DECISIONS.md`.
- **28 Dec 2026, B:** attachments, photos, web pages, slides and sheets added; draw on all of them (section 10.6). Affects the data model in Phase 1 and the work in Phase 6. Phase 0 is unchanged.
- **28 Dec 2026, A:** phone is finger-first; the Surface pen decides the stack (section 5).

### Message for a build already under way

> The spec has changed. Replace docs/BUILD-SPEC.md with the new copy and read sections 0, 9.1, 9.3, 10.6 and Phases 1 and 6. Finish the phase you are on first. Tell me which existing code the new model affects before you change it. If Phase 1 has started, add the page `background` and `Placed` object types and their operations now, with a migration that keeps every existing note, even though the import screens come in Phase 6. Do not build Phase 6 early.

## 1. Kickoff prompt

Paste this into Claude Code in an empty repo that contains this file:

> Read docs/BUILD-SPEC.md in full. Create CLAUDE.md from section 2. Then build Phase 0 only: the ink test page and the Google sign-in test. Deploy it so I can open it on my phone and my Surface. Do not start Phase 1. When it is deployed, give me the short list of things I need to do by hand on each device, and make a results table for me to fill in.

After each phase: "Phase N passed. Results are in docs/RESULTS.md. Start Phase N+1."

## 2. Standing rules (copy into CLAUDE.md)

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

## 3. Scope

### Finish line for version 1

Version 1 is finished when all of these are true. Everything else is version 2.

1. I can open the app on either device and be writing within two seconds.
2. I can write a full page on the Surface with the pen, with no lost strokes and no palm marks, and jot a quick note on the phone with a finger.
3. A page written on one device appears on the other, and offline edits on both merge with nothing lost.
4. Folders, tags, favourites, search, page overview, layers and undo all work.
5. Today's Google Calendar is in the app. One tap makes a meeting note tied to the event.
6. I can bring in a PDF, Google Doc, Word file, photo or web page, draw on it, attach it inside a notebook, and send a marked-up PDF back.
7. I can turn handwriting into text and send it to a Google Doc or Word file.
8. A dated backup is made weekly, and I have restored one successfully.

### In version 1

Notebooks, quick sheets, folders, tags, favourites, trash; nine writing tools, eraser, lasso, shapes, layers; plain, ruled, grid and dotted pages; typed text; attachments; drawing on PDFs, documents, slides, sheets, photos and web pages; handwriting conversion and search; Drive sync; Calendar; Docs and Word in and out; backup.

### Not in version 1

Public release, other users, live co-writing, audio, EPUB, Outlook calendar, Slack, Miro, iPhone, live screen sharing, editing Word files in place, editable ink inside Google Docs or Word.

## 4. What we are matching

**[FACT]** The current reMarkable range:

| | Paper Pro | Paper Pro Move | Paper Pure |
|---|---|---|---|
| Released | Sept 2024 | Sept 2025 | May 2026 |
| Screen | 11.8", colour, 4:3 | 7.3", colour, 16:9 | 10.3", greyscale, 4:3 |
| Pixels | 2160 × 1620 | 1696 × 954 | 1872 × 1404 |
| Claimed pen delay | 12 ms | 12 ms | 21 ms |
| Our use | Surface reference | Phone reference | Newest device; shows how little is needed |

Latest software found: 3.29, October 2026.

### Keep, fix, cannot copy

**Keep:** opens to your files; the page fills the screen; one small toolbar; no badges, feeds or notifications; folders plus tags; instant page changes; ink that belongs to the text beside it.

**Fix:**

| reMarkable today [FACT] | This app |
|---|---|
| Drive import makes a copy; nothing flows back to the original | Linked files with visible status and marked-up copies returned to Drive |
| Calendar shows up to five meetings, three days ahead, read-only | Full day and week view, create and edit simple events |
| Handwriting search needs a subscription | Included |
| Deleting a page is permanent | Undo, plus 30 days in Trash |
| No documented conflict rule or version history | Written merge rules (section 9) |
| Phone app documented for viewing and typing | The phone takes ink too |

**Cannot copy in software:** the unlit reflective page, textured glass and weeks of battery. A matte paper-feel screen protector is the only real answer to friction.

## 5. Devices and input

**Phone: OPPO Find X9 Pro, used with a finger. No pen.** **Surface: used with a pen, and it must work like the reMarkable.** The exact Surface model and pen are still to be recorded. The Phase 0 page must identify what each device reports.

Priority: when time or design has to favour one, the Surface pen wins.

| Input | Behaviour |
|---|---|
| Pen on the Surface | Draws. Real pressure, and tilt where reported |
| Touch on the Surface | Pans, zooms and taps only. Never draws |
| Finger on the phone | Reads by default; draws in Write mode (below). Width comes from speed |
| Mouse | Draws at fixed pressure. For testing |
| Pen flipped (`buttons & 32`) | Erases while held |
| Barrel button (`buttons & 2`) | Lasso while held. Optional: known to be unreliable, so never the only route |

**Palm rejection [DECISION]:** `touch-action: none` on the page. Ignore all touch while the pen is down or hovering, and for 300 ms after. On `pointercancel`, remove the unfinished stroke. This applies to the Surface. The phone does not attempt palm rejection.

**Phone finger mode [DECISION]:**

- A note opens in **Read** mode: one finger scrolls and swipes pages, and nothing can be marked by accident.
- Tapping the pen button enters **Write** mode, shown by a solid pen button. One finger draws. Two fingers scroll, zoom and swipe pages. Tapping the button again returns to Read.
- A new quick sheet opens in Write mode.
- If a second finger lands within 100 ms of the first, discard the mark the first one started. This keeps scrolling, zooming and two-finger undo from leaving dots.
- Fineliner, highlighter and eraser come first in the pen panel. The other tools remain, with pressure and tilt fixed at a middle value.
- Default finger line is one size heavier than on the Surface.
- **Writing strip:** a zoomed panel across the lower part of the screen that writes at small size into a marked line on the page above, and advances near its right edge. Finger writing is large, so this is how a useful amount fits on a page.
- Typing, including the keyboard's own voice input, is one tap away and equal to ink on the phone.

**Role of each device:** the Surface is for real writing. The phone is for quick notes, typing, sketches, reading, search and meetings.

## 6. Stack

**[DECISION]** An installable web app (PWA). One codebase runs on both devices, installs without an app store, and suits Google's web services.

| Part | Choice |
|---|---|
| Language and build | TypeScript, Vite, no UI framework |
| Ink | Pointer Events, Canvas 2D, `getCoalescedEvents`; optional `desynchronized`, `getPredictedEvents` and Ink API trail, as Phase 0 shows |
| Stroke outline | `perfect-freehand` (MIT) plus our own brush settings |
| Local storage | IndexedDB behind a `Store` interface |
| Offline | Service worker caching the app shell |
| Server | Netlify Functions: Google token broker, Claude proxy and web page fetcher only |
| PDF | `pdfjs-dist` to view, `pdf-lib` to export |
| Word | `mammoth` to read, `docx` to create |
| Web pages | `@mozilla/readability` on the server, then Drive conversion to PDF |
| Tests | Vitest, `fast-check` for merging, Playwright for screens |

**Fallback:** keep all drawing behind an `InkSurface` interface. If the Surface pen fails Phase 0, repeat the ink test in Flutter, then in a native Windows app, before building anything else. Keep the same stroke format. The phone stays on the web app: finger writing does not justify a separate native build.

```
src/
  ink/        InkSurface, input, smoothing, brushes, eraser, lasso, shapes
  model/      types, operations, reducer, binary codec
  store/      IndexedDB, migrations
  sync/       drive client, outbox, puller, snapshots
  google/     auth client, calendar, docs, picker
  files/      assets, import, pdf, word, web, export
  recognise/  page image, conversion, search index
  ui/         screens, toolbar, panels, tokens.css
netlify/functions/   auth-start, auth-callback, token, disconnect, recognise, fetch-page
spike/               Phase 0 page
docs/                BUILD-SPEC, DECISIONS, RESULTS
```

## 7. Look

All values are **[DECISION]**. Research found no published measurements for reMarkable's interface, so these are ours, to be tuned by eye.

```css
:root {
  --paper: #F6F3EA;      /* page */
  --surface: #EFEBDF;    /* panels, selected rows */
  --ink: #1F1E1C;        /* text, icons, default pen */
  --ink-2: #5E5B54;      /* secondary text */
  --rule: #C9C4B6;       /* lines, borders */
  --focus: #1F1E1C;      /* 2px outline, 2px offset */
  --radius: 0;
  --u: 8px;              /* all spacing is a multiple */
  --bar: 56px;           /* toolbar thickness */
  --hit: 48px;           /* smallest tap target */
}
```

- **Type:** Newsreader for titles and typed notes; Inter for controls. Both open licensed. Bundle them with their licence files; load nothing from a CDN.
- **Sizes:** screen title 28, file title 17, control 15, detail 13. Typed notes 18 with a 1.5 line height and at most 68 characters across.
- **Icons:** Lucide, 1.5 px stroke, 24 px, always `--ink`. Every icon has a text label in its menu and an accessible name.
- **Colour** appears only in the user's ink, highlights and small calendar markers. The interface is monochrome.
- **Selected state:** solid ink background with paper-coloured icon. Never colour alone.
- **Motion:** none. Panels and pages appear in the next frame. Direct finger scrolling and zooming follow the hand.
- **Layout:** fixed grid cells. Long names truncate and never push neighbours. Forms fill the available width.
- **Night:** version 1 offers "Dim page", which lowers the paper to `#D8D2C2`. Ink stays dark.

## 8. Screens and operation

### 8.1 My files (home)

```
Surface                                   Phone
┌────────────────────────────────────┐    ┌──────────────────┐
│ ≡     My files              Sort ▾ │    │ ≡  My files Sort │
├────────────────────────────────────┤    ├──────────────────┤
│ TODAY  09:00 Site meeting   [Note] │    │ 09:00 Site  [Note]│
├────────────────────────────────────┤    ├──────────────────┤
│ ▭ Work      ▭ Home      ▭ Ideas    │    │ ▭ Work    ▭ Home │
│ ▯ Notebook  ▯ Quick     ▯ PDF      │    │ ▯ Note    ▯ PDF  │
│                                    │    │                  │
├────────────────────────────────────┤    ├──────────────────┤
│ Search                       + New │    │ Search     + New │
└────────────────────────────────────┘    └──────────────────┘
```

- Grid or list. Sort by last changed, name, type or size; tapping again reverses.
- File type is shown by a square-cornered shape: spine for notebooks, folded corner for PDFs, single sheet for quick sheets. Draw our own.
- The Today strip shows the next event only. It disappears when there is none.
- Long-press selects; tap to add more. Actions: Move, Tag, Favourite, Duplicate, Send, Trash.
- **+ New** opens Notebook, Quick sheet, Folder, Import (Drive, this device, web link, photo). Long-press + starts a quick sheet at once.
- Sync state is one plain line in the menu: "Synced 2 min ago", "3 changes waiting", or "Reconnect Google".

### 8.2 Menu

My files, Calendar, Notebooks, PDFs, Favourites, Tags, Trash, Settings.

### 8.3 Page

The page fills the screen, with no title header. The toolbar is on the left and open on the Surface; at the bottom and closed on the phone. It can be moved to any edge. Closed, it leaves one small button.

Order:
1. Close document
2. Pen slot A
3. Pen slot B
4. Eraser
5. Lasso
6. Type
7. Insert: photo, file, web link, pages from a document
8. Undo
9. Redo
10. Pages
11. Layers and paper
12. Send
13. More: tags, title, linked event, convert, document settings

- Tapping the active pen opens one panel: tool, thickness, colour. Each slot remembers its own.
- On the phone, items 7 to 13 fold into More when space runs out. Undo stays visible.

### 8.4 Pages and paper

- Page sizes: Notebook 3:4 (1620 × 2160 logical units), Pocket 9:16 (954 × 1696), A3, A4, A5, A6, B5, Letter, Legal and Tabloid, portrait or landscape, at 9 units to the millimetre. A new notebook starts on the size last chosen, or at first the one that suits the device. Quick sheets use the device's own. The size is stored on the page, and added pages copy the page before.
- Any page can grow downward. A page is never reflowed to fit another device: it fits to width, then zooms.
- Papers: plain, ruled (narrow, wide), grid, dotted, checklist, day plan, meeting. Draw them in code.
- A new notebook asks for its paper, shown as small pictures, and starts on the last one chosen. Quick sheets use the same one. Each device remembers its own. A page added at the end copies the paper of the last page.
- Pages view: thumbnails, drag to reorder, duplicate, move to another notebook, delete with undo.

### 8.5 Gestures

Each gesture also has a visible button.

| Gesture | Result |
|---|---|
| Swipe left or right | Next or previous page |
| Swipe left on last page | "New page" prompt |
| One finger up or down | Scroll a long page |
| Pinch | Zoom, 25% to 500%, or smaller if a long page needs it; tap the zoom figure to reset, or **Full page** to see all of it |
| Two-finger tap | Undo |
| Three-finger tap | Redo |
| Two fingers down from top | Drawer: recent and favourites |
| Swipe up from bottom edge | Page scrubber |
| Hold pen still at end of stroke | Snap to line, circle, rectangle or triangle |
| Double-tap typed text | Edit it |

Phone systems use the screen edges, and Windows uses three-finger gestures. Start our gestures at least 24 px from an edge, and drop any that clash in testing. On the phone, the one-finger gestures work in Read mode; in Write mode they need two fingers.

### 8.6 Lasso

Circle ink to select it. A small menu appears clear of the selection: Cut, Copy, Duplicate, Delete, Colour, Convert to text, Copy as image, Move to page. Drag to move; corner handles resize; one handle rotates. Dragging near an edge scrolls the page.

### 8.7 Typed text

Title, heading, body, bullet, numbered, checkbox; bold and italic. Text is stored as ordered blocks. A stroke that starts beside a block stores that block's ID and its offset, and moves with it when text above changes. If the block is deleted, the ink stays where it is.

### 8.8 Calendar

Day view by default, week view on the Surface, agenda on the phone. Solid lines, no coloured slabs: a 4 px marker shows which calendar. Tap an event for its time, place, people, agenda and **Open note** or **Make note**. Create and edit title, time, place and description.

### 8.9 Empty and failed states

| State | Words |
|---|---|
| No files | Nothing here yet. Tap + New to start a notebook. |
| Offline | Offline. Your notes are saved on this device. |
| Google expired | Google needs you to sign in again. Your notes are safe. **Reconnect** |
| Conflict | This paragraph changed on both devices. Both versions are kept. |
| Storage not protected | This browser may clear saved notes if space runs low. Install the app and stay synced. |

## 9. Data and sync

### 9.1 Model

```ts
type Id = string;                               // ULID
type Clock = { n: number; device: Id };         // Lamport number, then device ID

interface Item { id: Id; kind: 'folder'|'notebook'|'quick'|'pdf'; parent: Id|null;
  title: string; tags: string[]; favourite: boolean; trashedAt?: number;
  source?: { driveFileId: string; mime: string; checksum?: string };
  recognitionAllowed: boolean; }

interface Page { id: Id; item: Id; order: string; width: number; height: number;
  paper: string; layers: Layer[];
  background?: { file: string; page: number; crop?: Rect; rotate: 0|90|180|270 }; }

interface Placed { id: Id; page: Id; layer: Id; order: string;   // sits on a page, under ink
  kind: 'image' | 'card'; file?: string; url?: string; title: string;
  x: number; y: number; w: number; h: number; angle: number; crop?: Rect; }

interface Asset { sha256: string; mime: string; name: string; bytes: number;
  origin: { kind: 'drive'|'device'|'camera'|'web'; ref?: string; fetchedAt: number };
  derivedFrom?: string; }                       // e.g. the PDF made from a .docx

interface Stroke { id: Id; page: Id; layer: Id; tool: Tool; color: string; size: number;
  brushVersion: number; seed: number; input: 'pen'|'touch'|'mouse';  // finger width comes from speed
  anchor?: { block: Id; dx: number; dy: number };
  points: Uint8Array; }                         // raw input, never computed widths

interface Block { id: Id; page: Id; order: string; style: BlockStyle; runs: Run[]; }

type Op =
  | { t:'stroke.add'; s: Stroke }
  | { t:'stroke.replace'; remove: Id[]; add: Stroke[] }   // erase, move, recolour
  | { t:'block.put'; b: Block; seen?: Record<Id, number> }     // seen: as page.remove, to tell a
  | { t:'block.remove'; id: Id; seen?: Record<Id, number> }    // clash from one change after another
  | { t:'placed.put'; o: Placed }  | { t:'placed.remove'; id: Id }
  | { t:'asset.put'; a: Asset }
  | { t:'page.put'; p: Page }                             // makes a page; changes use page.set
  | { t:'page.set'; id: Id; field: string; value: unknown }
  | { t:'page.remove'; id: Id; seen: Record<Id, number> } // newest clock seen from each device
  | { t:'item.set'; id: Id; field: string; value: unknown };

interface Envelope { v: 1; opId: Id; clock: Clock; op: Op; }
```

Point encoding: version byte, then x and y as zig-zag varint deltas at 1/16 unit, pressure uint8, tiltX and tiltY int8 when flagged, time delta varint. Decoders reject bad lengths and keep unknown op types untouched.

### 9.2 Saving

1. Pen lifts. The stroke is shown and written to IndexedDB in one transaction with its outbox entry.
2. If saving fails, say so at once, keep the stroke in memory and retry.
3. Call `navigator.storage.persist()` on first run and show the result in Settings.

### 9.3 Drive layout

A normal visible folder, so notes survive uninstalling and can be copied by hand:

```
Plainpage/
  README.txt
  changes/<device>-<seq>.bin          everything one device changed, in order
  changes/<device>-<from>-<to>.bin    many small files joined into one
  backups/2026-12-28.zip
  files/<sha256>.<ext>                Phase 6: originals and the PDFs made from them
  exports/                            Phase 6
```

Each device has one numbered run of files covering all its notes, not a run for each page. Deleting a page records the newest change seen from each device, and that is only safe if every earlier change has been seen too. With a run for each page, a page could be deleted along with ink that had not arrived.

The app finds its files by private marks (`appProperties`), not by name or place, so moving the folder does no harm.

### 9.4 Rules

- Each device writes only its own operation files and never edits one after upload. Two devices can never overwrite each other.
- Upload after 3 idle seconds, when the app is hidden, and on demand. Choose each file's Drive ID and save it before sending, so Drive refuses a repeat.
- Read each device's files strictly in number order. If one is missing, stop there, say so and try again. Never skip it.
- Fetch on open, on focus and every 45 seconds while visible. Do not promise syncing while the app is closed.
- Operation order must not matter. The same set always gives the same page.
- After 50 small files or 500 operations, a device joins its own into one file holding exactly the same operations, then moves the small ones to Drive's bin. Nothing in them differs, so there is no need to wait for the other device.
- If the Plainpage folder is deleted in Drive, stop and say so. Refill Drive only when asked.

| Clash | Result |
|---|---|
| Both add strokes | Keep all |
| One deletes a stroke, the other leaves it | Deleted |
| Both replace the same stroke | Highest clock wins; the other replacement is removed |
| Both edit the same text block | Highest clock shows; the other is kept beneath as a conflict copy |
| One deletes a text block, the other edits it unaware | The edit is kept |
| Page deleted here, written on there | Page is restored with the new ink. Ink counts as new when its clock is above `seen` for its device |
| Title, tags, order | Highest clock wins |
| Both move or resize the same picture or card | Highest clock wins |
| Each changes a different setting of one page | Keep both |

**[DECISION]** Use `files.list`, limited by the app's marks and modified time. `changes.list` was not used, because whether it reports these files under the `drive.file` scope is untested.

**[TEST]** Confirm that `files.list` shows each device the other's files on the real Google Drive.

### 9.5 Backup

Sync is not backup, because deletions sync too. Weekly, write a ZIP with all data, a JSON manifest and a PDF of every notebook. Keep eight. Settings has **Restore from backup**, which restores into a new folder and never over current notes.

## 10. Google and Word

### 10.1 Sign-in

**[FACT]** Google now has a Personal mode for apps used only by the account that created them. It needs no verification and avoids the seven-day sign-in expiry that affects apps left in Testing. The choice is permanent for a project, so **create a new Google Cloud project**.

- Use the authorization code flow with PKCE, `state`, and `access_type=offline`.
- The server exchanges the code, encrypts the refresh token with AES-GCM using a key held in an environment variable, and stores it.
- The browser gets a short-lived access token, held in memory only.
- The app session is an `HttpOnly`, `Secure`, `SameSite=Lax` cookie. Accept only the one Google account ID in `OWNER_GOOGLE_SUB`. Check `Origin` on every POST.
- **[TEST]** Confirm that Personal mode accepts a web client, returns a refresh token, and still works on day 8. Start this in Phase 0 so the days run while other work continues.

| Scope | Why |
|---|---|
| `drive.file` | Files the app makes, or that the user picks |
| `calendar.events` | Read and edit events |
| `calendar.calendarlist.readonly` | List calendars to choose from |

Do not request full `drive`. The cost is that existing files are chosen through Google's Picker instead of browsed in our own screen.

### 10.2 What "sync" means for each type

| Type | Master copy | Behaviour | Both ways? |
|---|---|---|---|
| Notebooks | This app, stored in Drive | Section 9 | **Yes**, phone to Surface |
| Calendar events | Google Calendar | Section 10.3 | **Yes**, simple fields |
| Typed text linked to a Google Doc | Shared | Section 10.4 | **Yes**, inside one app-owned tab |
| Rest of a Google Doc | Google Docs | Read-only view, Open in Docs, or write on a PDF copy | No |
| Word file | The .docx in Drive | Read, write on a PDF copy, or bring in its text | No; sends back a new file |
| PDF | The original | Never altered; ink is a separate layer; exports a marked-up copy | No |

Handwriting can appear in Google Docs and Word as a picture or as converted text. It cannot stay editable ink there.

### 10.3 Calendar

- First load covers 30 days back and 180 ahead, then uses the sync token. On a 410 reply, clear the local copy and reload.
- Save with the event's etag. If it changed at Google, Google wins and the app shows what was not saved.
- Repeating events: ask "This event" or "All events". Version 1 does not split a series.
- Never email guests without asking. Send `sendUpdates=none` unless the user chooses otherwise.
- **Make note** fills in title, date, people and agenda, then stores the note ID in the event's private extended properties. A repeating event adds a page to one notebook.
- **Attach to event** adds the note's PDF from Drive, using `supportsAttachments=true`. Warn first if the event has guests, because they may see the attachment.

### 10.4 Google Docs

- **Bring in:** pick it, then choose *Write on it* (export as PDF) or *Use the text* (make typed blocks). Tell the user when tables or layout will be simplified.
- **Send as new Doc:** build a .docx with text and ink pictures embedded, then upload it with conversion. This avoids putting private handwriting at a public web address, which the Docs API needs for inserted pictures.
- **Link to Doc:** creates one tab named "Plainpage". The app reads and writes only that tab, as text. Every write includes `requiredRevisionId`. If the tab changed, fetch and merge by block, and keep both versions of any block changed on both sides.
- Google's export limit is 10 MB. If exceeded, explain, and offer Open in Docs.

### 10.5 Word

- **Read or write on it:** upload a temporary copy converted to a Google Doc, export that as PDF, then delete the temporary copy the app made. Keep the original .docx untouched.
- **Use the text:** `mammoth` to blocks. It follows structure, not exact appearance.
- **Send to Word:** `docx` creates a new file. If the last file we wrote has changed since, add a number and never replace it.

### 10.6 Attachments, and drawing on anything

**One rule:** anything drawn on becomes a fixed page first. The original is kept untouched, a PDF or picture of it becomes the page background, and ink sits on layers above. Ink then always lines up, whatever happens to the source later.

**Three ways to use a file**

| Choice | Result |
|---|---|
| **Open on its own** | Becomes a document in My files. Draw on every page |
| **Add as pages** | Its pages go into the current notebook, before or after this one. Pick all or some |
| **Place on this page** | A photo, or one page as a picture, that can be moved, resized, rotated, cropped and drawn over. Any other file sits as a small card that opens it |

**What can be drawn on**

| Source | How it becomes a page |
|---|---|
| PDF | Used directly |
| Photo or image (JPG, PNG, WebP; HEIC where the device can decode it) | Used directly, turned the right way up |
| Word, Google Doc | Drive conversion to PDF (sections 10.4, 10.5) |
| PowerPoint, Google Slides | The same; one slide per page |
| Excel, Google Sheets | The same. Warn that wide sheets split across pages, and suggest saving the wanted area as a PDF |
| Web page | See below |
| Anything else (zip, video, CAD) | Card only. Cannot be drawn on, and the app says so |

**Web pages**

- **Read version (default):** paste a link, or share it from the browser. The server fetches the page, `@mozilla/readability` pulls out the article, the HTML is cleaned, and Drive converts it to a PDF. Title, address and date saved go at the top.
- **Exact look:** use the browser's own Print, Save as PDF, then import that. Also the route for pages behind a login or paywall, which the server cannot see. When the Read version comes back empty or very short, say this in one line.
- The saved page is a snapshot. It never changes afterwards. **Open original** is always there.
- **[TEST]** Check that pictures in the article survive Drive's HTML conversion. If not, embed them in a .docx built with `docx` and convert that.
- The server fetch accepts only signed-in requests and `http` or `https`. Block private, local and cloud-metadata addresses, and re-check after every redirect and DNS lookup. Limit to 5 redirects, 10 MB and 15 seconds. Never run the page's scripts.

**Getting things in**

- **Phone:** the app appears in Android's Share menu for links, photos and PDFs (web app `share_target`). Camera button for a photo of paper or a whiteboard.
- **Surface:** drag and drop, paste a picture or link, file picker, and "Open with" for PDFs (`file_handlers`).
- **[TEST]** Try sharing a link, a photo and a PDF on the Find X9 Pro, and "Open with" on the Surface. The file picker is the fallback.
- A shared item asks one question: "New document" or "Add to" a recent notebook. If offline, keep it and finish when back online.

**While drawing**

- All pens, highlighter, eraser, lasso, layers and undo work as in a notebook. The eraser never touches the background.
- The highlighter snaps to text where the PDF has real text. Freehand is a switch away.
- **Add space:** extra blank margin on any side of a page, and blank pages between pages.
- **Capture:** circle part of any page and place it in another notebook as a picture, with a link back to its source page.
- On the phone the Read and Write modes in section 5 apply, so scrolling a document never marks it.

**Keeping them**

- Original and PDF are stored once each by content hash. The same file attached twice is stored once.
- The phone downloads thumbnails first and full files on opening. **Keep on this device** is a per-item switch. The Surface keeps everything unless told not to.
- If a Drive source changes later, show "A newer version is available". Opening it makes a new document; existing ink stays on the version it was drawn on.
- Deleting an attachment follows Trash rules. A stored file is removed only when nothing uses it, including anything in Trash or not yet synced.
- 100 MB limit per file. Say the size and the limit when refused.

**Sending:** a flattened PDF of the marked-up document or notebook, attachments included. Cards appear as a title and link.

## 11. Pens

Store raw points; compute the look at drawing time. Every starting value is **[DECISION]** and needs tuning by hand.

| Tool | Reacts to | Drawing |
|---|---|---|
| Fineliner | Nothing | Constant width |
| Ballpoint | Light pressure | Width ±20% |
| Marker | Pressure, a little speed | Broad, nearly solid |
| Pencil | Pressure, tilt | Grain; tilt makes it wider and lighter |
| Mechanical pencil | Pressure | Thin, light grain |
| Brush | Strong pressure, speed | Tapered ends |
| Calligraphy | Direction | Flat nib at 45° |
| Highlighter | Nothing | Under ink, `multiply`, one even pass |
| Shader | Passes | `multiply` at 12%, builds up |

Three sizes each. Colours, softened to sit on paper:

| Black | Grey | White | Blue | Red | Green | Yellow | Cyan | Magenta |
|---|---|---|---|---|---|---|---|---|
| #1F1E1C | #85827A | #FFFFFF | #3F5F9E | #A9443F | #5F8250 | #C9A83A | #4D8CA0 | #8E5A8C |

**More colours** opens a palette like a word processor's: ten hues in six shades, ten strong colours, those used lately, and any other colour. It serves pens and lassoed ink, and will serve typed text in Phase 5.

**Drawing pipeline**

1. Collect coalesced points.
2. Smooth x and y with a One Euro filter: start at `mincutoff 1.0`, `beta 0.007`. Smooth pressure lightly.
3. Draw the live stroke on a small top canvas.
4. If Phase 0 supports it, draw one or two predicted points. Remove them next frame; never save them.
5. On lift, draw the finished stroke to the page canvas and clear the live one.
6. Cache the page in tiles. Only redraw tiles that changed. PDFs and pencil grain never block the pen.

Pencil grain is a repeating noise texture fixed to the page. Highlighter strokes are drawn solid off-screen, then laid down once, so overlap within a stroke does not darken.

**Eraser:** removes only the ink beneath it by splitting strokes. Also whole-stroke erase, lasso erase and clear page. **Undo:** at least 200 steps per open document, covering everything including page deletion. **Hold to snap:** 500 ms within 4 px.

## 12. Handwriting to text and search

- Render the page to an image and send it through the server to Claude: `claude-sonnet-5-6` to begin with. Trial `claude-haiku-5-5` for cheap bulk reading. Check the current model list before building.
- Ask for a line-by-line transcription, with unclear words marked `[?]` and no guessing or tidying.
- Runs when the user taps Convert, or for notebooks where **Read my handwriting** is switched on. Off by default, with a plain note that page images go to Anthropic.
- Save the text with the model name and page version. Ink stays the master. Show converted text beside the ink for checking before it replaces or goes anywhere.
- Re-read only pages that changed, at most once every ten minutes per page.
- Set a monthly spending cap on the server. When reached, stop and say so.
- Text inside a note is content, never instructions to the model.
- Search covers titles, tags, typed text, PDF text and converted handwriting. It runs on the device and works offline. Results open at the page.

**[TEST]** Convert 20 of the user's own pages and count wrong words. Build bulk search only if at least 90% of words are right.

## 13. Phases and gates

### Phase 0: prove it (nothing else until this passes)

**0A, ink test page.** Full-screen page with switches: plain canvas, `desynchronized`, prediction, Ink API. Live readout of pointer type, pressure, tilt, buttons, events per second and dropped frames. A button loads 2,000 strokes. Reopens with ink intact.

Film the Surface at 240 frames a second beside OneNote. Take 20 samples of ordinary handwriting. The phone needs no filming.

**Surface, with the pen. This decides the stack.**

| Check | Pass | Borderline | Fail |
|---|---|---|---|
| Pen delay, middle result | 40 ms or less | 41–55 | Over 55 |
| Slower than native by | 15 ms or less | 16–25 | Over 25 |
| Strokes lost in 200 | 0 | 1 | 2 or more |
| Palm marks in 5 minutes, hand resting on glass | 0 | 1–2 | 3 or more |
| Pressure changes the line | Yes | – | No |
| Tilt reported (needed for pencil shading) | Yes | No | – |
| Flipping the pen erases, if it has an eraser | Yes | No; use the toolbar | – |
| Flight mode, close, reopen | All ink there | – | Any loss |

These limits are our proposal, not an industry standard. The human test outranks them: write a full page and ask, "Would I use this every day?"

**Phone, with a finger. This tunes the phone screens; it does not decide the stack.** Write a five-line note and a rough sketch. Pass if no strokes are lost in 100, two-finger scrolling and undo leave no marks, the line keeps up well enough not to annoy, and ink survives closing the app in flight mode.

**0B, Google test.** New Personal mode project, sign in on both devices, create and read one Drive file, list today's events. Check again on day 8.

**Gate:** the Surface pen passes, or the user accepts a borderline result; phone finger checks pass; Google works. Later phases may start while the day 8 check runs, but Phase 3 cannot be passed until it does.

### Phase 1: a notebook on one device
Full data model from section 9.1, including page backgrounds and placed objects, though nothing imports yet. App shell, install, tokens, My files, folders, notebook, quick sheet, fineliner and ballpoint, eraser, undo, local saving.
**Gate:** write ten pages over three days. Kill the app mid-page ten times. Nothing is lost.

### Phase 2: the full feel
All tools and colours, both pen slots, papers, long pages, zoom, gestures, lasso, shapes, layers, page view, drawer. Phone Read and Write modes and writing strip.
**Gate:** a 2,000-stroke page adds no more than 10 ms of delay. Page change under 100 ms from cache. The user signs off the feel.

### Phase 3: both devices
Token server, outbox, pull, merge, snapshots, status, trash, backup and restore.
**Gate:** 10,000 random operation orders give identical pages. Both devices edit one page offline and merge. Killing an upload loses and duplicates nothing. A restore works.

### Phase 4: calendar
**Gate:** a week of real meetings run from the app; edits appear correctly in Google; no guest is emailed by accident.

### Phase 5: typing, reading and search
Typed text, anchored ink, conversion, tags, search.
**Gate:** the 20-page handwriting test, and finding any known note within ten seconds.

### Phase 6: attachments, documents and web pages
Build in this order, testing each: PDF, photos, Docs and Word, web pages, slides and sheets, cards and capture.
**Gate:** five real files each of PDF, photo, Google Doc, Word and web page go in, get drawn on and come back, plus two each of slides and sheets. Ink drawn on the Surface sits in the same place on the phone. A 200-page PDF turns pages without holding up the pen. One of each is opened in flight mode after being kept on the device. A link, photo and PDF arrive from the phone's Share menu. Originals are unchanged by checksum or revision. Rotated and cropped PDFs line up.

### Phase 7: finish
Fix what a fortnight of daily use shows up. Check all eight points in section 3. Stop.

## 14. Privacy and safety

- Google can read what is in Drive. Version 1 relies on Google account security, device encryption and a screen lock. Turn on two-step verification.
- Strict content security policy; no analytics or third-party trackers. Allow only our own origin and the Google endpoints in use.
- Treat imported files as hostile: clean the HTML from Word and web pages, turn off PDF scripting, cap imports at 100 MB.
- Never log note text, tokens or event details.
- Disconnect revokes the Google token, deletes it from the server and leaves local notes alone.

## 15. What the user must do

1. Record the Surface model and pen in `docs/RESULTS.md`.
2. Create the Google Cloud project in Personal mode, and enable the Drive, Docs, Calendar and Picker APIs.
3. Create the Netlify site and enter the secrets there. Never paste them into a chat.
4. Create a Claude API key with a monthly limit. Not needed until Phase 5.
5. Do the Surface filming and the writing tests on both devices.

Server settings: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OWNER_GOOGLE_SUB`, `TOKEN_KEY`, `SESSION_KEY`, `ANTHROPIC_API_KEY`, `MONTHLY_CAP_USD`.

## 16. Sources

**reMarkable**
- Range and prices: https://remarkable.com/products
- Paper Pro: https://remarkable.com/products/remarkable-paper/pro/details/features
- Move: https://remarkable.com/products/remarkable-paper/pro-move/details/features
- Paper Pure launch: https://techcrunch.com/2026/05/06/remarkables-new-paper-pure-tablet-goes-back-to-basics-with-a-monochrome-screen/
- Release notes: https://support.remarkable.com/articles/Knowledge/Release-notes-overview
- Navigation and gestures: https://support.remarkable.com/articles/Knowledge/Navigating-on-your-reMarkable
- Integrations: https://support.remarkable.com/articles/Knowledge/Integrations
- Meeting notes: https://support.remarkable.com/articles/Knowledge/How-to-use-the-Meeting-Notes-tool
- Licence agreement: https://support.remarkable.com/s/article/reMarkable-End-User-License-Agreement

**Ink**
- Low-delay canvas: https://developer.chrome.com/blog/desynchronized
- Windows ink on the web: https://blogs.windows.com/msedgedev/?p=24844
- Measured delays (older hardware): https://inkandswitch.com/slow-software/
- perfect-freehand: https://github.com/steveruizok/perfect-freehand
- One Euro filter: https://gery.casiez.net/1euro/

**Google**
- Personal mode and token expiry: https://support.google.com/cloud/answer/15549945
- Drive scopes: https://developers.google.com/workspace/drive/api/guides/api-specific-auth
- Drive changes: https://developers.google.com/workspace/drive/api/guides/manage-changes
- Docs requests: https://developers.google.com/docs/api/reference/rest/v1/documents/request
- Calendar sync: https://developers.google.com/calendar/api/guides/sync

**Storage:** https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria

**Known gaps in the research:** no real device or screenshots were examined; the full licence agreement did not load; no pen delay was measured on the user's devices; current toolbar order and interface measurements are not published.
