# Decisions

Newest last. Only choices that add to or differ from BUILD-SPEC.md.

## Phase 0, 28 December 2026

**Dependencies**
- `perfect-freehand`: stroke outlines, named in the spec.
- `@netlify/blobs`: somewhere for the server to keep the encrypted refresh token. Netlify Functions have no storage of their own.
- `vite`, `vitest`, `typescript`, `@types/node`: build and test only.

**Ink**
- **No One Euro smoothing yet.** At the spec's starting values (`mincutoff 1.0`, `beta 0.007`), a pen moving at 500 units a second gets a cutoff of 1 + 0.007 × 500 = 4.5 Hz. That is a lag of about 35 ms, close to the whole 40 ms delay budget, and it would round off small letters. It would also make the film test measure the filter and not the browser. This is worked out from the formula, not tested. Tune it by hand in Phase 2.
- The tip is always drawn at the last reported point, so outline smoothing cannot add delay.
- Saves use IndexedDB's `strict` durability, which waits for the disk. Chrome's default only waits for the operating system.
- Point encoding has a flags byte and a point count after the version byte, so bad lengths can be detected.
- A second finger landing more than 100 ms after the first is ignored, and the line under way is kept. (Changed later: see Pinching.)
- The test page erases whole strokes. Erasing part of a stroke is Phase 1.
- The barrel button draws as normal on the test page and only shows in the readings. Lasso is Phase 2.
- The 2,000 sample strokes are never saved.
- Two-finger zoom is left out of the test page. It is Phase 2.
- System fonts for now. Newsreader and Inter arrive with the app in Phase 1.

**Google**
- **One extra permission, `openid`.** The server must know which Google account signed in to compare it with `OWNER_GOOGLE_SUB`. It gives the account ID only, not name or email.
- **Each device keeps its own refresh token.** With one shared token, signing in on the second device would restart the eight-day check.
- With `OWNER_GOOGLE_SUB` empty, sign-in shows the visitor their own account ID, keeps nothing and withdraws the permission. That is how the owner finds the value.
- Disconnect signs out every device, because Google withdraws access for the whole app at once.

**Not confirmed**
- Personal mode. Google's help page could not be opened while building, so the exact button names are unknown. Forum posts describe the mode as the spec does. The day 8 check decides.

## Agreed for the start of Phase 1, 28 December 2026

Approved by the owner. **Do these first in Phase 1**: update BUILD-SPEC section 9.1 (and the clash table in 9.4), then build the model from it.

1. **Add an `asset.put` operation.** Without one, a file's name, type and origin would never reach the other device.
2. **Add `crop?: Rect` to `Placed`.** Section 10.6 promises cropping, but there was nowhere to store it.
3. **Save each page setting separately**, as `item.set` does, instead of replacing the whole page with `page.put`. Otherwise rotating a background on one device while adding a layer on the other loses one change, and could leave ink on a layer that no longer exists.

Also in Phase 1: copy the Phase 0 test strokes (database `plainpage-phase-0`) into a notebook in the new database, leave the old database in place, and test that every stroke arrives.

## Phase 1, 28 December 2026

**Started early.** The owner chose to begin before the Surface pen and Google checks were done. If the Surface pen fails, the screens may have to be rebuilt. The model, merge rules and stored ink would carry over.

**Dependencies**
- `lucide`: the icons named in the spec. Only the ones used are bundled.
- `fast-check`: shuffled-order tests for merging, named in the spec. Test only.
- Inter and Newsreader are copied into `src/ui/fonts` (Latin and Latin Extended, for macrons), with licences in `public/licences`.

**Saving**
- **A journal comes first.** Filing a stroke needs several reads, and the browser answers those only after drawing its next frame, about 16 ms. So each change is first written to a journal, which needs no reads, and then moved to the tables and outbox in one transaction. A journal left by a crash is filed at the next open.
- The eraser saves when it lifts. A crash part way through leaves the ink as it was.
- Leaving a page waits until its ink is on disk.

**Model**
- `input` on strokes: a finger's width comes from its speed, so the drawing code must know it was a finger.
- `seen` on `page.remove`: the only way to tell "written on after the delete" from "already there" whatever order things arrive in.
- Undoing an erase puts the original stroke back under its own id.
- The eraser writes one `stroke.replace` for each line it touches, so a clash over one line cannot affect another.
- Conflict copies of text blocks wait for Phase 3. Nothing makes text blocks yet.
- Backgrounds and placed objects can be stored and merged, but nothing draws them until Phase 6.

