# Reel actions: Transcribe and Download on any reel (Pro) — design plan

Status: **plan agreed, v1 being built on dev.** Step 0 (are the links really
in the page?) was done on 2026-12-08: see §4. Your decisions are in §15.
Target: the dev build (`npm run build:dev` → `dist/dev`), behind the
`REEL_ACTIONS` switch. Prod, the release zip and the manifest `key` are
untouched. Sorting behaviour does not change.

## 1. What we're building

Two buttons, **Transcribe** and **Download**, on a reel the user is watching:
not only on tiles in our sorted grid, but on Instagram's own reel views,
including a shared link opened directly (`instagram.com/reel/<code>/`, or
`/p/<code>/` when the post is a reel or video).

- Shown **only** when the signed-in Sortcut account is Pro. Free and signed-out
  users see nothing: no button, no greyed button, no upsell.
- Transcribe uses the existing `/v1/transcriptions` flow and quota. The server
  checks Pro on every request, as it does today.
- Download stays in the extension: the file goes from Instagram's video server
  straight to the user's disk. Nothing goes to Sortcut.
- Our own sorted grid's tiles get **Download** next to their existing
  Transcribe (§7).

### Summary

v1 covers the **single reel page** (`/reel/<code>/`), **`/p/` pages that are a
reel or a single video**, both of those when opened as a **pop-up** over a
profile or grid, the **Reels tab viewer** (`/reels/<code>/`), and **Download on
sorted-grid tiles**. The home feed and carousel video slides wait for v2. The
buttons sit at the **bottom-right corner of the video**, clear of Instagram's
own controls. Download saves the **full video with sound** (the best rendition
Instagram gave the page), with an ordinary page download (**no `downloads`
permission**), named `<username>-<code>.mp4`. On Instagram's pages the links
come only from what Instagram already loaded: the responses the interceptor
already reads, plus the JSON embedded in the HTML on a direct link. No backend
change is needed for v1 itself; one small optional change (§8) records where
transcriptions start, on dev only.

## 2. Our rules

`CLAUDE.md` holds them. The ones that shape this feature:

1. The extension never builds its own requests to Instagram; it reads only
   data Instagram has already loaded in the page.
2. **One exception, the sorted grid:** grid Transcribe and grid Download may
   call `GET /api/v1/media/<pk>/info/` for one reel, only when the user clicks
   that tile's button, never in bulk or ahead of time, keeping nothing from the
   reply.
3. Fetching a signed video/audio link that Instagram itself put in the page's
   data is allowed, once, on a click. It's the file Instagram's own player is
   streaming; we don't build the link, add ids or call an API.
4. Only transcription leaves the machine, through Sortcut's server, which
   checks the plan. Downloads never touch Sortcut.
5. Read-only: never like, follow, comment or post.

## 3. Where the video and audio come from

### What we capture today

`page/interceptor.js` wraps `fetch` and `XMLHttpRequest` in the page and reads
every JSON response under `/api/` or any `graphql` path. `lib/extract.js` finds
posts in them by shape and keeps, per post, `code`, `pk`, `owner`, `videoUrl`
(the **smallest** rendition from `video_versions`) and `durationSec`. But
`handleValues` stops at once unless the page is a profile's Reels tab
(`reelsTabOwner(location.href)`), so **off the Reels tab nothing is kept today**.

### What we add: a small "reels on this page" memory

A new, separate path in the page scripts, next to (not inside) sorting:

- **Same hook, second reader.** The interceptor already sees every Instagram
  JSON response. On the pages in §5, each response is also passed to a
  `noteReelMedia` step that finds video posts by shape and keeps, for each,
  `{ code, pk, owner, renditions[], dashManifest, hasAudio, durationSec }`.
