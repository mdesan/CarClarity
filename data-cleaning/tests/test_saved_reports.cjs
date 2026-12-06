const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "../..");

function snapshot(postId = "123", extra = {}) {
  return { schemaVersion: 1, vehicle: { year: 2020, make: "Toyota", model: "Camry",
    listingUrl: "https://newyork.craigslist.org/cto/d/example/" + postId + ".html",
    postId, ...extra }, summary: "A saved report.", sections: [], userIssues: [] };
}

function storeContext(initial) {
  let storage = initial === undefined ? {} : { "carclarity.savedReports": initial };
  let listener;
  let failWrite = false;
  const ctx = vm.createContext({ URL, TextEncoder, chrome: {
    runtime: { id: "test", onMessage: { addListener(callback) { listener = callback; } } },
    storage: { local: {
      async get() { return structuredClone(storage); },
      async set(value) {
        if (failWrite) throw new Error("Storage is full.");
        storage = structuredClone(value);
      }
    } }
  } });
  for (const file of ["extension/background/saved-listing-support.js", "extension/background/saved-report-store.js"]) {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), ctx);
  }
  return { ctx, data: () => structuredClone(storage), failWrite: (value) => { failWrite = value; },
    send(action, fields = {}) {
      return new Promise((resolve) => listener({ type: "saved-reports", action, ...fields }, { id: "test" }, resolve));
    }
  };
}

test("reports persist across worker restarts and retain their saved inputs", async () => {
  const store = storeContext();
  const report = snapshot();
  report.userIssues.push({ name: "Bumper damage" });
  report.research = { combinedMpg: 32 };
  report.sections.push({ title: "Repair estimates", text: "$100–$350", links: [] });
  const result = await store.send("save", { report });
  assert.equal(result.ok, true);
  report.userIssues.length = 0;
  const restarted = storeContext(store.data()["carclarity.savedReports"]);
  const loaded = await restarted.send("list");
  assert.equal(loaded.reports[0].userIssues[0].name, "Bumper damage");
  assert.equal(loaded.reports[0].research.combinedMpg, 32);
  assert.equal(loaded.reports[0].sections[0].text, "$100–$350");
  assert.ok(Date.parse(loaded.reports[0].savedAt));
});

test("duplicate Craigslist links require replacement and keep their order", async () => {
  const store = storeContext();
  await store.send("save", { report: snapshot("123") });
  await store.send("save", { report: snapshot("456") });
  const update = snapshot("123", { listingUrl: "https://www.craigslist.org/view/d/new-share-link/abc" });
  update.summary = "New report.";
  const duplicate = await store.send("save", { report: update });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.reports.length, 2);
  assert.equal(duplicate.reports[1].summary, "A saved report.");
  const replaced = await store.send("save", { report: update, replace: true });
  assert.equal(replaced.reports.length, 2);
  assert.equal(replaced.reports[1].summary, "New report.");
  assert.equal((await store.send("find", { vehicle: { listingUrl: update.vehicle.listingUrl + "?utm_source=test#photo" } })).report.id, "craigslist:123");
  assert.equal((await store.send("find", { vehicle: { listingUrl: snapshot().vehicle.listingUrl } })).report.id, "craigslist:123");
  assert.equal((await store.send("find", { vehicle: { listingUrl: "https://www.craigslist.org/view/d/another-link/xyz", postId: "123" } })).report.id, "craigslist:123");
  assert.equal((await store.send("find", { vehicle: { listingUrl: "https://www.craigslist.org/view/d/unrelated/other" } })).report, null);
});

test("concurrent saves, reorder and deletion do not lose unrelated reports", async () => {
  const store = storeContext();
  await Promise.all([store.send("save", { report: snapshot("123") }), store.send("save", { report: snapshot("456") })]);
  const moved = await store.send("move", { id: "craigslist:123", direction: -1 });
  assert.deepEqual(Array.from(moved.reports, (report) => report.id), ["craigslist:123", "craigslist:456"]);
  const removed = await store.send("delete", { id: "craigslist:123" });
  assert.equal(removed.reports.length, 1);
  assert.equal(removed.reports[0].id, "craigslist:456");
});

test("storage failures preserve data and the next operation can recover", async () => {
  const store = storeContext();
  await store.send("save", { report: snapshot() });
  store.failWrite(true);
  assert.equal((await store.send("delete", { id: "craigslist:123" })).ok, false);
  assert.equal(store.data()["carclarity.savedReports"].length, 1);
  store.failWrite(false);
  assert.equal((await store.send("save", { report: snapshot("456") })).ok, true);
  assert.equal((await store.send("list")).reports.length, 2);
});

test("invalid, oversized and over-limit saves never overwrite stored reports", async () => {
  const store = storeContext();
  for (const report of [snapshot("123", { listingUrl: "javascript:alert(1)" }),
    { ...snapshot(), summary: "" }, { ...snapshot(), summary: "x".repeat(260 * 1024) }]) {
    assert.equal((await store.send("save", { report })).ok, false);
  }
  assert.equal((await store.send("list")).reports.length, 0);
  const full = Array.from({ length: 50 }, (_, index) => ({ ...snapshot(String(index + 1)), id: "craigslist:" + (index + 1) }));
  const limited = storeContext(full);
  const result = await limited.send("save", { report: snapshot("999") });
  assert.equal(result.ok, false);
  assert.match(result.error, /50 saved/);
  assert.equal((await limited.send("list")).reports.length, 50);
  assert.equal((await limited.send("save", { report: snapshot("1"), replace: true })).ok, true);
});

