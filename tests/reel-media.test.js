// The reel memory behind Transcribe and Download on Instagram's own reel pages
// (REEL_ACTIONS, dev only): what it finds in responses Instagram fetched and
// in the JSON it embedded, and that it stays off unless switched on. All data
// here is synthetic.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPage, respond, tick } = require("./harness");

// Out of the vm's realm, so deepEqual compares values only.
const plain = (x) => JSON.parse(JSON.stringify(x));

const REEL_PAGE = "https://www.instagram.com/reel/RL0001abc/";
const CDN = "https://scontent-syd2-1.cdninstagram.com/o1/v/t16/f2/m86/";
const FB = "https://instagram.fsyd1-1.fna.fbcdn.net/o1/v/t2/f2/m78/";
const MPD =
  '<?xml version="1.0"?><MPD><Period><AdaptationSet contentType="video"><Representation bandwidth="900000">' +
  "<BaseURL>" + FB + "v.mp4</BaseURL></Representation></AdaptationSet>" +
  '<AdaptationSet contentType="audio"><Representation bandwidth="64000"><BaseURL>' + FB + "a.mp4?x=1&amp;y=2</BaseURL>" +
  "</Representation></AdaptationSet></Period></MPD>";

function reel(code, extra) {
  return Object.assign(
    {
      code,
      pk: "3500000000000000001",
      media_type: 2,
      product_type: "clips",
      user: { username: "demo.creator" },
      video_duration: 21.4,
      like_count: 10,
      video_versions: [
        { url: CDN + code + "-480.mp4", width: 480, height: 854 },
        { url: CDN + code + "-720.mp4", width: 720, height: 1280 },
        { url: CDN + code + "-360.mp4", width: 360, height: 640 }
      ],
      video_dash_manifest: MPD,
      has_audio: true
    },
    extra
  );
}

// Instagram's embedded blocks nest their data many levels down.
function embeddedBlock(media) {
  return JSON.stringify({
    require: [["ScheduledServerJS", "handle", null, [{ __bbox: { require: [["RelayPrefetchedStreamCache", "next", [],
      ["adp_x", { __bbox: { complete: true, result: { data: { xdt_api__v1__media__shortcode__web_info: { items: [media] } } } } }]
    ]] } }]]]
  });
}

function ask(w, code) {
  w.deliver({ source: "ig-sorter-reel", type: "reelMediaRequest", id: 7, code });
  const r = w.messages.filter((m) => m.source === "ig-sorter" && m.type === "reelMedia").pop();
  return r && r.media;
}

test("off unless switched on: no memory and no answer", async () => {
  const w = loadPage(REEL_PAGE, { embedded: [embeddedBlock(reel("RL0001abc"))] });
  await respond(w, "/api/graphql", JSON.stringify({ data: { items: [reel("RL0002abc")] } }));
  w.deliver({ source: "ig-sorter-reel", type: "reelMediaRequest", id: 1, code: "RL0001abc" });
  assert.equal(w.messages.filter((m) => m.type === "reelMedia").length, 0);
});

test("/reel/ opened directly: found in the embedded JSON, deep down", () => {
  const w = loadPage(REEL_PAGE, { reelActions: true, embedded: ["{}", embeddedBlock(reel("RL0001abc"))] });
  const m = ask(w, "RL0001abc");
  assert.equal(m.code, "RL0001abc");
  assert.equal(m.pk, "3500000000000000001");
  assert.equal(m.owner, "demo.creator");
  assert.equal(m.renditions.length, 3);
  assert.deepEqual(plain(m.renditions[1]), { url: CDN + "RL0001abc-720.mp4", width: 720, height: 1280 });
  assert.equal(m.dashManifest, MPD);
  assert.equal(m.hasAudio, true);
  assert.equal(m.durationSec, 21.4);
});

test("a reel not in the page: null, not a guess", () => {
  const w = loadPage(REEL_PAGE, { reelActions: true, embedded: [embeddedBlock(reel("RL0001abc"))] });
  assert.equal(ask(w, "RL9999zzz"), null);
});

test("from a response Instagram fetched (in-app navigation, the pop-up, /reels/)", async () => {
  const w = loadPage("https://www.instagram.com/", { reelActions: true });
  await respond(w, "/api/graphql", JSON.stringify({ data: { feed: { edges: [{ node: { media: reel("RL0002abc") } }] } } }));
  assert.equal(ask(w, "RL0002abc").renditions.length, 3);
});

test("has_audio null or missing is unknown (null), never false", async () => {
  const w = loadPage("https://www.instagram.com/", { reelActions: true });
  const noFlag = reel("RL0004abc");
  delete noFlag.has_audio;
  await respond(w, "/api/graphql", JSON.stringify({ items: [reel("RL0003abc", { has_audio: null }), noFlag, reel("RL0005abc", { has_audio: false })] }));
  assert.equal(ask(w, "RL0003abc").hasAudio, null);
  assert.equal(ask(w, "RL0004abc").hasAudio, null);
  assert.equal(ask(w, "RL0005abc").hasAudio, false);
});