- **Embedded page data.** On a direct link the reel arrives inside the HTML,
  not as a network response: Instagram embeds it in
  `<script type="application/json">` blocks. After `DOMContentLoaded`, and when
  one is added, the same step reads the blocks that mention a reel code (no
  request; it's already in the page), with the interceptor's size cap.
- **Bounded and local.** At most ~200 entries, oldest dropped first; gone on a
  full page load. Never stored, never sent anywhere. DMs and notifications are
  skipped by the existing `skipKeys` rule.
- **Keyed by the reel code.** The code in the address picks the entry.

Sorting's buffer, paging and counters are untouched: the new memory is a
different variable, filled by a different function, and the Reels-tab-only
early return in `handleValues` stays where it is for sorting.

### Where the field names live

`video_versions` and its `url`/`width`/`height` are already in `lib/rules.js`.
`video_dash_manifest` and `has_audio` are **built into the reel-media code**
(decision 3), each looked up through a short alias list. They stay out of
`lib/rules.js` because `lib/remote-rules.js` requires the server's rules to
have exactly the build's keys: a new key would make v1.0.0 refuse any future
rules that include it, and this build refuse any that don't. `is_private` is
already handled the same way.

### Which file each button uses

- **Download:** the **largest** rendition in `video_versions` (by width ×
  height). It is a complete MP4 with picture and sound (checked, §4).
- **Transcribe:** the audio-only track from `video_dash_manifest` (the worker's
  existing `audioTrackOf`), else the **smallest** `video_versions` rendition, as
  today. Same 24 MB check before upload.

## 4. What the check found (2026-12-08, dev build, logged in)

Read-only probe on real pages of a public account, reporting only which
fields were present. The dev build's debug capture supplied the responses.

| Page | Links present | Where they arrived |
|---|---|---|
| `/reel/<code>/`, opened directly | Yes | Embedded JSON in the HTML |
| `/p/<code>/` for a reel, opened directly | Yes | Embedded JSON |
| Pop-up from a profile's **Reels tab** (grid data has no links) | Yes | An `/api/graphql` response the interceptor already reads |
| Pop-up from a profile's **main grid** | Yes | An `/api/graphql` response |
| `/reels/<code>/` opened directly, then 10 swipes | 10 of 10, all different reels | First two in embedded JSON; the rest in `/api/graphql` and `/graphql/query` responses |
| Carousel posts with video slides | Links on each video slide (13 of 13), none on the post itself | Embedded JSON |
| Photo post | None (as expected) | — |

Every reel had 3 `video_versions` (largest 720×1280), a `video_dash_manifest`
with an audio track, and `has_audio: true`; every file was on `*.fbcdn.net`,
which the manifest already covers.

- **Fetching the file from the page works.** The page could fetch and read both
  the largest video and the audio track (HTTP 200). A content script fetches
  with the page's origin, so Download needs no worker fallback and no new
  permission.
- **The largest rendition has sound.** Its MP4 header lists a video and a sound
  track (1.9–3.3 MB per reel). The audio-only track lists a sound track only
  (~0.15 MB).
- **The on-screen `<video>` can't be used as a source**: its `src` is a `blob:`
  stream, not a file. The data is the only route.

What this changes in the design:

1. **A reel opened from a profile's main grid gets `/p/` in the address, not
   `/reel/`.** So `/p/<code>/` is treated as a possible reel: the buttons appear
   when the data says it's a video (`media_type` 2, or `video_versions`
   present), never from the address alone.
2. **`has_audio` can be `null`** (it was on every carousel). Only `false`
   disables Transcribe; `null` or missing means unknown, and Transcribe stays
   on.
3. **Carousel video slides carry their own links**, so v2 carousel support is
   about knowing which slide is showing, not about getting data.

Not covered by the check: a plain (non-reel) video post (the account had
none), a reel with no sound, an expired link, the home feed (v2). The test
plan (§12) covers the first three on dev.

## 5. Where the buttons appear

| Surface | v1? | Why |
|---|---|---|
| Single reel page `/reel/<code>/` (direct link or in-app) | **Yes** | The main ask; address gives the code; data is in the page |
| `/p/<code>/` that is a reel or a single video (direct, or the pop-up from a main grid) | **Yes** | Decided by the data, not the address (§4) |
| `/p/<code>/` carousel with a video slide | **No** (no buttons) | Which slide is showing comes only from the page structure; v2 |
| `/p/<code>/` photo post | Never | Nothing to transcribe or download |
| Reel/post opened as a pop-up over a profile, grid or explore | **Yes** | Address changes to `/reel/` or `/p/`; same handling |
| Reels tab viewer `/reels/<code>/` | **Yes** | Address tracks the current reel; data comes from responses we already see |
| Our own sorted grid | **Download added** next to the existing Transcribe | Uses the grid exception (§7) |
| Home feed | **No, v2** | Address doesn't change, several videos on screen; the hardest to keep working when Instagram changes its layout |
| Stories, DMs, Live | Never | Out of scope; DMs are never read |