test("URL identities ignore tracking while keeping different sites separate", () => {
  const { ctx } = storeContext();
  assert.equal(ctx.savedListingKey({ listingUrl: "https://example.com/car/123/?utm_source=test#photo" }), "example.com/car/123");
  assert.notEqual(ctx.savedListingKey({ listingUrl: "https://example.com/car/123" }),
    ctx.savedListingKey({ listingUrl: "https://another.com/car/123" }));
});

test("unreadable saved data is reported without being erased", async () => {
  for (const value of [{ broken: true }, [null], [{ schemaVersion: 99 }]]) {
    const store = storeContext(value);
    const result = await store.send("save", { report: snapshot() });
    assert.equal(result.ok, false);
    assert.match(result.error, /Existing data was left unchanged/);
    assert.deepEqual(store.data()["carclarity.savedReports"], value);
  }
});

test("unsupported sites, categories and vehicle years cannot be saved", async () => {
  const store = storeContext();
  for (const extra of [{ listingUrl: "https://example.com/car/123" },
    { listingUrl: "https://newyork.craigslist.org/mcy/d/test/123.html" },
    { listingUrl: "https://newyork.craigslist.org/search/cta" }, { year: 1983 }]) {
    const result = await store.send("save", { report: snapshot("123", extra) });
    assert.equal(result.ok, false);
    assert.match(result.error, /Only supported/);
  }
  assert.equal((await store.send("list")).reports.length, 0);
});

test("regeneration replaces all saved fields and advances the timestamp without changing its ID", async () => {
  const original = { ...snapshot(), id: "craigslist:123", summary: "Old summary", savedAt: "2020-01-01T00:00:00Z",
    generatedAt: "2020-01-01T00:00:00Z", oldOnlyField: true };
  const store = storeContext([original]);
  const report = { ...snapshot("123", { askingPriceUsd: 12000 }), summary: "New summary",
    generationStartedAt: "2026-12-05T10:00:00Z", generatedAt: "2026-12-05T10:00:05Z",
    sections: [{ title: "Updated overview", text: "New specs", links: [] }], layout: [{ tag: "section", children: ["New cards"] }] };
  const result = await store.send("refresh", { report });
  assert.equal(result.ok, true);
  assert.equal(result.reports.length, 1);
  const saved = result.reports[0];
  assert.equal(saved.id, original.id);
  assert.equal(saved.summary, "New summary");
  assert.equal(saved.vehicle.askingPriceUsd, 12000);
  assert.equal(saved.sections[0].text, "New specs");
  assert.equal(saved.layout[0].children[0], "New cards");
  assert.equal(saved.oldOnlyField, undefined);
  assert.ok(Date.parse(saved.savedAt) > Date.parse(original.savedAt));
});

test("refresh never creates a bookmark or resurrects a deleted report, and failed writes preserve the old copy", async () => {
  const store = storeContext();
  assert.equal((await store.send("refresh", { report: snapshot() })).reports.length, 0);
  await store.send("save", { report: snapshot() });
  store.failWrite(true);
  assert.equal((await store.send("refresh", { report: { ...snapshot(), summary: "New summary" } })).ok, false);
  assert.equal(store.data()["carclarity.savedReports"][0].summary, "A saved report.");
  store.failWrite(false);
  await Promise.all([store.send("delete", { id: "craigslist:123" }), store.send("refresh", { report: snapshot() })]);
  assert.equal((await store.send("list")).reports.length, 0);
});

test("an older generation finishing later cannot overwrite a newer saved result", async () => {
  const latest = { ...snapshot(), id: "craigslist:123", summary: "Latest report",
    generationStartedAt: "2026-12-05T10:00:02Z", generatedAt: "2026-12-05T10:00:04Z" };
  const store = storeContext([latest]);
  const result = await store.send("refresh", { report: { ...snapshot(), summary: "Older request finished late",
    generationStartedAt: "2026-12-05T10:00:01Z", generatedAt: "2026-12-05T10:00:06Z" } });
  assert.equal(result.updated, false);
  assert.equal(result.reports[0].summary, "Latest report");
});

test("a URL-only bookmark is updated by post ID without duplicating comparison identities", async () => {
  const url = "https://www.craigslist.org/view/d/example/abc";
  const original = { ...snapshot(null, { listingUrl: url }), id: "www.craigslist.org/view/d/example/abc" };
  const store = storeContext([original]);
  await store.send("refresh", { report: snapshot("123", { listingUrl: url }) });
  const found = await store.send("find", { vehicle: snapshot().vehicle });
  assert.equal(found.report.id, original.id);
  assert.equal(found.report.vehicle.postId, "123");
  assert.equal((await store.send("list")).reports.length, 1);
});