**Screens**
- A document always opens with a pen, never the eraser.
- Finger width now depends only on nearby points, so erasing one end of a line does not change the other. Test ink keeps its old look.
- The app uses the plain canvas until the Surface films show whether another way is faster.
- Left for their own phases: Trash, tags and favourites; thickness and colour; swipes, zoom and Read mode; the pages view. Sort by size waits until files have a meaningful size.

## Phase 2, 28 December 2026

**Started early.** The owner said to start while the Phase 1 three-day check was still open.

**Pens**
- Still no One Euro filter, for the reason given in Phase 0. Add it only if real lines look shaky.
- Sizes, darkness and taper are first guesses, to be tuned by the owner's hand. Any change needs a new `BRUSH_VERSION`, so ink already written stays as it is.
- The live line uses the plain canvas. The three faster ways stay on the ink test page, which keeps its own copy of the old drawing code in `spike/ink`, until the Surface films choose one.

**Phone**
- The spec gives the pen button two jobs when tapped again: open the pen panel, and return to Read. So Write is its own button, and tapping the pen in use opens the panel.
- Closed, the toolbar leaves the Write button. In Read mode, tapping the page shows or hides the toolbar, so a note can be closed without entering Write.
- Any new note opens in Write, not only quick sheets. There is nothing in it to read.
- The writing strip is three times life size. It moves on 0.7 seconds after a line ends in its last quarter.

**Pages, layers and undo**
- Everything can be undone, including new pages, paper, layers and page deletion. One page always stays.
- Deleting a layer deletes its ink, as one step. The last visible layer cannot be hidden. Hidden ink cannot be rubbed out or circled.
- Highlighter is drawn under the ink of every layer.
- Cut, moved or recoloured ink gets an id starting with the original's, so it keeps its place in front of or behind other ink.
- The clipboard for ink lasts until the app closes.
- Neighbouring pages are drawn ahead while the app is idle.

**Left for their own phases**
- Convert to text (5), Insert and typed text (5 and 6), Send (6), tags and favourites (3 to 5).
- Duplicating a page copies its ink and settings. It must also copy placed objects when Phase 6 adds them.

## Phase 3, 28 December 2026

**Started early.** The owner said to continue. The Phase 1 and 2 checks, the Surface pen test and the Google setup are still open.

**Dependency**
- `fake-indexeddb`: runs the real storage code in unit tests. Test only.
- The ZIP and PDF writers are our own, about 80 and 50 lines. `pdf-lib` waits for Phase 6.

**Drive layout differs from the first BUILD-SPEC 9.3**
- That version gave every page its own folder of files. Instead each device has one numbered run of files in `changes/`, always read in order with none skipped.
- Why: deleting a page records the newest change known from each device, and trusts that every earlier one is known too. With a run per page, a file could arrive before an older one from another page, and a page could be deleted along with ink nobody had seen.
- Snapshots became joined files. After 50 small files or 500 changes, a device puts its own into one file holding exactly the same changes, then moves the small ones to Drive's bin. As nothing in them differs, there is no need to wait for the other device to record it.
- `library/`, `pages/` and `exports/` are therefore not made. `files/` waits for Phase 6.

**Syncing**
- `files.list` with our own marks (`appProperties`) and the changed time, not `changes.list`. The spec asks for that to be tested first, which needs real Google. Marks also mean that moving the folder does no harm.
- Each file's Drive ID is chosen and saved before it is sent, so a repeat is refused by Drive.
- If a device finds files in its own name that it does not remember, its storage was put back to an earlier state. It takes a new name.
- If the Plainpage folder is deleted in Drive, syncing stops and says so. It does not refill Drive without being asked.
- Changes from a newer version of the app are kept until this one is updated.
- What arrives waits until the pen is up and no selection is open before it shows.
- Disconnect affects both devices, because Google withdraws access for the whole app.

**Text clashes**
- `block.put` and `block.remove` carry `seen`, as `page.remove` does. That is how a clash is told from one change following another. If one device deletes a paragraph while the other edits it, the edit stays.

**Trash**
- Things leave Trash 30 days after they were put there or last changed. They are then hidden, not wiped: their ink is still in the Drive files. There is no Delete forever button until that can be done truthfully.
- Deleted pages are listed too, unless blank.

**Backup**
- Made only while no note is open, so it never slows the pen. PDFs in it are pictures of the pages.
- Restoring gives everything a new id, in a new folder. Things that were in Trash go in a folder inside it. Deleted pages are not restored, though they are in the backup.
- Backups can also be saved to, and restored from, a file on the device.

