# Sortcut extension — rules for working in this repo

Chrome MV3 extension that sorts an Instagram profile's reels, exports them,
and (Pro) transcribes them through Sortcut's backend. README.md explains how
everything works; this file is the rules. Where the two differ, this file wins.

## Rules that must not be broken

1. **The extension never builds its own requests to Instagram.** It reads only
   data Instagram has already loaded in the page: the JSON responses Instagram
   fetched for itself (read by the hooks in `page/interceptor.js`) and the JSON
   Instagram embeds in the page's HTML. No `doc_id`, no `query_hash`, no
   GraphQL or REST call of our own, and no paging on our own.

   Fetching a signed video or audio link that Instagram itself put in that
   data (`*.cdninstagram.com`, `*.fbcdn.net`) is allowed, once, on the user's
   click. That is the file Instagram's own player streams.

   **The one exception: the sorted grid.** The sorted grid's data has no
   playable video, so two buttons on its tiles, **grid Transcribe** and
   **grid Download**, may ask Instagram for that one reel's details at
   `GET /api/v1/media/<pk>/info/` (`lookupMedia` in `background.js`), and then
   fetch the signed link it returns. Only under all of these terms:
   - only when the user clicks that button on that one tile;
   - one reel per click: never in bulk, never for several tiles at once;
   - never ahead of time: no prefetching, no warming up on hover or render;
   - nothing from the reply is kept: no storage, no cache, no log of its
     contents.

   Nothing else may call this lookup or any other Instagram API. Every other
   feature, including Transcribe and Download on Instagram's own reel pages,
   uses only data already in the page.
2. **Loading is triggered only by scrolling,** as a user would. Keep the 900 ms
   delay between scrolls.
3. **Match data by shape, not by name.** Every field is read through a list of
   aliases. Instagram-specific names live in `lib/rules.js`; the few kept out
   of it on purpose (because remote rules must match the server's schema key
   for key) are commented where they're used.
4. **Sorting and exports never touch any server.** They run entirely in the
   browser. Only transcription goes through Sortcut's server, which holds the
   one Groq key and checks the plan. The only other Sortcut calls are the plan
   lookup (`/v1/me`, only when signed in, nothing about what's sorted) and the
   anonymous error report (only when the user clicks Send report). Downloads
   go from Instagram's video server straight to the user's disk; nothing goes
   to Sortcut.
5. **Read-only.** Never like, follow, comment, post, or send anything on
   Instagram. DMs and notifications are never read.

## Plans and Pro

- `isPro()` in `lib/auth.js` answers for every feature.
- Pro-only buttons that are new are **not shown at all** to Free or signed-out
  users.
- Anything that goes through Sortcut's server is checked for Pro **on the
  server**, on every request, whatever the extension shows.

## Prod and dev

- The repo is the **prod** build. `npm run build:dev` writes the dev copy to
  `dist/dev`; test there. New features ship behind a switch in `lib/config.js`
  that is off in the repo and on only in the dev build.
- Never weaken `scripts/release.js`'s checks. It must keep refusing to package
  anything that points at dev or has a dev-only switch on.
- Never change or remove the manifest `"key"`. It pins the extension ID to the
  Web Store's (Google sign-in depends on it); `npm run release` strips it from
  the zip only.
- Adding a permission or host to `manifest.json` needs the user's explicit
  OK: it can add an install warning and disable the extension for existing
  users until they accept.

## Tests and data

- `npm test` runs the whole suite (no dependencies). Run it after every change.
- Never commit real Instagram samples: they hold real accounts' data.
  `tests/fixtures/*-api-graphql-*.json` is git-ignored for that reason.
  Committed fixtures are synthetic.