**What it looks like.** Two buttons stacked at the **top-right corner of the
current reel's video**, Transcribe on top and Download below (changed from a
bottom-right pill, 2026-12-08), in exactly the sorted grid's tile-button look
(the same CSS, shared): white circles, the brand gradient on hover. Icons only
by default; the hovered (or keyboard-focused) button opens to show its name.
Where there's hover there's no browser tooltip on top of that; on touch
screens the name is the tooltip and the accessible label, and the targets grow
to 40 px. The spot is checked with room for the opened name, so not even a
hover covers Instagram's own controls; if anything clickable is there, the
buttons move down, then left, then just outside the video (§9). While a job
runs the Transcribe icon spins and its name shows the same steps as the grid (Downloading reel…, Uploading…, Transcribing…); the result opens in
the same transcript card (Copy text, Download .txt, Show original script).

## 6. Only for Pro

- On each of the pages above, the content script asks the worker `isPro` (the
  message the Similar accounts button already uses). Only `pro: true` draws the
  pill. Signed out, Free, a worker that doesn't answer: nothing is drawn.
- It asks again when the plan may have changed (sign-in, sign-out, plan load)
  and on each move to a new reel, using the worker's existing 60-second
  `/v1/me` cache, so no extra traffic.
- **Transcribe**: the server is the real gate. Every request goes to
  `/v1/transcriptions`, which answers `not_pro` for anyone not on Pro, whatever
  the extension thinks. If that happens (plan lapsed, or the 24-hour offline
  grace in `isPro()` was still showing Pro), the pill is removed and the
  existing Upgrade dialog opens.
- **Download** never touches our server, so its Pro check is in the extension
  only (decision: accepted). The grid's Download button is likewise shown only
  to Pro, and the worker checks `isPro()` again before its lookup.

## 7. Download

**What's saved.** The full reel, picture and sound, at the best quality
Instagram gave the page (the largest `video_versions` rendition). No audio-only
option in v1 (decision 1).

**How, without the `downloads` permission.** The `downloads` permission adds a
new install warning ("Manage your downloads"), and an update that adds a
warning disables the extension for existing users until they accept it. We
don't need it:

1. The content script fetches the signed link (no cookies) and builds a Blob.
   The check (§4) showed this fetch is allowed from the page's origin.
2. It saves it the way our CSV/JSON/Excel exports already do (`download()` in
   `content.js`): an `<a download="…">` on a blob link, clicked, then revoked.
   This honours the file name and the user's "ask where to save" setting.