**Paper for new notebooks**, asked for by the owner
- The New notebook box offers every paper and starts on the last one chosen. Quick sheets use the same one. The choice is remembered on each device separately. Changing the paper inside a note does not change it.

**Spec brought into line**, approved by the owner: BUILD-SPEC 8.4, 9.1, 9.3 and 9.4 now describe what was built.

**Eraser size**, after the owner found it erased too little on the phone
- It was 10 page units, under 4 pixels each side of a finger on a phone, because the page is shrunk to fit. It is now set on screen: 14 pixels each side for a finger, 10 for a pen, at any zoom. Zoom in, or use the writing strip, for finer work.
- A ring shows what it covers while it is down.

**Pinching**, after the owner asked about zoom on the phone
- Real fingers rarely land within the spec's 100 ms. Up to 400 ms still counts as a pinch if the first finger has moved less than 12 pixels. After that the second is a stray touch and the line is kept, as before.
- Ink the first finger rubbed out at the start of a pinch is put back. Nothing had been saved.
- The browser's own zoom is off everywhere. A pinch starting on a button used to enlarge the whole app.

**Updating**, after the owner's phone kept running an old version
- The app looks for a new version each time it comes back on screen, and restarts into it from the list of files. It never does so while a note is open.

**Page sizes and zoom**, asked for by the owner
- Sizes are true to life at 9 units to the millimetre, so handwriting and ruled lines are the same real size on A5 and A4. PDFs of standard papers come out at their true size. Pocket and Notebook still print as wide as A4.
- A page's size is known from its width, so nothing new is stored. Legal is a tenth of a millimetre wider than Letter to keep them apart. Landscape papers are a tenth wider than they should be for the same reason.
- An added page copies the size of the last page, whichever device adds it. It used to take the device's own shape.
- Full page stays on when turning pages and when the window changes shape.

**More colours**, asked for by the owner
- The nine soft colours stay first, one tap away. The rest are behind More colours, so the pen panel stays small.
- Colours used lately are remembered on each device. Any other colour uses the device's own picker.

**Calendar** (Phase 4)
- Started on the owner's word with Phase 3's real Google checks still open.
- The device's copy of the calendar is in a database of its own, so nothing done to it can touch notes. It is fetched whole again each week, so the 30 days back and 180 ahead keep moving.
- Edits need a connection. They are not queued: a change sent hours later could undo one made since, or email people unexpectedly. The form keeps what was typed until Google has it.
- Anyone invited means a question before each save. Closing the question saves nothing. New events have no guests, because inviting people is not offered.
- All events can change words and times, but cannot move to other days or become all-day. That is done in Google Calendar.
- Delete was added when the owner asked for it. It always asks first, asks before emailing guests, and stops if the event changed in Google since it was looked at. Only one's own events offer it. The note made for an event is kept.
- Events are dragged in steps of 15 minutes: the middle moves, the top or bottom stretches, and empty time makes a new one. A finger must rest first, so that it can still scroll; resting and lifting opens the menu a right click does. The owner asked for all of this.
- A dragged change offers Undo in a line at the foot of the calendar, except one made to all dates of a repeating event, whose dates Google then renames.
- Event colours are Google's own eleven, since it keeps no others. They show as the narrow line, never a slab. Nobody is emailed about a colour. They can be set on events one was invited to.
- When the app asks Google for more about each event, `PARTS` in `calendar.ts` goes up, so that the copy held is fetched again whole.
- Which calendars show is chosen on the calendar screen, separately on each device.

**Meeting notes**
- The title, time, place, people and agenda are printed at the top of the page and stored with it. They do not change if the event does, so nothing can move under the ink. A long agenda stops at about half the page.
- The page stores which event it is for, and syncs like any page. The note's ID is also written on the event in Google, on the whole series if it repeats, when Google can be reached.
- If both devices make a note for one event while apart, both are kept and the calendar opens the older.
- Attach note puts a PDF in the Plainpage folder in Drive, as the note is at that moment. It is not updated later, and Plainpage does not share the file with anyone.

