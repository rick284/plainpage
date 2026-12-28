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
- A second finger landing more than 100 ms after the first is ignored, and the line under way is kept.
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