test("/p/ that is a reel counts; a photo and a carousel don't (v1)", async () => {
  const w = loadPage("https://www.instagram.com/p/RL0006abc/", { reelActions: true });
  const photo = { code: "PH0001abc", pk: "1", media_type: 1, like_count: 3, image_versions2: { candidates: [{ url: CDN + "p.jpg" }] } };
  const carousel = {
    code: "CA0001abc", pk: "2", media_type: 8, like_count: 3,
    carousel_media: [{ code: "CA0001abc", pk: "3", media_type: 2, video_versions: [{ url: CDN + "slide.mp4", width: 720, height: 1280 }] }]
  };
  await respond(w, "/api/graphql", JSON.stringify({ items: [reel("RL0006abc", { product_type: "feed" }), photo, carousel] }));
  assert.equal(ask(w, "RL0006abc").code, "RL0006abc");
  assert.equal(ask(w, "PH0001abc"), null);
  assert.equal(ask(w, "CA0001abc"), null, "a slide never stands in for the carousel");
});

test("no DASH manifest: still found, with dashManifest null", async () => {
  const w = loadPage("https://www.instagram.com/", { reelActions: true });
  const r = reel("RL0007abc");
  delete r.video_dash_manifest;
  await respond(w, "/api/graphql", JSON.stringify({ items: [r] }));
  assert.equal(ask(w, "RL0007abc").dashManifest, null);
});

test("a later sighting wins, keeping what it lacks from the earlier one", async () => {
  const w = loadPage("https://www.instagram.com/", { reelActions: true });
  await respond(w, "/api/graphql", JSON.stringify({ items: [reel("RL0008abc")] }));
  const fresh = reel("RL0008abc", { video_versions: [{ url: CDN + "fresh.mp4", width: 720, height: 1280 }], has_audio: null });
  delete fresh.video_dash_manifest;
  await respond(w, "/api/graphql", JSON.stringify({ items: [fresh] }));
  const m = ask(w, "RL0008abc");
  assert.equal(m.renditions[0].url, CDN + "fresh.mp4");
  assert.equal(m.dashManifest, MPD);
  assert.equal(m.hasAudio, true);
});

test("DMs and notifications are never read, even with a reel inside", async () => {
  const w = loadPage("https://www.instagram.com/", { reelActions: true });
  await respond(w, "/api/graphql", JSON.stringify({ data: { inbox: { threads: [{ items: [{ media: reel("RL0009abc") }] }] } } }));
  assert.equal(ask(w, "RL0009abc"), null);
});

test("at most 200 reels are remembered, the oldest dropped first", async () => {
  const w = loadPage("https://www.instagram.com/", { reelActions: true });
  const items = [];
  for (let i = 0; i < 205; i++) items.push(reel("RLM" + String(i).padStart(4, "0")));
  await respond(w, "/api/graphql", JSON.stringify({ items }));
  assert.equal(ask(w, "RLM0000"), null);
  assert.equal(ask(w, "RLM0004"), null);
  assert.equal(ask(w, "RLM0005").code, "RLM0005");
  assert.equal(ask(w, "RLM0204").code, "RLM0204");
});

test("switched off (not Pro): memory cleared and no more answers", async () => {
  const w = loadPage("https://www.instagram.com/", { reelActions: true });
  await respond(w, "/api/graphql", JSON.stringify({ items: [reel("RL0010abc")] }));
  w.deliver({ source: "ig-sorter-reel", type: "reelActionsOff" });
  await respond(w, "/api/graphql", JSON.stringify({ items: [reel("RL0011abc")] }));
  const before = w.messages.length;
  w.deliver({ source: "ig-sorter-reel", type: "reelMediaRequest", id: 2, code: "RL0010abc" });
  await tick();
  assert.equal(w.messages.length, before);
});

test("sorting is untouched: a Reels-tab sort buffers the same reels with the switch on", async () => {
  const body = JSON.stringify({ data: { user: { edge_owner_to_timeline_media: { page_info: { has_next_page: true }, edges: [
    { node: reel("RL0012abc", { play_count: 100 }) }, { node: reel("RL0013abc", { play_count: 50, user: { username: "someone.else" } }) }
  ] } } } });
  const counts = [];
  for (const reelActions of [false, true]) {
    const w = loadPage("https://www.instagram.com/demo.creator/reels/", { reelActions });
    await respond(w, "/api/graphql", body);
    counts.push(plain(w.__IG_SORTER_BUFFER__.map((p) => p.code)));
  }
  assert.deepEqual(counts[0], ["RL0012abc"]);
  assert.deepEqual(counts[1], counts[0]);
});

test("reelPageCode: /reel/, /reels/, /p/ and the username-prefixed forms; nothing else", () => {
  const w = loadPage("https://www.instagram.com/");
  const f = w.__IG_SORTER_REELS__.reelPageCode;
  assert.deepEqual(plain(f("https://www.instagram.com/reel/RL0001abc/")), { kind: "reel", code: "RL0001abc" });
  assert.deepEqual(plain(f("https://www.instagram.com/reel/RL0001abc/?igsh=x")), { kind: "reel", code: "RL0001abc" });
  assert.deepEqual(plain(f("https://www.instagram.com/reels/RL0001abc/")), { kind: "reels", code: "RL0001abc" });
  assert.deepEqual(plain(f("https://www.instagram.com/p/RL0001abc/")), { kind: "p", code: "RL0001abc" });
  assert.deepEqual(plain(f("https://www.instagram.com/demo.creator/reel/RL0001abc/")), { kind: "reel", code: "RL0001abc" });
  assert.equal(f("https://www.instagram.com/reels/"), null);
  assert.equal(f("https://www.instagram.com/demo.creator/"), null);
  assert.equal(f("https://www.instagram.com/demo.creator/reels/"), null);
  assert.equal(f("https://www.instagram.com/explore/"), null);
});