**Typing** (Phase 5)
- Started on the owner's word with the real Google checks of Phases 3 and 4 still open.
- The Type button starts at the top of the page, or below the ink already there. Words run down in one column.
- Tapping any line puts the caret there, asked for by the owner. Empty lines are added between words to reach it. A line tapped but not typed on saves nothing.
- Words are measured the same way everywhere, so lines break in the same places on both devices and ink stays beside its words.
- Ink that moves with a paragraph keeps its own points as drawn. Only where it is shown changes.
- Double tap opens the editor when a finger is not drawing: any time on the Surface, and on the phone while reading. With a phone pen chosen it would leave dots, so tap Type instead.
- On the phone, Write and Stop writing go into More when space runs out, to keep Type and Undo in view.
- If both devices change one paragraph, both versions show, marked at the side. The next edit on that page makes them two ordinary paragraphs.
- Newsreader Italic was added, under the same SIL Open Font Licence.
- Letters stand just above the printed line, whatever their size. They used to float a fifth of a line higher.
- The caret stands on the printed line too. A browser makes it as tall as the font says, tails and all, so the typing fonts are declared a second time in `fonts.css` with less depth. The letters are the same.
- Fonts, asked for by the owner: Newsreader, Inter, Caveat for handwriting and JetBrains Mono for typewriter, all under the SIL Open Font Licence and kept with the app. Caveat is enlarged and JetBrains Mono reduced so they look the same size.
- A finger drawn sideways along words chooses them, asked for by the owner. Up and down still scrolls. Two fingers move the page any way.
- Highlight puts one yellow behind the words chosen. It is part of the words, not ink, so it moves with them.

**Handwriting to text**
- `@anthropic-ai/sdk`: Anthropic's own library, used only on the server, so requests and errors follow their current rules.
- Only the ink is sent. Typed words, printed lines and meeting details are not.
- Runs only when Convert is tapped. The notebook switch, Read my handwriting, is not built: the spec asks for 90% of words right over 20 pages first. Settings keeps the score, counted from the words corrected.
- If a safety check declines a page, Anthropic tries `claude-sonnet-5` in the same request, at the same price.
- The most a reading could cost is set aside before it starts, so the monthly cap cannot be passed. If an answer is lost, that amount stays counted. Months are in UTC.
- Trying the cheaper Haiku model waits for the 20-page result.

**Search and tags**
- The list is made fresh each time Search opens, in memory, so there is no index to go out of step.
- Converted handwriting is searched as it was when read. Converting again replaces it.
- A copy of a note loses its link to a calendar event, so the event still opens the first one.

**PDFs** (Phase 6)
- Started on the owner's word with the real-device checks of Phases 3, 4 and 5 still open.
- `pdfjs-dist`: Mozilla's PDF reader, to draw pages and read their words. Loaded only when a PDF is used.
- `pdf-lib`: to put ink on a copy of the original pages when sending, so their words and lines stay sharp.
- PDF.js reads and draws in workers, so a heavy page cannot hold up the pen. Its WebAssembly is off, because the page's security rules do not allow it. Scripts and forms inside a PDF never run.
- Files are kept in a database of their own, `plainpage-files`, once each under their SHA-256. A large file cannot get in the way of saving ink.
- Files go to Drive after notes have synced. A small note beside each holds its words and a picture of the first page, so the phone can list and search a PDF it has not fetched.
- The Surface keeps every file. The phone fetches one when it is opened, then keeps it.
- A file from Drive is used only if its SHA-256 still matches, so ink is never shown over a changed page.
- PDFs with East Asian writing and no fonts inside need a connection to show those letters. Their tables are too large to keep with the app.
- Highlighter lines drawn along printed words become straight and as tall as the words. Follow printed words, in the pen panel, turns that off.
- Backups hold these pages as pictures, not the original files. The originals are on the device and in Drive. (Changed in Phase 7: a backup saved to a file can hold them too.)
- Bringing in a PDF shows a picture of each page to tap, asked for by the owner. All pages is one tap when it becomes a document of its own.

**Moving and turning the page**, asked for by the owner
- Two fingers move, zoom and turn the page together, by any amount. Once zoomed, pulled aside or turned, it can lie anywhere, as long as a good piece stays in view, and one finger moves it too where fingers do not draw.
- Turning changes only the view. The page, its ink and what is sent stay as they were. Turning to another page starts straight again.
- Let go within 5 degrees of a quarter turn, or 4% of the usual size, it goes there exactly. Buttons at the top right straighten it and put the size back.
- A page not yet pulled aside still turns with a quick sideways swipe. One that has been does not, so a drag is never mistaken for a page turn.
- Recent notes and Go to page need a quick swipe from the outermost 64 pixels. Slower drags there move the page. They used to swallow any pinch that began near the top.
- Typing straightens the page first, because the device's own caret and keyboard expect it.
- The mouse wheel moves the page, and zooms with Ctrl or a trackpad pinch.
- The app turns with the device. On a phone on its side, a toolbar at the top or bottom moves to the left.
- A pen that has been silent for 1.5 seconds no longer blocks fingers, in case the device never says it has gone.