Before fetching, the link is checked to be HTTPS on `*.cdninstagram.com` or
`*.fbcdn.net` (the same rule as the worker's `onAllowedCdn`). No size cap
(the file never reaches our server); a guard at ~300 MB stops a runaway file
from filling the tab's memory.

**On Instagram's pages** the link comes from the reel memory (§3). No Instagram
request.

**On sorted-grid tiles** (decision 2) the grid's data has no video link, so:

1. Click **Download** on one tile → the content script asks the worker
   `downloadLink` for that one reel (`{ code, pk }`).
2. The worker checks sign-in and `isPro()`, then calls the existing
   `lookupMedia(pk)`: the same per-reel lookup grid Transcribe uses, under the
   same exception (one reel, on this click only, nothing kept).
3. It returns the **largest** rendition's link to the page and forgets it.
   (`lookupMedia` gains a `largest` field next to the `video` it already
   returns; grid Transcribe keeps using `video`, unchanged.)
4. The content script fetches and saves it as above.

Never in bulk (one button, one reel), never ahead of time (nothing on render or
hover), nothing stored. A second click does a fresh lookup. Errors use the
lookup's existing wording ("Instagram refused the lookup. Make sure you're
logged in.", rate limiting, and so on).

**File name.** `<username>-<code>.mp4`, e.g. `natgeo-C8xYz12AbCd.mp4`, in the
same style as the exports (`<username>-sorted.csv`). Username and code are
reduced to letters, digits, `.`, `_` and `-`. No owner known: `reel-<code>.mp4`.

## 8. Transcribe

- Same message to the worker (`transcribe`) and the same `run()`: sign-in check,
  Pro check, `POST /v1/transcriptions { reelCode }`, cached result if any, else
  upload to the presigned link, `/submit`, poll. Quota, refunds, the 3-at-once
  limit and the hourly limit all work as today.
- The difference: the post handed to the worker carries the links the page
  already has (`audio`, `video`), marked as coming from the page. For those
  posts the worker **skips `lookupMedia` entirely**: audio track if there is
  one, else the smallest video. A post from the sorted grid still goes through
  today's `findMedia`, unchanged.
- The worker checks every link handed to it with the existing `onAllowedCdn`
  (HTTPS, `*.cdninstagram.com` / `*.fbcdn.net` only), so a page can't point it
  anywhere else.
- `has_audio: false` → the Transcribe button is shown disabled with "This reel
  has no sound", and nothing is sent. `null` or missing → enabled (§4).

**Backend change for v1 itself: none.** `/v1/transcriptions` takes only
`reelCode`, checks the plan and quota itself, caches by code, and doesn't care
where the click came from. To confirm on dev: it doesn't assume the reel came
from a sort, and a reel someone already transcribed comes back free.

**Usage numbers (optional, dev only — decision 5).** To see how many
transcriptions start from reel pages versus the grid:

- **Extension:** with `REEL_ACTIONS` on, `POST /v1/transcriptions` also sends
  `source`: `"grid"` (sorted-grid tile) or `"reel_page"` (any Instagram reel
  view). With the switch off (prod), the body is unchanged.
- **Backend (dev stage first):** accept an optional `source`, allow only those
  two values (anything else → ignored), store it on the job record, and count
  it in whatever admin query reports usage. Absent means an older build
  (`"grid"`). It must not affect plan, quota or caching.
- **Order:** deploy the backend change to dev before turning `source` on in the
  dev build, in case the dev API rejects unknown fields. Prod only when this
  feature goes to prod.
- Downloads are never counted: they never reach our server, by design.

## 9. Staying working when Instagram changes its layout

The design leans on the three things Instagram changes least, and uses the page
structure only for "where to draw":

1. **The address** says which reel is current (`/reel/`, `/p/`, `/reels/` +
   code). Watched through `popstate` plus a check whenever the page changes
   (Instagram changes the address without a reload).
2. **The data** comes from responses and embedded JSON, matched by shape with
   alias lists, exactly like sorting. Class names are never read.
3. **The `<video>` element** is standard HTML. The current reel's video is the
   largest visible `<video>` on screen.

Drawing:

- The pill lives in **our own element with a closed shadow root**, attached to
  `<html>`, not inside Instagram's React tree, so a re-render can't delete it
  and Instagram's styles can't reach it (the Similar accounts panel already
  works this way).
- It is placed with `position: fixed` at the video's **bottom-right** corner
  (`getBoundingClientRect`), updated on scroll, resize and swipe.
- **Clear of Instagram's controls:** before placing, it looks at what's under
  the spot (`document.elementsFromPoint` on the pill's corners and centre,
  ignoring our own element) and, if anything clickable is there (`button`,
  `a`, `[role="button"]`, or anything with a pointer cursor), moves up past it,
  then left, until nothing clickable is covered, staying inside the video. The
  mute button is found that way, by what it is, not by its class name. If no
  clear spot exists, the pill sits just outside the video's right edge.
- Hides when the reel is off screen. If no video is found, a fixed spot at the
  bottom-right of the window.

If Instagram changes things anyway:

- **Data shape changed** → the reel isn't in the memory → buttons show "Loading
  reel…" then the not-found message (§10); sorting is unaffected because it's a
  separate reader.
- **Address scheme changed** → no pill at all. That is a quiet failure, so the
  health log gets one `reelActions` line per page load (counts only: pages
  seen, reels found, no codes or names) to spot it.
- Fixed by a new build. Remote rules can fix `video_versions` and the
  post-matching rules, not the two built-in names (§3).

## 10. Error cases

| Case | What the user sees | Notes |
|---|---|---|
| Not signed in to Sortcut | No buttons | Pro-only. If the session expires between drawing and clicking, the existing "Sign in to transcribe" dialog opens and the job carries on after sign-in. Download on a reel page needs no session |
| Signed in, not Pro | No buttons | If the server says `not_pro` on a click: pill removed, Upgrade dialog |
| Quota used up | Red card: "You've used all your transcriptions for this period. They reset when your plan renews." | Existing `quota_exhausted` text. Download still works |
| Video not loaded yet | Buttons drawn but disabled, "Loading reel…"; enabled the moment the data arrives. After ~8 s with nothing: "Couldn't find this reel's video on the page. Reload the page and try again." | We never fetch it ourselves; waiting on Instagram is the only option |
| Link expired (tab open for hours) | "Instagram's video server refused the download (HTTP 403). Reload Instagram and try again." | Existing message; same for Download |
| Reel too big (24 MB) for Transcribe | "This reel can't be transcribed — it's about N MB, over our current 24 MB limit. No credit was used." | Rare: the audio track is well under 1 MB. Checked before upload. Download has no 24 MB limit |
| Groq busy / Sortcut busy | "Sortcut is busy — try again in a minute." (429), or the job's own failure text, with "Your credit was returned." when refunded | Existing `errorText` / `failedText` |
| 3 running already / hourly limit | Existing `too_many_running` / `hourly_limit` text | |
| No speech | "No speech was detected in this reel. No credit was used." | Existing |
| `has_audio: false` | Transcribe disabled, "This reel has no sound" | Download still works. `null` = unknown, Transcribe on |
| Carousel / photo | No buttons | v1 |
| Grid Download: lookup refused / rate limited | The lookup's existing messages ("Instagram refused the lookup. Make sure you're logged in.", "Instagram is rate limiting. Wait a minute and try again.") | Same as grid Transcribe |
| Download failed mid-way | "Couldn't save this reel. Check your connection and try again." | Nothing partial is saved |
| Worker unavailable (extension reloaded) | "Extension worker unavailable — reload the extension." | Existing |

Errors use the same red card as the grid and are saved for the popup
(`transcribeStatus`) like today's.

## 11. Dev only

- A switch `REEL_ACTIONS` in `lib/config.js`, **`false` in the repo** (the prod
  build). `scripts/build-dev.js` turns it on in `dist/dev`.
- `scripts/release.js` additionally refuses to package with it on. Its
  existing checks stay as they are.
- With it off, the new code doesn't run at all: no reel memory, no extra
  reader, no `isPro` call on reel pages, no grid Download button, no `source`
  field. So prod and the 1.0.0 zip are untouched even after this is merged.
- Manifest unchanged: no new permission, no new host, `key` untouched.

## 12. Test plan (on dev)

**Automated (`npm test`)**, synthetic fixtures only:

- Reel-media reader on new fixtures: single-reel embedded JSON, a Reels viewer
  page, a `/p/` reel, a `/p/` plain video, a carousel, a photo, a feed page, a
  DM-shaped body (must be ignored); `has_audio` true / false / null / missing.
- Reel memory: keyed by code, capped at 200; nothing added to sorting's buffer;
  sorting fixtures' expected output unchanged.
- Address → current reel, for every URL form, incl. `?igsh=` share links; `/p/`
  shows buttons only when the data says video.
- Button visibility: signed out / Free / Pro / worker silent → only Pro draws;
  switch off → nothing at all.
- Worker: a page-sourced post never calls `/api/v1/media/…/info/` (the stub
  network fails the test if it does); off-CDN links refused; audio → video
  fallback; 24 MB check before upload; `not_pro`, `quota_exhausted`, 429,
  refunded failure.
- Grid Download: one lookup per click, none on render; Free refused; nothing
  stored; largest rendition returned; grid Transcribe unchanged.
- File name sanitising. `release.js` refuses with `REEL_ACTIONS` on.

**By hand on dev**, each with a Pro and a Free test account:

| # | Check |
|---|---|
| 1 | Shared link in a new tab → buttons appear; Download saves `<user>-<code>.mp4` that plays with sound |
| 2 | Same link, Free account → no buttons anywhere; signed out → none |
| 3 | Reel opened from a profile's Reels tab and from its main grid (`/p/` address) → buttons; close it → gone |
| 4 | `/reels/`: swipe 10 reels, buttons follow each; Transcribe reel 3, keep swiping, card opens with reel 3's text |
| 5 | Transcribe → card; second click on the same reel → instant, no extra credit |
| 6 | Pill never covers the mute button or any other Instagram control, in the reel page, pop-up and viewer |
| 7 | Quota exhausted (set on the dev backend) → quota message; Download still works |
| 8 | >24 MB with no audio track (or `MAX_BYTES` lowered in dist/dev) → too-big message, no credit used |
| 9 | Groq busy / 429 (dev backend toggle, or force the error code) → busy message |
| 10 | Plan lapses while buttons are showing → click → Upgrade dialog, pill gone |
| 11 | Link expired (or edited) → reload message |
| 12 | A plain (non-reel) video post, a reel with no sound, a carousel, a photo, the home feed |
| 13 | Sorted grid: Download on one tile saves the file; Network tab shows one lookup per click and none before |
| 14 | Network tab: no request to `instagram.com/api/…` from the extension on any reel page |
| 15 | Light and dark Instagram, narrow window, full screen |
| 16 | Regression: sort a Reels tab (Free 50, Pro 100), export CSV/Excel, grid Transcribe — all as before |
| 17 | Prod build (repo folder) on the same pages → no buttons, no new behaviour |

## 13. Store listing and privacy answers

Only when this goes to prod; nothing changes for the dev build.

- **Description**: add "download reels" to the summary and a line in the long
  description (e.g. "Pro: transcribe or download any reel you're watching").
- **Single purpose**: describe it as one thing, "research tool for Instagram
  reels" (sort, transcribe, export, download).
- **Permissions justification**: unchanged; no new permission or host. No new
  install warning.
- **Privacy practices / data use**: no new category. Downloads never leave the
  device. Transcription already discloses that the reel's audio is sent to
  Sortcut and Groq and deleted after processing; the same holds wherever the
  click came from. If the `source` field ships, the privacy policy can say we
  record which button started a transcription.
- **Web Store risk** of a Download button: accepted (decision, 2026-12-07).
- **Screenshots**: one new screenshot of the pill on a reel page.

## 14. Time estimate

Working days, one developer, including tests. Step 0 is done.

| Piece | Days |
|---|---|
| Reel memory: second reader in the interceptor, embedded-JSON reader, built-in names, cap | 1.5 |
| Address watching, "current reel", `/p/` decided by data, Pro check on reel pages | 1 |
| The pill: shadow root, bottom-right placement clear of Instagram's controls, viewer swiping, themes | 2–2.5 |
| Download on reel pages, file name | 0.5–1 |
| Download on sorted-grid tiles (worker `downloadLink`, button) | 0.5–1 |
| Transcribe from page data in the worker, no lookup; `has_audio` | 0.5–1 |
| `source` field in the extension (backend change is separate) | 0.25 |
| Dev switch in config, build-dev, release refusal | 0.5 |
| Automated tests and fixtures | 1.5 |
| Manual test pass on dev, fixes | 1–2 |
| **Total for v1** | **9–12** |
| Backend `source` field (dev stage) | +0.5 |
| Home feed (v2) | +2–3 |
| Carousel video slides (v2) | +1–2 |
| Store listing and privacy text, at prod time | 0.5 |

## 15. Decisions

| # | Question | Decision (date) |
|---|---|---|
| 1 | Keep grid Transcribe's Instagram lookup? | Keep, as the one exception; README and CLAUDE.md say so (2026-12-07) |
| 2 | Web Store risk of Download | Accepted (2026-12-07) |
| 3 | Download's Pro check only in the extension | Fine (2026-12-07) |
| 4 | Audio-only download | Not in v1 (2026-12-08) |
| 5 | Download on sorted-grid tiles | Yes, through the same per-reel lookup, one tile per click, never in bulk or ahead of time, nothing stored (2026-12-08) |
| 6 | `video_dash_manifest` / `has_audio` in remote rules | No: built into the extension for now (2026-12-08) |
| 7 | Button position | Video's top-right corner, stacked, in the grid tile buttons' look, icons only, the name opening on hover; never covering Instagram's controls, even while hovered (2026-12-08, was bottom-right) |
| 8 | Usage numbers by entry point | Yes: optional `source` field, backend change on dev only (2026-12-08) |
| 9 | CLAUDE.md | Created from README's rules with the stricter wording; the grid exception covers grid Transcribe and grid Download (2026-12-08) |
