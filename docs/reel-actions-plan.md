# Reel actions: Transcribe and Download on any reel (Pro) — design plan

Status: **plan only, nothing built.** Target: the dev build (`npm run build:dev`
→ `dist/dev`). Prod, the release zip and the manifest `key` are untouched.
Sorting behaviour does not change.

## 1. What we're building

Two buttons, **Transcribe** and **Download**, on a reel the user is watching:
not only on tiles in our sorted grid, but on Instagram's own reel views,
including a shared link opened directly (`instagram.com/reel/<code>/`, or
`/p/<code>/` when the post is a video).

- Shown **only** when the signed-in Sortcut account is Pro. Free and signed-out
  users see nothing: no button, no greyed button, no upsell.
- Transcribe uses the existing `/v1/transcriptions` flow and quota. The server
  checks Pro on every request, as it does today.
- Download stays in the extension: the file goes from Instagram's video server
  straight to the user's disk. Nothing goes to Sortcut.

### Recommendation in one paragraph

Ship v1 on the **single reel page** (`/reel/<code>/`), **single-video posts**
(`/p/<code>/`), the same two opened as a pop-up over a profile or grid, and the
**Reels tab viewer** (`/reels/<code>/`). Leave the **home feed** for v2. Download
the **full video with sound** (the best rendition Instagram already gave the
page), save it with an ordinary page download (**no `downloads` permission**),
named `<username>-<code>.mp4`. Read the video and audio links only from what
Instagram already loaded: the network responses we already intercept, plus the
JSON Instagram embeds in the page's HTML on a direct link. **No backend change
is needed** for v1. Build it behind a dev-only switch. Estimate: **8–11 working
days**, after a half-day check that the data really is on each page (§11).

## 2. Our rules, and one conflict to settle first

There is no `CLAUDE.md` in the repo (or `BUILD_SPEC.md`, which the
interceptor's header refers to). The rules this plan follows are the ones in
your request plus README's "Rules that must not be broken":

1. The extension never builds its own requests to Instagram; it only reads data
   Instagram has already loaded in the page.
2. Loading is triggered only by the user (scrolling, opening a reel); we never
   page through anything ourselves.
3. Data is matched by shape, not by name.
4. Only transcription leaves the machine, through Sortcut's server, which holds
   the Groq key and checks the plan.
5. Read-only: never like, follow, comment or post.

**The conflict.** Today's Transcribe on the sorted grid does build one request
of its own: `GET /api/v1/media/<pk>/info/` (`background.js`, `lookupMedia`),
because grid responses carry no playable video. README allows this as Rule 1's
one exception. Your brief says *never*. This plan's new buttons make **no**
such lookup: everything comes from data already in the page. The existing grid
Transcribe is left exactly as it is (it is sorting-adjacent and you asked for no
change there). Whether to remove that exception later is open question 1.

One thing no design can avoid: to save or transcribe a reel, its file has to be
fetched from Instagram's video server (`*.cdninstagram.com`, `*.fbcdn.net`) using
the signed link Instagram itself handed the page. That is the same file
Instagram's own player is streaming. We don't construct the link, add ids or
call Instagram's API; we only fetch the link we were given, once, on a click.

## 3. Where the video and audio come from

### What we capture today

`page/interceptor.js` wraps `fetch` and `XMLHttpRequest` in the page and reads
every JSON response under `/api/` or any `graphql` path. `lib/extract.js` finds
posts in them by shape and keeps, per post, `code`, `pk`, `owner`, `videoUrl`
(the **smallest** rendition from `video_versions`) and `durationSec`. But
`handleValues` stops at once unless the page is a profile's Reels tab
(`reelsTabOwner(location.href)`), so **off the Reels tab nothing is kept today**.

The local samples show what Instagram's full media objects carry: the profile
grid sample has `video_versions`, `video_dash_manifest` and `has_audio` on every
video post; the Reels tab grid sample has none of them (which is why the grid
Transcribe needs its lookup). The single reel page, the Reels viewer and the
feed all use the full media object, so the links should be there. §11 step 0
confirms this on real pages before any other work.

### What we add: a small "reels on this page" memory

A new, separate path in the page scripts, next to (not inside) sorting:

- **Same hook, second reader.** The interceptor already sees every Instagram
  JSON response. On the pages in §4, each response is also passed to a
  `noteReelMedia` step that runs the existing extractor and keeps, for each
  video post, `{ code, pk, owner, renditions[], dashManifest, hasAudio,
  durationSec, seenAt }`.
- **Embedded page data.** On a direct link (a fresh tab on `/reel/<code>/`)
  the reel usually arrives inside the HTML, not as a network response:
  Instagram embeds it in `<script type="application/json">` blocks. After
  `DOMContentLoaded`, and again when one is added, the same step reads those
  blocks' text (no request; it's already in the page), through the same
  unwrapping and size cap the interceptor uses.