**Margin paper**, asked for by the owner
- Two more papers, narrow and wide, with a soft red line 25 mm from the left, or 14 mm on a pocket page. Typed words start to the right of it.

**Placing on a page**, asked for by the owner
- Choosing pages and saying where they go are two steps, with one solid button that names what it will do, such as "Use page 5". The buttons before were plain words and were not seen as buttons.
- Insert offers a photo, the phone's camera, or a PDF. Each can go on this page, or as pages of its own before or after it.
- Up to 12 pages go on one page at once, side by side.
- A placed PDF page is still the PDF, not a picture of it, so it stays sharp when enlarged. `Placed` gained `sheet`, which says which page of the file it is. Its words are found by search.
- Pictures lie under all ink. The eraser never touches them. The lasso chooses one with a tap, or by circling it with ink.
- In the code a picture is one more thing in the page's list of ink, so undo, copying, moving, thumbnails and Send needed little of their own. It keeps its id when moved, so two devices moving it end with one picture, where the later one put it.
- Cropping only says which part to show. The whole picture can always be brought back.
- HEIC photos are refused with advice, because Chrome cannot read them. A reader for them would add over a megabyte.
- Photos have no true size, so as a page the long side is as long as A4.

**Dot, thickness slider and Pointer**, asked for by the owner
- A dot shows where the pen or mouse will write, as wide and the colour of the line, and never under 5 pixels. The eraser shows its ring before it touches as well as while it rubs out. The dot goes while a line is being drawn, because the line shows the place.
- Thickness is a slider, from half the old Thin to twice the old Thick for each pen, with a sample line at the size it has on the page just now. Each step is the same change to the eye. Pens set before keep the thickness they had.
- Changing to another kind of pen keeps the place on the slider, not the width. A marker as thin as a fineliner would not be a marker.
- The Pointer puts every other tool down and never marks. With finger, pen or mouse, a tap chooses a picture or lets go of it, and a drag moves the page. Placing a picture ends with the Pointer, not the lasso.
- With the Pointer, a tap on ink chooses that line, and a second tap the whole word. Ink comes before a picture it lies on.
- Shift or Ctrl with a click or a box adds to what is chosen, and a click on something already chosen takes it out, with whichever tool is in use. Select more does the same without a keyboard, until tapped again. It goes by words, unless the choice began with a single line.
- With several things chosen, each has its own outline inside the large box. While adding, the box lets clicks through to what lies between.
- In My files and the pages view, Ctrl and click chooses one more, and Shift and click everything up to it.
- Dragging the pen or mouse with the Pointer draws a box and chooses what is mostly inside it, replacing the page move it did at first. The page moves with a finger, the mouse wheel, or a drag with the wheel pressed. A finger drags a box after holding still.
- A word is found by how close its lines are, measured against the usual size of the writing nearby. Arrows and underlines do not join words.
- One finger may now take 0.7 seconds over a tap, not 0.3, because pointing is slower than writing.
- A right click opens a menu on ink, pictures, the page, a page in the overview, and a note or folder. With the Pointer, holding a pen or finger still does the same on a page, and so does the pen's side button. In My files a held finger still chooses, as before.
- The right button never marks, whatever tool is in use. While typing, the browser's own menu stays, because it holds spelling and paste.
- The menu's own keys work too: Ctrl with X, C, V, D and A, and Delete.
- On the phone the lasso moved into More to make room. Nine buttons do not fit at 48 pixels, the smallest tap target.

**Page setup and a resting hand**, asked for by the owner, 29 December 2026
- Page setup sets lines, margin, size and which way up, for one page, those chosen, or all, as one step to undo. It is in More, the right-click menu, Layers and paper, and the pages view.
- Lines gained Standard, 7.1 mm, between Narrow (6.2) and Wide (8.9). The margin line now also goes with plain, grid and dotted paper. Page names stay single words such as `margin-standard`, so older notes need no change.
- A smaller size is refused where ink, a picture or a printed heading would end up past the edge. Pages made from a file keep the file's size. A page too long for the new size is made longer.
- With "all pages", the size changes only if a size was tapped, so a new margin does not also resize pages.
- Only the pen touching the page stops fingers that are moving it. The pen coming near does not: it is often held in the same hand, and comes and goes all through a pinch. Freezing at each of those made the page jump.
- If fingers began moving the page less than 0.6 seconds before the pen touched, they were the hand landing, and the page goes back. Otherwise it stays where it is.
- While the pen is near, and for 0.3 seconds after, one touch is taken for the hand and does nothing. A second finger makes both count, at any time.
- Where a hand may be resting, fingers must move 24 pixels before the page does, and not 12.
- Two fingers are a pinch wherever they land, also on something chosen.
- Two earlier tries went by the width of a touch and by how long the pen had been gone. Both spoiled pinching for the owner, so neither is used.
- More has "Copy a touch report". It copies where fingers touched, how wide, and what the app made of it. It holds nothing of the note, nor where the pen went, and goes nowhere unless it is pasted.
- More has "Ignore fingers while writing", for anyone who would rather the page never moved by touch. The Pointer still lets fingers move it.

