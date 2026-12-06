// Optional real-DOM smoke check. Use an installed Playwright and Chrome/Chromium.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
let chromium;
try { ({ chromium } = require(process.env.CARCLARITY_PLAYWRIGHT || "playwright")); } catch {}
const root = path.resolve(__dirname, "../../extension");

test("saved reports work in the panel, persist, compare and reuse a listing without new analysis", {
  skip: chromium ? false : "Optional browser check requires Playwright.", timeout: 60000
}, async (t) => {
  const server = http.createServer((request, response) => {
    const file = path.resolve(root, "." + new URL(request.url, "http://localhost").pathname);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { response.writeHead(404).end(); return; }
    response.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html");
    response.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({ headless: true,
    ...(process.env.CARCLARITY_BROWSER_CHANNEL ? { channel: process.env.CARCLARITY_BROWSER_CHANNEL } : {}) });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 900 }, colorScheme: "dark" });
  let storage = {};
  await context.exposeFunction("readSavedTestStorage", () => structuredClone(storage));
  await context.exposeFunction("writeSavedTestStorage", (value) => { storage = structuredClone(value); });
  await context.addInitScript({ content: `
    const messages = [], changes = [];
    window.emitTestStorageChange = (value, area) => changes.forEach(fn => fn(value, area));
    const event = () => ({ addListener() {} });
    window.testTab = { id: 1, active: true, url: "https://example.com/" };
    window.testScrapes = 0;
    window.chrome = {
      runtime: { id: "test", getURL: p => location.origin + "/" + p,
        onMessage: { addListener: fn => messages.push(fn) },
        sendMessage: async message => {
          if (message.action === "save" && window.pauseNextSave) {
            window.pauseNextSave = false;
            await new Promise(resolve => { window.releasePausedSave = resolve; });
          }
          return new Promise(resolve => messages.forEach(fn => fn(message, { id: "test" }, resolve)));
        } },
      storage: {
        onChanged: { addListener: fn => changes.push(fn) },
        local: { get: () => readSavedTestStorage(), set: async value => {
          await writeSavedTestStorage(value);
          changes.forEach(fn => fn({ "carclarity.savedReports": { newValue: value["carclarity.savedReports"] } }, "local"));
        } },
        session: { get: async () => ({}), set: async () => {}, remove: async () => {} }
      },
      tabs: { query: async () => [testTab], get: async () => testTab,
        onActivated: event(), onUpdated: event(), onRemoved: event() },
      scripting: { executeScript: async () => { testScrapes++; return [{ result: window.testListing }]; } }
    };
    ${fs.readFileSync(path.join(root, "background/saved-listing-support.js"), "utf8")}
    ${fs.readFileSync(path.join(root, "background/saved-report-store.js"), "utf8")}
  ` });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const visualDir = process.env.CARCLARITY_VISUAL_DIR;
  if (visualDir) fs.mkdirSync(visualDir, { recursive: true });
  const visualShot = async name => {
    if (visualDir) await page.screenshot({ path: path.join(visualDir, name + ".png"), fullPage: true });
  };
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let externalRequests = 0;
  await page.route("**/*", (route) => {
    if (route.request().url().startsWith(origin)) return route.continue();
    externalRequests++;
    return route.abort();
  });
  const open = async () => {
    await page.goto(origin + "/panel/panel.html");
    await page.waitForFunction(() => document.getElementById("description").textContent.includes("Craigslist only"));
    await page.evaluate(() => { window.testOriginalFindVehicle = findVehicle; });
  };
  const generate = async (postId, model = "Camry", price = 10000, lowConfidence = false) => {
    await page.evaluate(async ({ postId, model, price, lowConfidence }) => {
      setSavedView(null);
      const car = { tabId: 1, year: 2020, make: "Toyota", model, trim: "LE", mileageMiles: 100000,
        askingPriceUsd: price, postId, listingUrl: "https://newyork.craigslist.org/cto/d/test/" + postId + ".html",
        sellerDescription: "Needs minor work.", sellerSpecs: { titleStatus: "clean" } };
      document.getElementById("reportSections").hidden = false;
      document.getElementById("vehicleForm").hidden = false;
      for (const [id, value] of [["previewYear", car.year], ["previewMake", car.make], ["previewModel", car.model],
        ["previewTrim", car.trim], ["previewMileage", "100,000 mi"]]) document.getElementById(id).textContent = value;
      setCardCollapsed(document.getElementById("clarityReportCard"), false);
      document.getElementById("researchOverview").hidden = false;
      document.getElementById("researchSpecs").hidden = false;
      document.getElementById("researchSpecs").textContent = "A sedan with an automatic transmission.";
      document.getElementById("researchJson").textContent = JSON.stringify({ combinedMpg: 32 });
      document.getElementById("sellerIssues").hidden = false;
      document.getElementById("userIssueList").replaceChildren();
      savedText(document.getElementById("userIssueList"), "li", "Bumper damage");
      activeIssues = { concerns: Promise.resolve([]) };
      const rating = rateAskingPrice(price, 10000, { min: 9000, max: 11000 });
      document.getElementById("dealAnalysis").hidden = false;
      renderDealRating(rating, new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }), lowConfidence);
      await showClarityReport(car, [{ name: "Bumper damage" }], { rating, summary: currentDealSummary }, { flags: [{ name: "Repair needs checking",
        evidence: "Needs minor work", question: sellerQuestionForFlag("Repair needs checking", "") }] });
    }, { postId, model, price, lowConfidence });
  };
  const openLibrary = async () => {
    await page.locator(".panel-settings > summary").click();
    await page.getByRole("button", { name: "View saved reports", exact: true }).click();
    await page.waitForFunction(() => !document.getElementById("savedReportsLibrary").hidden);
  };
  const bookmarkState = async (saved) => page.waitForFunction((saved) =>
    document.getElementById("bookmarkReport").getAttribute("aria-pressed") === String(saved) &&
    !document.getElementById("bookmarkReport").disabled, saved);
  const toggleBookmark = async (saved) => {
    await page.locator("#bookmarkReport").click();
    await bookmarkState(saved);
  };
  const assertSavedEntry = async () => {
    assert.equal(await page.locator("#savedListingNotice").isVisible(), true);
    for (const id of ["cachedReportHome", "vehicleForm", "reportSections", "savedReportsPanel"]) {
      assert.equal(await page.locator("#" + id).isVisible(), false, id + " must not appear beside View report");
    }
    await bookmarkState(true);
  };
  await open();
  assert.equal(await page.locator("#bookmarkReport").isDisabled(), true);
  await generate("123");
  await visualShot("panel");
  if (visualDir) {
    await page.setViewportSize({ width: 320, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await visualShot("panel-narrow");
    await page.setViewportSize({ width: 390, height: 900 });
  }
  await bookmarkState(false);
  await toggleBookmark(true);
  assert.equal(storage["carclarity.savedReports"].length, 1);
  assert.equal(await page.locator("#saveReportStatus").textContent(), "");
  assert.equal(await page.locator("#bookmarkReport svg").evaluate(el => getComputedStyle(el).fill), "rgb(255, 255, 255)");
  await toggleBookmark(false);
  assert.equal(storage["carclarity.savedReports"].length, 0);
  assert.equal(await page.locator("#bookmarkReport svg").evaluate(el => getComputedStyle(el).fill), "none");
  await toggleBookmark(true);
  await generate("456", "Corolla", 12000);
  await bookmarkState(false);
  await toggleBookmark(true);
  await openLibrary();
  await page.waitForFunction(() => document.querySelectorAll("#savedReportsList > li").length === 2);
  await visualShot("saved-list");
  assert.equal(await page.locator("#liveReportView").isVisible(), false);
  assert.equal(await page.locator("#bookmarkReport").isDisabled(), true);
  assert.equal(await page.locator("#savedReportsList input").count(), 0);
  assert.equal(await page.locator("#savedReportsList button[aria-label^='Move']").count(), 0);
  assert.equal(await page.locator("#savedReportsList time[datetime]").count(), 2);
  assert.match(await page.locator("#savedReportsList time").first().innerText(), /Saved .*\d{4}.*\d:\d{2}/);
  await page.getByRole("button", { name: "2020 Toyota Camry LE", exact: true }).click();
  assert.equal(await page.locator("#savedReportsLibrary").isVisible(), false);
  assert.equal(await page.locator("#savedReportViewer").isVisible(), true);
  assert.equal(await page.locator("#savedReportViewer .review-card").count(), 8);
  assert.equal(await page.locator("#savedReportViewer .review-card-toggle").count(), 8);
  assert.deepEqual(await page.locator("#savedReportViewer .review-card:not(.review-card-minimized) h2").evaluateAll(headings => headings.map(heading => heading.firstChild.textContent.trim())), ["Clarity report"]);
  assert.equal(await page.locator("#savedReportViewer #vehicleForm").count(), 0);
  assert.equal(await page.locator("#savedReportViewer .deal-scale").count(), 1);
  await visualShot("saved-report");
  if (visualDir) {
    await page.emulateMedia({ colorScheme: "light" });
    await visualShot("saved-report-light");
    await page.emulateMedia({ colorScheme: "dark" });
  }
  await page.locator("#savedReportViewer").getByRole("button", { name: "Expand Vehicle overview", exact: true }).click();
  assert.match(await page.locator("#savedReportViewer .snapshot-researchOverview").innerText(), /automatic transmission/);
  await page.locator("#savedReportViewer").getByRole("button", { name: "Minimize Vehicle overview", exact: true }).click();
  await bookmarkState(true);
  await toggleBookmark(false);
  assert.equal(await page.locator("#savedReportViewer").isVisible(), true);
  assert.equal(storage["carclarity.savedReports"].length, 1);
  await toggleBookmark(true);
  await page.getByRole("button", { name: "Back to saved reports", exact: true }).click();
  await page.getByRole("button", { name: "Compare reports", exact: true }).click();
  await page.locator("#savedReportsList input").nth(0).check();
  await page.locator("#savedReportsList .saved-report-title").nth(1).click();
  assert.equal(await page.locator("#savedReportViewer").isVisible(), false);
  assert.equal(await page.locator("#savedComparison").isVisible(), false);
  await page.getByRole("button", { name: "Compare selected", exact: true }).click();
  assert.equal(await page.locator("#savedReportsLibrary").isVisible(), false);
  assert.equal(await page.locator("#bookmarkReport").isDisabled(), true);
  assert.equal(await page.locator("#savedComparison").isVisible(), true);
  assert.match(await page.locator("#savedComparison").innerText(), /Camry/);
  assert.match(await page.locator("#savedComparison").innerText(), /Corolla/);
  assert.match(await page.locator("#savedComparison").innerText(), /\$9,000–\$11,000/);
  assert.equal(await page.locator("#savedComparison a").count(), 2);
  assert.equal(await page.locator("#savedComparison caption").count(), 0);
  assert.equal(await page.locator("#savedComparison details:not([open])").count(), 2);
  await page.locator("#savedComparison summary").first().click();
  assert.match(await page.locator("#savedComparison details[open]").innerText(), /similar cars/);
  await page.locator("#savedComparison summary").first().click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await visualShot("comparison");
  if (process.env.CARCLARITY_SCREENSHOT) await page.locator("#savedReportsPanel").screenshot({ path: process.env.CARCLARITY_SCREENSHOT });

  await page.getByRole("button", { name: "Back to saved reports", exact: true }).click();
  await page.getByRole("button", { name: "Back to home", exact: true }).click();
  assert.equal(await page.locator("#liveReportView").isVisible(), true);
  await openLibrary();
  assert.equal(await page.locator("#savedReportsList input").count(), 0);
  assert.equal(await page.locator("#savedComparison").isVisible(), false);
  await page.getByRole("button", { name: "Back to home", exact: true }).click();
  await generate("123", "Camry", 9500);
  await bookmarkState(true);
  assert.equal(storage["carclarity.savedReports"].length, 2);
  await toggleBookmark(false);
  await toggleBookmark(true);
  assert.equal(storage["carclarity.savedReports"][0].vehicle.askingPriceUsd, 9500);

  // A fresh panel reads the saved snapshot; viewing it makes no API requests.
  await open();
  await openLibrary();
  await page.waitForFunction(() => document.querySelectorAll("#savedReportsList > li").length === 2);
  await page.getByRole("button", { name: "2020 Toyota Camry LE", exact: true }).click();
  await page.locator("#savedReportViewer").getByRole("button", { name: "Expand Observations", exact: true }).click();
  assert.match(await page.locator("#savedReportViewer .snapshot-userIssueList").innerText(), /Bumper damage/);
  assert.equal(await page.locator("#savedReportViewer a").first().getAttribute("href"),
    "https://newyork.craigslist.org/cto/d/test/123.html");
  assert.equal(await page.locator("#vehicleForm").isVisible(), false);
  assert.equal(storage["carclarity.savedReports"][0].vehicle.postId, "123");
  assert.equal(await page.locator("#savedReportViewer .saved-report-regenerate").isDisabled(), true);
  await page.evaluate(async () => {
    testTab.id = 42;
    testTab.url = "https://example.com/another-tab";
    await showListing();
    await refreshSavedRegeneration();
    await regenerateSavedReport(viewedReport);
  });
  assert.equal(await page.locator("#savedReportViewer").isVisible(), true);
  assert.equal(await page.locator("#savedReportViewer .saved-report-regenerate").isDisabled(), true);
  assert.equal(await page.evaluate(() => testScrapes), 0);
  await bookmarkState(true);

  await page.evaluate(async () => {
    testTab.id = 1;
    testTab.url = "https://newyork.craigslist.org/cto/d/test/123.html?utm_source=test";
    await showListing();
  });
  await assertSavedEntry();
  await page.getByRole("button", { name: "View report", exact: true }).click();
  assert.equal(await page.locator("#savedReportViewer").isVisible(), true);
  assert.equal(await page.evaluate(() => testScrapes), 0);
  assert.equal(externalRequests, 0);
  assert.match(await page.locator("#savedReportViewer").innerText(), /\$9,500/);
  await page.locator("#savedReportViewer").getByRole("button", { name: "Expand Vehicle details", exact: true }).click();
  assert.equal(await page.locator("#savedReportViewer .snapshot-vehicleForm").getByRole("link", { name: "Open original listing" }).isVisible(), true);
  await page.locator("#savedReportViewer").getByRole("button", { name: "Minimize Vehicle details", exact: true }).click();

  await page.evaluate(() => {
    testListing = { details: [], listedModel: "Camry", listingData: { year: 2020, make: "Toyota", model: "Camry",
      trim: "LE", mileageMiles: 100000, askingPriceUsd: 10500, tabId: 1, postId: "123",
      listingUrl: "https://newyork.craigslist.org/cto/d/test/123.html", sellerSpecs: { titleStatus: "clean" }, sellerDescription: "" } };
    getVehicleModels = async () => [{ Make_Name: "Toyota", Model_Name: "Camry" }];
    findVehicle = async () => ({ year: 2020, make: "Toyota", model: "Camry" });
    researchVehicle = async () => { throw new Error("Offline test"); };
    showDealBenchmark = async () => ({ summary: { label: "Fair deal", lowConfidence: false,
      estimatedRange: { min: 9000, max: 11000 } } });
  });
  const previousSavedAt = storage["carclarity.savedReports"][0].savedAt;
  await page.getByRole("button", { name: "Regenerate report", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("clarityReportText").textContent.includes("$10,500"));
  assert.equal(await page.locator("#quickReportButton").isVisible(), false);
  await page.waitForFunction(async () => (await readSavedTestStorage())["carclarity.savedReports"].find(report => report.vehicle.postId === "123")?.vehicle.askingPriceUsd === 10500);
  assert.equal(await page.evaluate(() => testScrapes), 1);
  assert.equal(storage["carclarity.savedReports"][0].vehicle.askingPriceUsd, 10500);
  assert.ok(Date.parse(storage["carclarity.savedReports"][0].savedAt) > Date.parse(previousSavedAt));
  assert.equal(storage["carclarity.savedReports"].filter(report => report.vehicle.postId === "123").length, 1);
  await bookmarkState(true);
  assert.equal(await page.locator("#previewLink").getAttribute("href"), "https://newyork.craigslist.org/cto/d/test/123.html");
  await openLibrary();
  await page.locator("#savedReportsList li").filter({ has: page.locator('a[href$="/123.html"]') }).locator(".saved-report-title").click();
  assert.match(await page.locator("#savedReportViewer").innerText(), /\$10,500/);
  // An update completed in another panel refreshes an already-open saved view.
  await page.evaluate(async () => {
    const report = (await readSavedTestStorage())["carclarity.savedReports"].find(report => report.vehicle.postId === "123");
    report.vehicle.askingPriceUsd = 10600;
    report.summary = "Updated from another tab at $10,600.";
    report.generationStartedAt = new Date(Date.now() + 1).toISOString();
    report.generatedAt = new Date(Date.now() + 2).toISOString();
    const updateText = node => {
      if (!node || typeof node !== "object") return;
      if (node.attrs?.id === "clarityReportText") node.children = [report.summary];
      else (node.children || []).forEach(updateText);
    };
    report.layout.forEach(updateText);
    await savedReportMessage("refresh", { report });
  });
  await page.waitForFunction(() => document.getElementById("savedReportViewer").textContent.includes("Updated from another tab at $10,600."));
  await page.getByRole("button", { name: "Back to saved reports", exact: true }).click();
  await page.getByRole("button", { name: "Back to home", exact: true }).click();

  // Seller text remains text when saved and reopened.
  await generate("789", '<img src=x onerror="window.badSavedHtml=true">');
  await bookmarkState(false);
  await toggleBookmark(true);
  await openLibrary();
  await page.waitForFunction(() => document.querySelectorAll("#savedReportsList > li").length === 3);
  await page.getByRole("button", { name: "Compare reports", exact: true }).click();
  await page.locator("#savedReportsList input").nth(0).check();
  await page.locator("#savedReportsList input").nth(1).check();
  assert.equal(await page.locator("#savedReportsList input").nth(2).isDisabled(), true);
  assert.equal(await page.locator("#savedReportsList img").count(), 0);
  assert.equal(await page.evaluate(() => Boolean(window.badSavedHtml)), false);
  await page.locator("#savedReportsList .remove-saved-report").first().click();
  await page.waitForFunction(() => document.querySelectorAll("#savedReportsList > li").length === 2);
  assert.equal(storage["carclarity.savedReports"].length, 2);
  await page.getByRole("button", { name: "Back to home", exact: true }).click();

  // A new context-menu selection exits saved browsing and targets the new car.
  await openLibrary();
  await page.evaluate(() => {
    testTab.url = "https://newyork.craigslist.org/search/cta";
    getPreviewSelection = async () => ({ sourceUrl: testTab.url, token: "new-preview", quickReport: false,
      listingUrl: "https://newyork.craigslist.org/cto/d/test/888.html" });
    readPreviewListing = async () => ({ listing: { ...testListing,
      listingData: { ...testListing.listingData, postId: "888", askingPriceUsd: 14000,
        listingUrl: "https://newyork.craigslist.org/cto/d/test/888.html" } } });
    emitTestStorageChange({ "rightClickPreview:1": { newValue: { token: "new-preview" } } }, "session");
  });
  await page.waitForFunction(() => !document.getElementById("liveReportView").hidden && activeListing?.postId === "888");
  assert.equal(await page.locator("#savedReportsPanel").isVisible(), false);
  assert.equal(await page.locator("#quickReportButton").isVisible(), true);
  await visualShot("confirmation");
  await page.getByRole("button", { name: "1-Click Clarity Report", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("clarityReportText").textContent.includes("$14,000"));
  assert.equal(await page.locator("#quickReportButton").isVisible(), false);
  await visualShot("quick-report");
  await bookmarkState(false);
  await toggleBookmark(true);
  assert.equal(await page.locator("#saveReportStatus").textContent(), "");
  await openLibrary();
  await page.waitForFunction(() => document.querySelectorAll("#savedReportsList > li").length === 3);
  const previewReport = page.locator("#savedReportsList li").filter({ has: page.locator('a[href$="/888.html"]') });
  assert.equal(await previewReport.count(), 1);
  assert.match(await previewReport.innerText(), /\$14,000/);
  assert.ok(await previewReport.locator("time").getAttribute("datetime"));
  await page.getByRole("button", { name: "Back to home", exact: true }).click();

  // Both right-click modes reuse saved entries, without leaking cards onto Home.
  for (const quickReport of [false, true]) {
    const before = await page.evaluate((quickReport) => {
      const before = latestRequest;
      getPreviewSelection = async () => ({ sourceUrl: testTab.url, token: "saved-preview-" + quickReport, quickReport,
        listingUrl: "https://newyork.craigslist.org/cto/d/test/888.html" });
      readPreviewListing = async () => { throw new Error("A saved preview must not be fetched again"); };
      emitTestStorageChange({ "rightClickPreview:1": { newValue: { token: "saved-preview-" + quickReport } } }, "session");
      return before;
    }, quickReport);
    await page.waitForFunction(before => latestRequest > before && currentSavedReport?.vehicle.postId === "888" && !document.getElementById("savedListingNotice").hidden, before);
    await assertSavedEntry();
    await page.getByRole("button", { name: "View report", exact: true }).click();
    assert.match(await page.locator("#savedReportViewer").innerText(), /\$14,000/);
    await page.getByRole("button", { name: "Back to saved reports", exact: true }).click();
    await page.getByRole("button", { name: "Back to home", exact: true }).click();
    await assertSavedEntry();
  }
  // A delayed match from another tab cannot replace the latest selection.
  await page.evaluate(() => {
    window.originalSavedFind = findSavedListing;
    findSavedListing = async vehicle => {
      if (vehicle.listingUrl.includes("/123.html")) await new Promise(resolve => { window.releaseSavedLookup = resolve; });
      return originalSavedFind(vehicle);
    };
    testTab.url = "https://newyork.craigslist.org/cto/d/test/123.html";
    window.oldSavedLookup = showListing();
  });
  await page.waitForFunction(() => Boolean(window.releaseSavedLookup));
  await page.evaluate(async () => {
    testTab.url = "https://newyork.craigslist.org/cto/d/test/888.html";
    await showListing();
    releaseSavedLookup();
    await oldSavedLookup;
    findSavedListing = originalSavedFind;
  });
  await assertSavedEntry();
  assert.equal(await page.evaluate(() => currentSavedReport.vehicle.postId), "888");
  await generate("999");
  await page.evaluate(() => { window.pauseNextSave = true; });
  await bookmarkState(false);
  await page.locator("#bookmarkReport").click();
  await page.waitForFunction(() => Boolean(window.releasePausedSave));
  await generate("1000", "Prius");
  await page.evaluate(() => window.releasePausedSave());
  await page.waitForFunction(async () => (await readSavedTestStorage())["carclarity.savedReports"].some(report => report.vehicle.postId === "999"));
  assert.equal(storage["carclarity.savedReports"].some(report => report.vehicle.postId === "1000"), false);
  assert.equal(await page.locator("#saveReportStatus").textContent(), "");
  await bookmarkState(false);
  assert.equal(await page.locator("#bookmarkReport").isEnabled(), true);

  // Saved limited-data controls are local to the snapshot; unsaving keeps it readable.
  await generate("1111", "Camry", 10000, true);
  await bookmarkState(false);
  await toggleBookmark(true);
  await page.evaluate(async () => {
    testTab.url = "https://newyork.craigslist.org/cto/d/test/1111.html";
    await showListing();
  });
  await assertSavedEntry();
  await page.getByRole("button", { name: "View report", exact: true }).click();
  const savedDeal = page.locator("#savedReportViewer .snapshot-dealAnalysis");
  await savedDeal.getByRole("button", { name: "Expand Deal analysis", exact: true }).click();
  await savedDeal.getByRole("button", { name: "Show me anyway", exact: true }).click();
  assert.equal(await savedDeal.locator(".snapshot-dealRating").isVisible(), true);
  assert.equal(await page.locator("#dealRating").evaluate(el => el.hidden), true);
  await toggleBookmark(false);
  assert.equal(await savedDeal.locator(".snapshot-dealRating").isVisible(), true);
  assert.equal(await page.locator("#savedListingNotice").evaluate(el => el.hidden), true);
  await page.getByRole("button", { name: "Back to saved reports", exact: true }).click();
  await page.getByRole("button", { name: "Back to home", exact: true }).click();
  assert.equal(await page.locator("#cachedReportHome").isVisible(), true);
  assert.equal(await page.locator("#cachedReportHome .review-card-toggle").count(), 8);
  await bookmarkState(false);
  await toggleBookmark(true);
  assert.equal(storage["carclarity.savedReports"].filter(report => report.vehicle.postId === "1111").length, 1);
  await assertSavedEntry();
  const safety = await page.evaluate(() => {
    const link = restoreSavedNode({ tag: "a", attrs: { id: "vehicleForm", href: "javascript:alert(1)", onclick: "alert(1)" }, children: ["Test"] }, "test-");
    return { href: link.getAttribute("href"), onclick: link.getAttribute("onclick"), id: link.id,
      script: restoreSavedNode({ tag: "script", children: ["alert(1)"] }, "test-") };
  });
  assert.deepEqual(safety, { href: null, onclick: null, id: "test-vehicleForm", script: null });
  await page.evaluate(async () => {
    const legacy = (await readSavedTestStorage())["carclarity.savedReports"][0];
    delete legacy.layout;
    openSavedReport(legacy);
  });
  assert.equal(await page.locator("#savedReportViewer .review-card-toggle").count(), 7);
  assert.deepEqual(await page.locator("#savedReportViewer .review-card:not(.review-card-minimized) h2").evaluateAll(headings => headings.map(heading => heading.firstChild.textContent.trim())), ["Clarity report"]);
  await page.locator(".panel-settings > summary").click();
  await page.locator("#debugMode").check();
  assert.equal(await page.locator("#savedReportViewer .saved-report-debug").isVisible(), true);
  assert.match(await page.locator("#savedReportViewer .saved-report-debug pre").textContent(), /generationStartedAt|generatedAt/);
  await page.locator("#debugMode").uncheck();
  assert.equal(await page.locator("#savedReportViewer .saved-report-debug").isVisible(), false);
  await page.evaluate(() => setSaveableReport({ vehicle: { year: 2020, make: "Toyota", model: "Camry", listingUrl: "https://example.com/car/123" }, summary: "Unsupported test" }));
  await page.evaluate(() => setSavedView(null));
  assert.equal(await page.locator("#bookmarkReport").isDisabled(), true);
  if (process.env.CARCLARITY_SCREENSHOT) await page.screenshot({ path: process.env.CARCLARITY_SCREENSHOT, fullPage: true });
  await page.evaluate(() => {
    setSavedView(null);
    const listing = { tabId: 1, listingUrl: "https://newyork.craigslist.org/cto/d/test/2222.html", postId: "2222",
      year: 2020, make: "Toyota", model: "Camry", mileageMiles: 100000, askingPriceUsd: 10000, sellerSpecs: {}, sellerDescription: "" };
    activeListing = listing;
    for (const autoDetected of [false, true]) {
      confirmedByTab.set(1, { listingUrl: listing.listingUrl, vehicle: { year: 2020, make: "Toyota", model: "Camry", autoDetected } });
      showListingJson(listing);
      if (!quickReportButton.parentElement.hidden) throw new Error("Confirmed vehicles must hide 1-Click");
    }
    confirmedByTab.delete(1);
    showListingJson(listing);
    if (quickReportButton.parentElement.hidden) throw new Error("Unconfirmed vehicles must keep 1-Click available");
  });
  // The actual extraction and confirmation flow handles an omitted catalog prefix.
  await page.evaluate(async () => {
    testTab.url = "https://www.craigslist.org/view/d/white-plains-2014-subaru-crosstrek/hBGZCDMUu8Pw54FqA3B5Ut";
    const template = document.createElement("template");
    template.innerHTML = '<div class="breadcrumbs"><span class="category"><a href="/search/cta?cat=cto">cars</a></span></div>' +
      '<div class="postingtitletext"><span id="titletextonly">2014 Subaru Crosstrek, manual</span><span class="price">$10,000</span></div>' +
      '<div class="attrgroup"><span class="year">2014</span><span class="makemodel">subaru crosstrek premium</span>' +
      '<span class="attr">odometer: 73,500</span><span class="attr">transmission: manual</span><span class="attr">type: SUV</span></div>' +
      '<div id="postingbody">Manual transmission; A/C needs attention.</div><p class="postinginfo">post id: 8011037403</p>';
    testListing = readCraigslistListing(1, template.content, testTab.url);
    getVehicleModels = async () => ["Legacy", "Outback", "Forester", "Impreza", "XV CrossTrek", "BRZ", "B9 Tribeca"]
      .map(Model_Name => ({ Model_Name, Make_Name: "SUBARU" }));
    findVehicle = testOriginalFindVehicle;
    requestIssues = async () => [];
    await showListing();
  });
  assert.equal(await page.locator("#model").inputValue(), "XV CrossTrek");
  assert.equal(await page.locator("#trim").inputValue(), "PREMIUM");
  assert.equal(await page.locator("#vehicleForm .vehicle-listing-link a").getAttribute("href"),
    "https://www.craigslist.org/view/d/white-plains-2014-subaru-crosstrek/hBGZCDMUu8Pw54FqA3B5Ut");
  assert.equal(await page.locator("#liveReportView > a#previewLink").count(), 0);
  await page.getByRole("button", { name: "Confirm vehicle", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("verificationStatus").textContent.includes("found in the NHTSA database"));
  assert.equal(await page.evaluate(() => getConfirmations(activeListing).vehicle.model), "XV CrossTrek");
  assert.match(await page.locator("#modelMatchDebug").textContent(), /Unique catalog alias/);
  assert.match(await page.locator("#savedReportDebug").textContent(), /savedCount/);
  if (visualDir) {
    await page.locator(".panel-settings > summary").click();
    await visualShot("settings");
    await page.evaluate(() => { testTab.url = "https://example.com/vehicles/used-cars"; });
    await page.setViewportSize({ width: 292, height: 390 });
    await page.goto(origin + "/popup/unsupported.html");
    await page.waitForFunction(() => document.getElementById("message").textContent.includes("example.com"));
    await visualShot("unsupported");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  assert.deepEqual(errors, []);
  assert.equal(externalRequests, 0);
});
