// Offline release checks across every model in the local bundles and ForCar catalog.
// Run from the repository root: node data-cleaning/check_market_release.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const base = path.join(root, "extension/data/listing-market");
const metadata = JSON.parse(fs.readFileSync(path.join(base, "index.json")));
const forcar = JSON.parse(fs.readFileSync(path.join(root, "extension/data/forcar-market.json")));
const elements = new Map();
function element() {
  return { hidden: false, textContent: "", children: [], dataset: {}, attributes: {},
    addEventListener() {}, setAttribute(key, value) { this.attributes[key] = value; },
    append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = items; } };
}
const document = { createElement: element, getElementById(id) {
  if (!elements.has(id)) elements.set(id, element());
  return elements.get(id);
} };
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const context = vm.createContext({ document, TextEncoder, crypto: require("node:crypto").webcrypto,
  chrome: { runtime: { getURL: (url) => "extension/" + url } },
  fetch: async (url) => ({ ok: true, json: async () => JSON.parse(fs.readFileSync(path.join(root, url))) }),
  identityKey: (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, ""),
  formatUsd: (value) => currency.format(value), setLookupStatus() {}, showUnavailableElements() {},
  currentSellerConcerns: async () => [],
  researchText(parent, tag, text) { const node = element(); node.textContent = text; parent.append(node); return node; }
});
for (const file of ["research/market-pricing.js", "deal-evaluation.js", "panel/seller-issues.js",
  "panel/deal-benchmark.js", "panel/listing-red-flags.js", "panel/clarity-report.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, "extension", file), "utf8"), context);
}
// Use the extension's actual make list, excluding motorcycles, RVs and commercial makes.
const extractor = fs.readFileSync(path.join(root, "extension/content/content.js"), "utf8");
const allowedNames = JSON.parse(extractor.match(/const makes = (\[[\s\S]*?\n  \]);/)[1]);
const aliases = JSON.parse(extractor.match(/const aliases = (\{[\s\S]*?\n  \});/)[1]);
const supportedMakes = new Set([...allowedNames, ...Object.values(aliases)].map(context.priceMakeKey));

const groups = new Map();
const cases = new Map();
const makeNames = new Map(forcar.records.map((row) => [context.priceIdentity(row[1]), row[1]]));
let observations = 0;
for (const [make, file] of Object.entries(metadata.files)) {
  const raw = JSON.parse(fs.readFileSync(path.join(base, file))).records;
  assert.ok(raw.every((row) => row.length === metadata.fields.length), file + " schema");
  const rows = raw.map((row) => Object.fromEntries(metadata.fields.map((field, index) => [field, row[index]])));
  observations += rows.length;
  groups.set(make, rows);
  const models = new Map();
  for (const row of rows) {
    assert.ok(Number.isFinite(row.price) && row.price >= 500 && row.price <= 200000, file + " price");
    assert.ok(Number.isFinite(row.mileage) && row.mileage >= 0 && row.mileage <= 500000, file + " mileage");
    if (!models.has(row.model)) models.set(row.model, new Map());
    const years = models.get(row.model);
    if (!years.has(row.year)) years.set(row.year, []);
    years.get(row.year).push(row);
  }
  for (const [model, years] of models) {
    const sample = [...years.values()].sort((a, b) => b.length - a.length || b[0].year - a[0].year)[0];
    sample.sort((a, b) => a.mileage - b.mileage);
    const row = sample[Math.floor(sample.length / 2)];
    cases.set(make + ":" + context.priceModelKey(model), { make: makeNames.get(make) || make, model,
      year: row.year, trim: row.trim, mileageMiles: row.mileage, askingPriceUsd: row.price, postId: row.id,
      drivetrain: row.drive, sellerSpecs: { fuelType: row.fuel, bodyStyle: row.body, transmission: row.transmission } });
  }
}
assert.equal(observations, metadata.listingCount);
const bundledModels = cases.size;
// Include models covered only by the aggregate fallback, not just popular local models.
const aggregateCases = new Map();
for (const [year, make, model, price, mileage, count] of forcar.records) {
  const key = context.priceIdentity(make) + ":" + context.priceModelKey(model);
  if (!supportedMakes.has(context.priceMakeKey(make)) || !(price > 0) || !Number.isInteger(year) || year < 1984 || year > new Date().getFullYear() + 1) continue;
  if (!aggregateCases.has(key) || count > aggregateCases.get(key).count) {
    aggregateCases.set(key, { make, model, year, askingPriceUsd: price, mileageMiles: mileage, count, sellerSpecs: {} });
  }
}
for (const [key, value] of aggregateCases) if (!cases.has(key)) cases.set(key, value);

const results = { makes: {}, bundledModels, totalModels: cases.size, observations,
  primary: 0, fallback: 0, unavailable: 0, unavailableModels: [], limited: 0, reports: 0, priceBoundaryChecks: 0, variantChecks: 0 };

async function checkReport(vehicle, prices) {
  const redFlags = await context.showListingRedFlags(vehicle, null, Promise.resolve(prices));
  await context.showClarityReport(vehicle, [], prices, redFlags);
  const text = elements.get("clarityReportText").textContent;
  assert.ok(text && !/undefined|NaN|Infinity|Price check:|Red flags:/.test(text), vehicle.listingUrl);
  assert.equal(text.includes("didn’t detect any listing red flags"), redFlags.flags.length === 0);
  for (const flag of redFlags.flags) {
    if (["Unusually low price", "High asking price", "Unusually high mileage", "Unusually low mileage"].includes(flag.name)) {
      assert.ok(text.includes(flag.name.toLowerCase()), flag.name + " missing from report");
    }
  }
  results.reports++;
  return redFlags;
}

async function main() {
  for (const [key, input] of cases) {
    const vehicle = { ...input, tabId: 1, listingUrl: "release-check://" + key, sellerDescription: "", postTitle: "" };
    const prices = await context.showDealBenchmark(vehicle);
    assert.ok(prices, "Price lookup threw for " + key);
    if (!results.makes[input.make]) results.makes[input.make] = { models: 0, primary: 0, fallback: 0, unavailable: 0 };
    const make = results.makes[input.make];
    make.models++;
    const type = prices.match?.source === "listings" ? "primary" : prices.match ? "fallback" : "unavailable";
    results[type]++; make[type]++;
    if (type === "unavailable") results.unavailableModels.push({ make: input.make, model: input.model, year: input.year });
    if (prices.lowConfidence) results.limited++;
    await checkReport(vehicle, prices);
    if (prices.rating) {
      const { comparisonPrice, estimatedRange, highPriceCutoff } = prices.rating;
      assert.ok(estimatedRange.min > 0 && estimatedRange.max > estimatedRange.min, key + " range");
      for (const ask of [estimatedRange.min * 0.5, estimatedRange.min,
        (estimatedRange.min + estimatedRange.max) / 2, highPriceCutoff + comparisonPrice * 0.1]) {
        if (ask / comparisonPrice < 0.1 || ask / comparisonPrice > 5) continue;
        const rating = context.rateAskingPrice(ask, comparisonPrice, estimatedRange);
        assert.ok(rating, key + " rating");
        context.renderDealRating(rating, currency, prices.lowConfidence);
        const summary = vm.runInContext("currentDealSummary", context);
        const updated = { ...prices, rating, summary };
        const flags = await checkReport({ ...vehicle, askingPriceUsd: ask }, updated);
        assert.equal(flags.flags.some((flag) => flag.name === "Unusually low price"), ask < estimatedRange.min * 0.75, key + " low flag");
        assert.equal(flags.flags.some((flag) => flag.name === "High asking price"), ask > highPriceCutoff, key + " high flag");
        const angle = context.dealGaugePosition(rating).angle;
        assert.ok(Number.isFinite(angle) && angle >= -90 && angle <= 90, key + " pointer");
        results.priceBoundaryChecks++;
      }
    }
    const missingMileage = await context.showDealBenchmark({ ...vehicle, mileageMiles: null });
    assert.ok(missingMileage, key + " missing-mileage exception");
    if (missingMileage.rating) assert.equal(missingMileage.lowConfidence, true, key + " missing-mileage confidence");
    const missingPrice = await context.showDealBenchmark({ ...vehicle, askingPriceUsd: null });
    assert.equal(missingPrice.rating, null, key + " missing-price rating");
    if (make.models % 20 === 0) process.stdout.write("Checked " + input.make + ": " + make.models + " models\n");
  }
  // Exercise the split model/trim form for every catalog family with an explicit child model.
  for (const [make, rows] of groups) {
    const names = [...new Set(rows.map((row) => row.model))];
    for (const child of names) {
      const parent = names.filter((name) => child.toLowerCase().startsWith(name.toLowerCase() + " "))
        .sort((a, b) => b.length - a.length)[0];
      if (!parent) continue;
      const row = rows.find((item) => item.model === child);
      const input = { make, model: parent, trim: child.slice(parent.length).trim(), year: row.year,
        mileageMiles: row.mileage, sellerSpecs: { fuelType: row.fuel } };
      const selected = context.selectComparableListings(rows, input);
      for (const record of selected.diagnostics.selection?.rows || []) {
        assert.ok(context.priceModelKey(record.model) === context.priceModelKey(child) ||
          context.priceTrim(record.trim) === context.priceTrim(input.trim), child + " variant mismatch");
      }
      const priced = await context.showDealBenchmark({ ...input, askingPriceUsd: row.price,
        postId: row.id, listingUrl: "release-variant://" + make + "/" + child });
      if (priced?.match?.source === "forcar") {
        assert.equal(context.priceModelKey(priced.match.model), context.priceModelKey(child), child + " base-model fallback");
      }
      results.variantChecks++;
    }
  }
  results.makeCount = Object.keys(results.makes).length;
  console.log("RELEASE_RESULT " + JSON.stringify(results));
  console.log("Offline checks only. Seller AI, NHTSA network calls, and native browser rendering were not exercised.");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