**Word, Google Docs, slides and sheets**
- Dependencies: `mammoth` reads the words of a Word file, `docx` writes one, `@mozilla/readability` finds the article in a web page. The first two are fetched only when used.
- "Use the text" and "Word" need no Google. Only turning a file into pages does.
- The HTML that mammoth gives is parsed off screen and turned into our own paragraphs. It is never shown.
- A temporary copy in Drive is marked as ours and temporary, and deleted for good after use. One left behind by a crash goes at the next conversion, once an hour old. Nothing without that mark can be deleted.
- Send makes a new file every time, so "never replace a file changed since" always holds. The device's own downloads add the number.
- In a Word file or Google Doc, ink is a picture placed after the paragraph it starts beside. A page made from a file goes in whole, as a picture.
- Google's file chooser needs Google's own scripts. It runs in a frame, on a page from our server with its own rules, so the app's page still loads no script but its own. It needs an API key, `GOOGLE_PICKER_KEY`, which only the signed-in owner's browser is given.
- The security rules now also allow `docs.googleapis.com` and frames from our own site.

**Stretching a selection**, asked for by the owner, 29 December 2026
- Each side can be pulled by itself, anywhere along it. The far side stays put. Corners still keep the shape.
- The pen's thickness does not change when ink is stretched. A turned picture keeps square corners, so it is stretched along its own sides and not slanted.

**Web pages, and getting things in**
- The server only fetches. The article is found in the browser, off screen, where nothing in the page can run. This keeps a second copy of a browser's page reader off the server. `BUILD-SPEC.md` 10.6 had it on the server.
- The fetcher takes http and https on their usual ports only. It checks every address a name leads to, connects to that same address, and checks again at each redirect. It gives the page back as plain bytes, so it can never be shown as part of this site.
- Pictures are drawn again on the device and put in a Word file, which Google turns into pages. Nothing else from the page reaches Google but its words.
- What another app shares is kept on the device by the service worker before the app even opens. It leaves that list only once it has a place, or is thrown away.
- A link shared with no connection is finished later with no more questions, as pages after the last one.
- Copying ink also puts the word "Handwriting" on the device's clipboard, so that Ctrl+V means the ink and not a picture copied before it.

## Typing like Word (29 December, asked for by the owner)

- Words typed on one paper and then moved to another stayed where the first paper put them, and hung above the lines. Where words begin is now taken to the nearest printed line whenever a page is laid out. Notes already made are put right without being changed.
- On printed lines, letters stand a little above the line, up to 8 units (under 1 mm), so that an underline can be told from it.
- Sizes are true points, 72 to the inch on standard paper. The usual sizes are 10, 12.5 and 17.5. A size is kept with the words only when it is not the usual one for their style.
- A paragraph's lines are as tall as its largest words need, in whole printed lines on ruled paper. So spacing there is every line or every second line.
- Seven fonts were added under the SIL Open Font Licence: Carlito, Arimo, Tinos, Caladea, Gelasio, EB Garamond and Cousine. Microsoft's own fonts may not be handed out. All but EB Garamond are made to the same widths as Calibri, Arial, Times New Roman, Cambria, Georgia and Courier New, and a Word file names those. About 2 MB, kept with the app for use offline and loaded when first used.
- Sizes are set by rules in a style sheet the app builds, because the security rules stop words carrying their own styles.
- A right click on words opens the app's own menu. Shift with a right click opens the browser's, for spelling. The phone keeps its own, which also moves the ends of what is chosen.
- Left out for now: pasting with its formatting.
- Raised and lowered letters are 0.62 of the size, and stand where a browser puts them, so words do not move when typing ends.
- Up to eight steps in from the left, each about 5 mm. Tab and Shift+Tab, or Backspace at the start of a line. Numbered lists count for each step.
- Twelve highlighter colours for typed words, six soft and six bright. The button uses the last one chosen.

