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
- `npm run check:browser`: drives the built ink page with simulated input. Build first. Needs Playwright.
- `npm run dev`: local page, without the service worker or the sign-in functions

## Where things are

- `spike/`: the Phase 0 test pages. Vite's root. To be replaced by the app in Phase 1.
- `src/ink`, `src/model`, `src/store`, `src/google`: code meant to be kept
- `netlify/lib/auth.ts`: all sign-in logic. The files in `netlify/functions` only connect it to Netlify.