- **Bounded and local.** At most ~200 entries, oldest dropped first; cleared on
  a full page load. Never stored, never sent anywhere. DMs and notifications
  are skipped by the existing `skipKeys` rule.
- **Keyed by the reel code.** The code in the address bar picks the entry.

Sorting's buffer, paging and counters are untouched: the new memory is a
different variable, filled by a different function, and the Reels-tab-only
early return in `handleValues` stays where it is for sorting.

### Where the field names live

`video_versions` and its `url`/`width`/`height` are already in `lib/rules.js`.
`video_dash_manifest` and `has_audio` are not, and adding them there would break
remote rules: `lib/remote-rules.js` requires the server's rules to have
**exactly** the build's keys, so a new key makes v1.0.0 refuse any future rules
that include it, and makes this build refuse any that don't. The interceptor
already has a precedent (`is_private`, kept out of the rules for the same
reason). v1 does the same: the two names are constants in the new reel-media
code, each looked up through a short alias list. Moving them into the rules
needs a coordinated schema change on both sides (open question 6).

### Per page

| Page | Where the reel's data arrives | Which reel is "current" |
|---|---|---|
| `/reel/<code>/`, direct link | Embedded JSON in the HTML | The code in the address |
| `/reel/<code>/` or `/p/<code>/`, opened from inside Instagram (incl. as a pop-up over a profile or grid) | A network response we already intercept | The code in the address |
| `/reels/<code>/` (Reels tab viewer) | First reel: embedded JSON or a response; later ones: the responses Instagram fetches as you swipe | Instagram updates the address to each reel's code as you swipe |
| Home feed `/` | Feed responses | Address doesn't change; would have to tie each `<video>` to its post through the page structure (§4) |

### Which file each button uses

- **Download:** the **largest** rendition in `video_versions` (by width ×
  height). These are complete MP4s with picture and sound.
- **Transcribe:** the audio-only track from `video_dash_manifest` (the
  worker's existing `audioTrackOf` — usually 1–3 MB), else the **smallest**
  `video_versions` rendition, as today. Same 24 MB check before upload.

## 4. Where the buttons appear

| Surface | v1? | Why |
|---|---|---|
| Single reel page `/reel/<code>/` (direct link or in-app) | **Yes** | The main ask; address gives the code; data is in the page |
| `/p/<code>/` single-video post | **Yes** | Same as above |
| `/p/<code>/` carousel with a video slide | **No** (no buttons) | Which slide is showing comes only from the page structure; v2 |
| `/p/<code>/` photo post | Never | Nothing to transcribe or download |
| Reel/post opened as a pop-up over a profile, grid or explore | **Yes** | Address changes to `/reel/` or `/p/`; same handling |
| Reels tab viewer `/reels/<code>/` | **Yes** | Address tracks the current reel; data comes from responses we already see |
| Home feed | **No, v2** | Address doesn't change, several videos on screen; the hardest to keep working when Instagram changes its layout |
| Stories, DMs, Live | Never | Out of scope; DMs are never read |
| Our own sorted grid | Unchanged | Keeps its existing Transcribe button and flow; no Download added in v1 (open question 5) |

**What it looks like.** A small pill of two buttons, "Transcribe" and
"Download", sitting over the top-right corner of the current reel's video, in
our own tokens (`lib/tokens.css`) so it matches the transcript cards and
dialogs. While a job runs the Transcribe button shows the same steps as the
grid (Downloading reel…, Uploading…, Transcribing…); the result opens in the
same transcript card (Copy text, Download .txt, Show original script). Download
shows "Saving…" then returns to idle.

## 5. Only for Pro

- On each of the pages above, the content script asks the worker `isPro` (the
  message the Similar accounts button already uses). Only `pro: true` draws the
  pill. Signed out, Free, a worker that doesn't answer: nothing is drawn.
- It asks again when the plan may have changed (sign-in, sign-out, plan load)
  and on each move to a new reel, using the
  worker's existing 60-second `/v1/me` cache, so no extra traffic.
- **Transcribe**: the server is the real gate. Every request goes to
  `/v1/transcriptions`, which answers `not_pro` for anyone not on Pro, whatever
  the extension thinks. If that happens (plan lapsed, or the 24-hour offline
  grace in `isPro()` was still showing Pro), the pill is removed and the
  existing Upgrade dialog opens.
- **Download** never touches our server, so its Pro check is in the extension
  only. Someone who edits the extension could get Download without Pro. Making
  the server approve each download would mean a Sortcut call per download for
  a file that never reaches us; v1 doesn't, unless you want it (open question 3).

## 6. Download

**What's saved.** The full reel, picture and sound, at the best quality
Instagram gave the page (the largest `video_versions` rendition). Not audio
only: an audio-only option is cheap to add later from the same manifest
(open question 4).

**How, without the `downloads` permission.** The `downloads` permission adds a
new install warning ("Manage your downloads"), and an update that adds a
warning disables the extension for existing users until they accept it, on top
of a closer Web Store review. We don't need it:

1. The content script fetches the signed link (no cookies) and builds a Blob.
2. It saves it the way our CSV/JSON/Excel exports already do (`download()` in
   `content.js`): an `<a download="…">` on a blob link, clicked, then revoked.
   This honours the file name and the user's "ask where to save" setting.

If Instagram's video server doesn't allow the content script's fetch (the §11
step 0 check), the fallback is: the worker fetches it (its `host_permissions`
already cover the CDN) and passes the bytes to the page in chunks over a
message port, and step 2 is the same. Still no new permission.

