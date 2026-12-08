// The dev and release builds: dev-only switches are off in the repo, on in
// dist/dev, and a build with one on is flagged as dev. Stages into a temp dir,
// never dist/.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ROOT, stage, devHits } = require("../scripts/build");

function staged(edit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sortcut-build-"));
  const files = stage(dir, edit);
  return { dir, files, read: (f) => fs.readFileSync(path.join(dir, f), "utf8"), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("REEL_ACTIONS is off in the repo (worker and content script), and the repo build has no dev markers", () => {
  assert.match(fs.readFileSync(path.join(ROOT, "lib/config.js"), "utf8"), /^var REEL_ACTIONS = false;$/m);
  assert.match(fs.readFileSync(path.join(ROOT, "content.js"), "utf8"), /^  var REEL_ACTIONS = false;$/m);
  const b = staged();
  try {
    assert.deepEqual(devHits(b.dir, b.files), []);
  } finally {
    b.done();
  }
});

test("a build with REEL_ACTIONS on counts as dev, so release refuses it", () => {
  const on = (f, text) => (f === "lib/config.js" || f === "content.js" ? text.replace("var REEL_ACTIONS = false;", "var REEL_ACTIONS = true;") : text);
  const b = staged(on);
  try {
    assert.deepEqual(devHits(b.dir, b.files), ["content.js: REEL_ACTIONS = true", "lib/config.js: REEL_ACTIONS = true"]);
  } finally {
    b.done();
  }
});

test("release.js also checks REEL_ACTIONS by name, in both files", () => {
  const release = fs.readFileSync(path.join(ROOT, "scripts/release.js"), "utf8");
  assert.ok(release.includes('config.includes("var REEL_ACTIONS = false;")'));
  assert.ok(release.includes('"content.js"), "utf8").includes("var REEL_ACTIONS = false;")'));
});

test("build-dev.js turns REEL_ACTIONS on in both files", () => {
  const dev = fs.readFileSync(path.join(ROOT, "scripts/build-dev.js"), "utf8");
  assert.equal(dev.split('"var REEL_ACTIONS = true;"').length - 1, 2);
});