## Planners (29 December, asked for by the owner)

- Day, 5-day week, 7-day week, month and year. How one is set up is kept in the name of its paper, as `week5-6-17@2026-12-28`, so nothing about how notes are saved has changed. A day plan made before is still `day`, and is drawn exactly as it was.
- Hours run from any hour to any later one. Dates may be left off. Weeks begin on Monday.
- A page added after a dated one is the next day, week, month or year that the note has no page for. Set up for all pages, they count on from the page being shown.
- Changing the hours changes only what is printed. Ink stays where it was written.
- Typed words run across the page and not inside the boxes, so planners are best written on by hand. Events from Google Calendar are not printed on them.
- Except on the phone, the space just outside each corner of a selection turns it and shows arrows (`public/turn.svg`, our own drawing); the corner square still resizes. The square above the box stays, since a finger cannot hover. A finger near a corner still resizes.
- The pencils were drawn again (`BRUSH_VERSION` 3) after the owner said they did not look right: every speck had been either solid or bare. They are now up to five see-through coats, each narrower than the last and laid only where the pencil presses harder, over a fine grain fixed to the page. Our own design. Pencil lines made before keep their old look.
- Anything on a page can be moved in front of or behind anything else (asked for by the owner). An optional `z` on a stroke or picture holds a layer and a key between its two neighbours, so only what was moved changes and two devices can both do it. Without one the order is as before: pictures, highlighter, typed words, ink. A page's own PDF or photo is its paper, and always lowest.
- One step passes the next thing that touches it. Passing one of the hundreds of pen strokes elsewhere on the page would look like nothing had happened.
- New ink goes above anything brought to the front on its layer, so it is never drawn out of sight.
- Any colour can be mixed in a box by dragging (asked for by the owner), in place of the browser's own picker. It is the one place with colours running into each other: they are the choice itself, not decoration.
- Every drawing tool has an opacity, from 5% to 100% (asked for by the owner). A stroke keeps it only if it is not the tool's usual one: 45% for the highlighter, 12% for the shader and 100% for the rest, so ink drawn before looks the same. Changing tool goes back to the usual one. A single line crossing itself does not darken; a second line over it does, which is how shading builds up.

## Linked Google Doc (29 December, `BUILD-SPEC.md` 10.4)

- What both sides last agreed on is kept on the note as one short code for each paragraph, so it can be seen which side changed. It holds no words.
- Only words and the kind of paragraph go across. A changed paragraph is changed only where its letters differ, so bold, links and comments on the rest of it stay, on both sides.
- A checkbox is a typed ☐ or ☑ in the Doc. Google does not say whether a box in its own checklists is ticked.
- What comes from the Doc is saved as if from another device. Something typed here at the same moment is then kept beside it, and never replaced.
- Notes are synced before the Doc is read and again before it is written, so the other device never takes words in the Doc for new ones. Each write also moves an unseen mark (a named range) in the tab. It arrives with the words or not at all, so a write whose reply was lost is never guessed at. Going by which words matched was tried first, and could lose a new paragraph when the same edit had been made in both places.
- A paragraph changed on both sides becomes two paragraphs, one after the other, in both places. One deleted on one side and changed on the other stays.
- A tab emptied all at once does not empty the note. The person is told, and can put the words back or unlink. The same goes for a deleted tab. Suggested changes must be accepted or rejected first.
- It is checked when the note opens, after each sync while it is open (at most every 15 seconds), and when it is closed. A note that is not open is not checked.
- A new Doc has its one tab named Plainpage. In a Doc that has one already, the next is "Plainpage 2". A copy of a note, or one restored from a backup, is not linked.
- My files says when a device is not syncing (asked for by the owner), after the phone had never been connected and nothing had said so.

## Text width (30 December)

- Typed words were held to about 68 letters a line on every page (`BUILD-SPEC.md` 4), which is less than half of an A3 page. The owner asked for the choice: **Full page** or **Column**, in Page setup.
- New pages are Full page. One added after a page where Column was chosen is a column too.
- Pages from before keep their column until changed, because their lines would break in other places and leave underlines and circles beside the wrong words. A page's `textWidth` is empty until then.
- Page setup changes the width only when one of the two is tapped, so changing the lines or margin of all pages never moves words by surprise. A page whose words then need more room is made longer, in the same step for Undo.