No size cap on Download (it never goes to our server); a guard at ~300 MB stops
a runaway file from filling the tab's memory.

**File name.** `<username>-<code>.mp4`, e.g. `natgeo-C8xYz12AbCd.mp4`, in the
same style as the exports (`<username>-sorted.csv`). Username and code are
reduced to letters, digits, `.`, `_` and `-`. No owner known: `reel-<code>.mp4`.

## 7. Transcribe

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
  has no sound", and nothing is sent.

**Backend change: none needed for v1.** `/v1/transcriptions` takes only
`reelCode`, checks the plan and quota itself, caches by code, and doesn't care
where in Instagram the user clicked. Two things to confirm on dev (§11):

- the backend doesn't assume the reel came from a sort (it shouldn't: nothing
  about the sort is sent);
- the cache is per reel code across users, so a shared reel someone already
  transcribed comes back free and instant, as today.

Nice-to-have, not v1: a `source` field (`grid` / `reel_page`) on the request so
usage can be split by entry point. That is a small backend change; skip it
unless you want the numbers.

## 8. Staying working when Instagram changes its layout

The design leans on the three things Instagram changes least, and uses the page
structure only for "where to draw":

1. **The address** says which reel is current (`/reel/`, `/p/`, `/reels/` +
   code). Watched through `popstate` plus a check whenever the page changes
   (Instagram is a single-page app and changes the address without a reload).
2. **The data** comes from responses and embedded JSON, matched by shape with
   alias lists, exactly like sorting. Class names are never read.
3. **The `<video>` element** is standard HTML. The current reel's video is the
   largest playing (or most visible) `<video>` on screen.

Drawing:

- The pill lives in **our own element with a closed shadow root**, attached
  to `<html>`, not inside Instagram's React tree, so a re-render can't delete it
  and Instagram's styles can't reach it (the Similar accounts panel already
  works this way).
- It is placed with `position: fixed` at the video's on-screen corner
  (`getBoundingClientRect`), updated on scroll, resize and swipe. If no video is
  found, it falls back to a fixed spot at the bottom-right of the screen, so
  the buttons stay usable even if the video can't be found.
- It never covers Instagram's own controls (mute, more), and hides when the
  reel is off screen.

If Instagram changes things anyway:

- **Data shape changed** → the reel isn't in the memory → buttons show "Video
  not loaded yet" (§9); sorting is unaffected because it's a separate reader.
- **Address scheme changed** → no pill at all. That is a quiet failure, so the
  health log gets one `reelActions` line per page load (counts only: pages
  seen, reels found, no codes or names) to spot it.
- Fixed by a new build. Remote rules can't fix the two new field names in v1
  (§3); they *can* fix `video_versions` and the post-matching rules.

## 9. Error cases

| Case | What the user sees | Notes |
|---|---|---|
| Not signed in to Sortcut | No buttons | Pro-only. If the session expires between drawing and clicking, the existing "Sign in to transcribe" dialog opens and the job carries on after sign-in (today's `signedOut` path). Download needs no session |
| Signed in, not Pro | No buttons | If the server says `not_pro` on a click: pill removed, Upgrade dialog |
| Quota used up | Red card: "You've used all your transcriptions for this period. They reset when your plan renews." | Existing `quota_exhausted` text. Download still works |
| Video not loaded yet | Buttons drawn but disabled, label "Loading reel…"; enabled the moment the data arrives. After ~8 s with nothing: "Couldn't find this reel's video on the page. Reload the page and try again." | We never fetch it ourselves; waiting on Instagram is the only option |
| Link expired (tab open for hours) | "Instagram's video server refused the download (HTTP 403). Reload Instagram and try again." | Existing message; same for Download |
| Reel too big (24 MB) for Transcribe | "This reel can't be transcribed — it's about N MB, over our current 24 MB limit. No credit was used." | Rare: the audio track is a few MB. Only a reel with no audio track in the manifest falls back to the video. Checked before upload, so no credit charged. Download has no 24 MB limit |
| Groq busy / Sortcut busy | "Sortcut is busy — try again in a minute." (429), or the job's own failure text, with "Your credit was returned." when refunded | Existing `errorText` / `failedText` |
| 3 running already / hourly limit | Existing `too_many_running` / `hourly_limit` text | |
| No speech | "No speech was detected in this reel. No credit was used." | Existing |
| Reel has no sound (`has_audio: false`) | Transcribe disabled, "This reel has no sound" | Download still works |
| Carousel / photo | No buttons | v1 |
| Download failed mid-way | "Couldn't save this reel. Check your connection and try again." | Nothing partial is saved |
| Worker unavailable (extension reloaded) | "Extension worker unavailable — reload the extension." | Existing |

Errors use the same red card as the grid and are saved for the popup
(`transcribeStatus`) like today's.

## 10. Dev only

- A switch `REEL_ACTIONS` in `lib/config.js`, **`false` in the repo** (the prod
  build). `scripts/build-dev.js` turns it on in `dist/dev`.
- `scripts/release.js` refuses to package with it on, the same way it refuses a
  dev API address.
- With it off, the new code doesn't run at all: no reel memory, no extra
  reader, no `isPro` call on reel pages. So prod and the 1.0.0 zip are
  untouched even after this is merged.
- Manifest unchanged: no new permission, no new host, `key` untouched.

## 11. Test plan (on dev)

**Step 0 — half-day check before building** (on `dist/dev`, logged in to
Instagram, `devCapture` on):

1. Open a reel link in a fresh tab, open a reel from a profile, open a `/p/`
   video, swipe 10 reels in `/reels/`, scroll the home feed. Save a debug sample
   on each and confirm `video_versions`, `video_dash_manifest` and `has_audio`
   are there, and where (embedded JSON vs response).
2. Confirm the largest `video_versions` file plays with sound.
3. Confirm the content script can fetch a CDN link (CORS). If not, use the
   worker fallback in §6.

If step 1 fails on a surface, that surface moves out of v1 rather than adding a
lookup.

**Automated (`npm test`)**, synthetic fixtures only:

- Extractor on new fixtures: single-reel embedded JSON, a Reels viewer page, a
  `/p/` video, a carousel, a photo, a feed page, a DM-shaped body (must be
  ignored).
- Reel memory: keyed by code, capped at 200, cleared on reload; nothing added
  to sorting's buffer; sorting fixtures' expected output unchanged.
- Address → current reel, for every URL form, incl. `?igsh=` share links.
- Button visibility: signed out / Free / Pro / worker silent → only Pro draws.
- Worker: a page-sourced post never calls `/api/v1/media/…/info/` (the stub
  network fails the test if it does); off-CDN links refused; audio → video
  fallback; 24 MB check before upload; `not_pro`, `quota_exhausted`, 429,
  refunded failure.
- File name sanitising.
- `release.js` refuses with `REEL_ACTIONS` on.

**By hand on dev**, each with a Pro and a Free test account:

| # | Check |
|---|---|
| 1 | Shared link in a new tab → buttons appear; Download saves `<user>-<code>.mp4` that plays with sound |
| 2 | Same link, Free account → no buttons anywhere; signed out → none |
| 3 | Reel/post opened from a profile grid (pop-up) → buttons; close it → gone |
| 4 | `/reels/`: swipe 10 reels, buttons follow each; Transcribe reel 3, keep swiping, card opens with reel 3's text |
| 5 | Transcribe → card; second click on the same reel → instant, no extra credit |
| 6 | Quota exhausted (set on the dev backend) → quota message; Download still works |
| 7 | >24 MB reel with no audio track (or `MAX_BYTES` lowered in dist/dev) → too-big message, no credit used |
| 8 | Groq busy / 429 (dev backend toggle, or force the error code) → busy message |
| 9 | Plan lapses while buttons are showing → click → Upgrade dialog, pill gone |
| 10 | Wait until the link expires (or edit it) → reload message |
| 11 | Photo post, carousel, home feed → no buttons |
| 12 | Light and dark Instagram, narrow window, full screen |
| 13 | Network tab: no request to `instagram.com/api/…` from the extension on any of the above |
| 14 | Regression: sort a Reels tab (Free 50, Pro 100), export CSV/Excel, grid Transcribe — all as before |
| 15 | Prod build (repo folder) with the same reels → no buttons, no new behaviour |

## 12. Store listing and privacy answers

Only when this goes to prod; nothing changes for the dev build.

- **Description**: add "download reels" to the summary and a line in the
  long description (e.g. "Pro: transcribe or download any reel you're
  watching"). Current summary: "Sort any Instagram profile's reels by views,
  likes or comments. Spot outlier hits, transcribe reels, and export to Sheets
  or CSV."
- **Single purpose**: describe it as one thing, "research tool for Instagram
  reels" (sort, transcribe, export, download), so Download reads as part of
  that purpose, not a second product.
- **Permissions justification**: unchanged; no new permission or host. No new
  install warning.
- **Privacy practices / data use**: no new category. Download data never leaves
  the device. Transcription already discloses that the reel's audio is sent to
  Sortcut and Groq and deleted after processing; the same holds wherever the
  click came from. Update the privacy policy's wording from "reels you
  transcribe from a sorted grid" (if it says that) to "any reel you choose to
  transcribe".
- **Risk to know about**: the Web Store removes extensions that help users
  infringe copyright, and Instagram's terms limit downloading others' content.
  Many Instagram downloaders are listed, but it is a review and takedown risk
  for the whole extension, not just this feature. Suggested mitigations: a
  short line by the button or in the listing ("Download reels you have the
  right to use"), no bulk download, no download from our sorted grid in v1.
  See open question 2.
- **Screenshots**: one new screenshot of the pill on a reel page.

## 13. Time estimate

Working days, one developer, including tests:

| Piece | Days |
|---|---|
| Step 0 check (data on each page, CORS, sound in the file) | 0.5 |
| Reel memory: second reader in the interceptor, embedded-JSON reader, alias lists for the two new names, cap | 1.5 |
| Address watching, "current reel", Pro check on reel pages | 1 |
| The pill: shadow root, placement over the video, Reels viewer swiping, themes | 2 |
| Download (content script path + worker fallback if needed), file name | 1 |
| Transcribe from page data in the worker, no lookup; `has_audio` | 0.5–1 |
| Dev switch in config, build-dev, release refusal | 0.5 |
| Automated tests and fixtures | 1–1.5 |
| Manual test pass on dev, fixes | 1–2 |
| **Total for v1** | **8–11** |
| Home feed (v2) | +2–3 |
| Carousel video slides (v2) | +1–2 |
| Store listing and privacy text, at prod time | 0.5 |

## 14. Open questions for you

1. **The existing grid Transcribe asks Instagram for each reel's details
   itself** (`/api/v1/media/<pk>/info/`). Your brief says the extension should
   never do that. Keep it as the one allowed exception (this plan's default), or
   plan to remove it? Removing it means the grid would need another way to get
   each reel's video, and some grid reels might not be transcribable.
2. **Are you comfortable with the Web Store risk of a Download button?** Do you
   want a "only download reels you have the right to use" line next to it?
3. **Download is checked as Pro only inside the extension** (the server can't
   see it). Is that enough, or should each download ask our server first? That
   costs a round trip per download and some backend work.
4. **Full video only, or also an "audio only" option?** Audio only would save
   a much smaller `.m4a` file.
5. **Should tiles in our own sorted grid get a Download button too?** That
   would need the Instagram lookup from question 1, because grid data has no
   video link, so this plan says no.
6. **Do you want the two new field names (`video_dash_manifest`, `has_audio`)
   fixable from the server later?** That needs a coordinated change to the
   rules format on both sides; v1 hard-codes them in the extension instead.
7. **Where should the buttons sit**: over the video's top-right corner (this
   plan), or under the video by Instagram's like/comment buttons? Under is
   harder to keep working when Instagram changes its layout.
8. **Usage numbers**: do you want to know how many transcriptions come from
   reel pages vs. the grid? That's the one small optional backend change (§7).
9. **The rules file**: you mentioned CLAUDE.md, but there isn't one in the
   repo. Should README's "Rules that must not be broken" become a CLAUDE.md,
   updated with the stricter wording from this brief?