## Small cards (30 December, `BUILD-SPEC.md` 10.6)

- A file the app cannot make pages of is kept whole and sits on a page as a card. The app says it cannot be drawn on. A file named as a PDF, photo or Office file that is not one inside is still refused as damaged.
- Anything that could be drawn on can be only a card instead. A web address can be a card with no connection, because nothing is fetched.
- A double tap opens a card, or one tap while reading on the phone. Files are handed to the phone's Share menu or saved with the downloads, never opened inside the app: a web page or drawing with scripts could reach the notes. Only `http` and `https` addresses are followed.
- In a sent PDF the card looks as it does on the page, and a web address can be tapped. In Word its name is a link under the picture.

## Capture (30 December, `BUILD-SPEC.md` 10.6)

- More, or a right click, then "Capture part of the page". The next loop drawn is not ink: the box around it becomes a picture of the page as it looks, typed words, ink and any PDF included. The page itself is not changed.
- It goes at the end of the note chosen: under what is on the last page if there is room at a readable size, or on a new page. It never covers anything.
- The picture keeps the page it came from in `url`, as `#/page/` and the page's id. Choosing the picture offers "Go to its page", which works on the other device too. It is a flat picture, so changing the source later does not change it.

## Add space (30 December, `BUILD-SPEC.md` 10.6)

- More, or a right click, then "Add space": blank margins of up to 200 mm on any side, for this page or all of them, or a blank page before or after this one. One step to undo.
- The margins are kept as `space` on the page, and its width and height include them. The paper's lines, a file behind it and typed words keep to the rest, so nothing on the page moves against anything else.
- Space on the left or above moves the ink, so each line is written again in its new place, as when it is moved with the lasso. A line drawn at the same time on another device that had not heard of it yet is not lost, but sits off by the width of the margin.
- Taking space away stops at whatever is drawn in it. A line at the edge may hang over by 2.7 mm, as it always could.
- A PDF sent from here has larger pages with the original where it was. What a printer trims off, outside the page, is covered in white.
- A page that is made wider or narrower now still fills the screen's width.

## Keep on this device, and when a stored file goes

- The switch belongs to one device and is not synced. The Surface keeps every note's files unless told not to. The phone keeps only those it is told to, and otherwise fetches a file when it is opened. Ink and typed words always stay.
- A file leaves a device only when every change there has been sent and Drive's own SHA-256 of its copy is the same as ours. Otherwise it stays, and the app says so.
- A file is needed while any page, placed picture or card uses it, for 30 days after its page or note went to Trash, and while the note it belongs to has not arrived. What pages were made from goes with them.
- One that nothing has needed for 7 days leaves by itself, so Undo still works meanwhile. Looked at no more than once an hour.
- Copies in Drive are never removed by the app. Another device may have work not yet sent that uses one, and this one cannot know. The owner can delete them in Drive.

## A newer version

- Looked for when a note is opened with a connection, for at most five Drive files. Compared with when the file was fetched, with a minute allowed for clocks that differ.
- It always becomes a new document, named with the date it was changed. The note being read is never altered. Each version is spoken of once.

## Pictures are made at once

`canvas.toBlob` waits for quiet moments in the browser. It was measured at 7 seconds for one page, against 20 ms usually, so Send could seem stuck. Where someone is waiting, `src/ink/encode.ts` uses `toDataURL`, which does not wait. Thumbnails and backups still use `toBlob`.

## Phase 7, 29 December 2026

The spec was read against the app. Four things were missing or not good enough.

- **Dim page** is one setting for each device. The paper, and any file behind the ink, is multiplied by one colour before the ink goes on, so ink stays dark. Only the page on screen is drawn that way. Nothing saved or sent is dimmed.
- **Sort by size** counts a note's files, plus 400 bytes for each stroke, which is near enough to compare by. A folder counts all it holds. A file used by two notes counts in both.
- **Backups saved to a file can hold the PDFs, photos and other files** that notes use, up to 1.5 GB, so one can be restored with nothing else. Each is checked against its fingerprint before anything is restored. Weekly ones in Drive do not, because those files are beside them in Drive already, and eight copies of each would fill it.
- **Backups were too slow.** Each page waited up to 0.2 s for the browser to be idle, and a backup starts again if the app is closed. The wait is now 0.02 s.
- The phone leaves the weekly backup to the Surface for three extra days. Drawing the PDFs would make it fetch every file.

Left out on purpose: **Read my handwriting**, the switch that reads a notebook by itself. The spec wants 90% of words right over 20 real pages first.
