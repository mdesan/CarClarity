const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "../..");
const context = vm.createContext({ console });
vm.runInContext(fs.readFileSync(path.join(root, "extension/research/market-pricing.js"), "utf8"), context);
vm.runInContext(fs.readFileSync(path.join(root, "extension/deal-evaluation.js"), "utf8"), context);
const vehicle = { year: 2020, make: "Toyota", model: "Camry", mileageMiles: 100000,
  sellerSpecs: { fuelType: "gas", bodyStyle: "sedan" } };
function listings(count = 25, extra = {}) {
  return Array.from({ length: count }, (_, index) => ({ id: String(index), year: 2020, model: "Camry",
    price: 10000 + index * 100, mileage: 90000 + index * 500, trim: "le", fuel: "gas",
    drive: "fwd", body: "sedan", transmission: "automatic", ...extra }));
}

test("quartiles resist a single extreme advertisement", () => {
  const rows = listings();
  rows[24].price = 150000;
  const result = context.selectComparableListings(rows, vehicle).match;
  assert.equal(result.averagePriceUsd, 11200);
  assert.ok(result.estimatedRange.max < 13000);
});

test("higher mileage uses different observed comparables, not a fixed discount", () => {
  const rows = [...listings(25, { mileage: 100000, price: 15000 }),
    ...listings(25, { mileage: 200000, price: 8000 }).map((row) => ({ ...row, id: "high" + row.id }))];
  assert.equal(context.selectComparableListings(rows, vehicle).match.averagePriceUsd, 15000);
  assert.equal(context.selectComparableListings(rows, { ...vehicle, mileageMiles: 200000 }).match.averagePriceUsd, 8000);
});

test("known fuel, transmission, drive and body conflicts are excluded", () => {
  const rows = [...listings(), ...listings(25, { price: 50000, fuel: "hybrid" }),
    ...listings(25, { price: 50000, body: "coupe" }), ...listings(25, { price: 50000, drive: "rwd" }),
    ...listings(25, { price: 50000, transmission: "manual" })];
  const input = { ...vehicle, drivetrain: "FWD", sellerSpecs: { ...vehicle.sellerSpecs, transmission: "automatic" } };
  assert.equal(context.selectComparableListings(rows, input).match.listingCount, 25);
});

test("sales wording cannot override a decoded hybrid or invent a plug-in", () => {
  const preferences = context.comparablePreferences({ ...vehicle, postTitle: "Toyota Camry gas saver in prime condition" },
    { specs: { electrification: "HEV (Hybrid Electric Vehicle)", fuelType: "Gasoline" } });
  assert.equal(preferences.fuel, "hybrid");
  assert.equal(context.priceFuel("gas car in prime condition"), "gas");
});

test("listing and VIN are excluded; the asking price cannot move the estimate", () => {
  const rows = listings();
  rows[0].vehicleHash = "same-vin";
  const input = { ...vehicle, postId: "1", askingPriceUsd: 9000 };
  const first = context.selectComparableListings(rows, input, null, "same-vin");
  const second = context.selectComparableListings(rows, { ...input, askingPriceUsd: 50000 }, null, "same-vin");
  assert.equal(first.match.listingCount, 23);
  assert.equal(first.match.averagePriceUsd, second.match.averagePriceUsd);
});

test("exact trims are preferred and unknown trim fallbacks are disclosed", () => {
  const rows = [...listings(20, { trim: "le", price: 10000 }), ...listings(20, { trim: "xse", price: 20000 })];
  assert.equal(context.selectComparableListings(rows, { ...vehicle, trim: "XSE" }).match.averagePriceUsd, 20000);
  assert.ok(context.selectComparableListings(listings(), { ...vehicle, trim: "XSE" }).match.lowConfidence);
});

test("trim search looks beyond the nearest mixed-trim group before falling back", () => {
  const nearbyOtherTrim = listings(25, { mileage: 100000, trim: "le", price: 10000 });
  const sameTrim = listings(22, { mileage: 125000, trim: "xse", price: 20000 });
  const result = context.selectComparableListings([...nearbyOtherTrim, ...sameTrim], { ...vehicle, trim: "XSE" });
  assert.equal(result.match.averagePriceUsd, 20000);
  assert.equal(result.match.listingCount, 22);
  assert.equal(result.diagnostics.selection.stage.trimMatched, true);
  assert.equal(result.diagnostics.selection.stage.mileageWindow, 35000);
  assert.ok(!result.match.warnings.some((warning) => warning.includes("other trims")));
  assert.ok(result.match.lowConfidence); // A remaining mileage gap is still disclosed.
});

test("a closer sample is not widened just to remove a small-sample warning", () => {
  const rows = [...listings(8, { mileage: 100000 }), ...listings(14, { mileage: 121000 })];
  const result = context.selectComparableListings(rows, vehicle);
  assert.equal(result.match.listingCount, 8);
  assert.equal(result.match.lowConfidence, true);
  assert.equal(result.diagnostics.selection.stage.yearGap, 0);
  assert.equal(result.diagnostics.selection.stage.mileageWindow, 20000);
});

test("exact model year takes priority over a larger adjacent-year trim sample", () => {
  const exact = listings(15, { mileage: 100000, trim: "le", price: 10000 });
  const adjacent = listings(30, { year: 2021, mileage: 100000, trim: "xse", price: 20000 });
  const result = context.selectComparableListings([...exact, ...adjacent], { ...vehicle, trim: "XSE" });
  assert.equal(result.match.averagePriceUsd, 10000);
  assert.equal(result.match.listingCount, 15);
  assert.ok(result.match.warnings.some((warning) => warning.includes("other trims")));
});

test("known model-plus-trim variants select their own catalog records", () => {
  for (const [model,trim,variant] of [["Civic","Si","Civic Si"], ["Civic","Type R","Civic Type R"], ["Prius","Prime","Prius Prime"]]) {
    const fuel = trim === "Prime" ? "plug-in hybrid" : "gas";
    const rows = [...listings(25,{model,price:10000,fuel}), ...listings(25,{model:variant,trim:"",price:20000,fuel})];
    const input = {...vehicle,model,trim,sellerSpecs:{fuelType:fuel}};
    const result = context.selectComparableListings(rows,input);
    assert.equal(result.match.averagePriceUsd,20000);
    assert.equal(result.diagnostics.selection.stage.trimMatched,true);
    assert.ok(result.diagnostics.selection.rows.every(row=>row.model===variant));
    const ordinary=context.selectComparableListings(rows,{...input,trim:null});
    assert.ok(ordinary.diagnostics.selection.rows.every(row=>row.model===model));
  }
});

test("equivalent body labels match, and VIN body style takes priority", () => {
  const pickup=context.selectComparableListings(listings(25,{body:"pickup"}),
    {...vehicle,sellerSpecs:{bodyStyle:"truck",fuelType:"gas"}});
  assert.equal(pickup.match.listingCount,25);
  const rows=[...listings(25,{body:"sedan",price:10000}),...listings(25,{body:"convertible",price:20000})];
  const decoded=context.selectComparableListings(rows,vehicle,{specs:{bodyStyle:"Convertible/Cabriolet"}});
  assert.equal(decoded.match.averagePriceUsd,20000);
  assert.equal(context.priceBody("Sport Utility Vehicle (SUV)/Multi-Purpose Vehicle (MPV)"),"suv");
  assert.equal(context.priceBody("Sedan/Saloon"),"sedan");
});

test("invalid inputs and malformed numeric rows cannot produce a price range", () => {
  assert.equal(context.selectComparableListings(listings(),{...vehicle,year:5000}).match,null);
  assert.equal(context.selectComparableListings(listings(25,{mileage:null}),vehicle).match,null);
  assert.equal(context.selectComparableListings(listings(25,{price:"10000"}),vehicle).match,null);
  for(const range of [{min:0,max:10000},{min:11000,max:9000},{min:NaN,max:12000},{min:10000,max:10000}]) {
    assert.equal(context.rateAskingPrice(10000,10000,range),null);
  }
});

test("title status does not affect the comparison", () => {
  const ordinary = context.selectComparableListings(listings(), vehicle).match;
  const rebuilt = context.selectComparableListings(listings(), { ...vehicle, sellerSpecs: { ...vehicle.sellerSpecs, titleStatus: "rebuilt" } }).match;
  assert.deepEqual(ordinary, rebuilt);
});

test("adjacent years and absent mileage lower confidence; distant years are not used", () => {
  assert.ok(context.selectComparableListings(listings(25, { year: 2021 }), vehicle).match.lowConfidence);
  assert.equal(context.selectComparableListings(listings(25, { year: 2023 }), vehicle).match, null);
  assert.ok(context.selectComparableListings(listings(), { ...vehicle, mileageMiles: null }).match.lowConfidence);
  const sparse = context.selectComparableListings(listings(4), vehicle).match;
  assert.ok(sparse.lowConfidence);
  assert.equal(sparse.rangeFloorPercent, 20);
  assert.equal(context.selectComparableListings([], vehicle).match, null);
});

test("rounding keeps the minimum range width and rating boundaries agree", () => {
  const result = context.selectComparableListings(listings(25, { price: 10020 }), vehicle).match;
  assert.ok(result.estimatedRange.min <= 10020 * 0.95);
  assert.ok(result.estimatedRange.max >= 10020 * 1.05);
  const rate = (ask) => context.rateAskingPrice(ask, 10000, { min: 9000, max: 11000 });
  assert.equal(rate(8999).rating, "Below band");
  assert.equal(rate(9000).rating, "Within band");
  assert.equal(rate(11000).rating, "Within band");
  assert.equal(rate(11001).rating, "Above band");
  assert.equal(rate(11751).rating, "Well above band");
  assert.equal(rate(0), null);
});

test("ForCar fallback no longer invents a mileage discount", () => {
  const result = context.calculateDealRating(8000, 10000, 250000, 100000);
  assert.equal(result.comparisonPrice, 10000);
  assert.equal(result.mileageDiscount, 0);
  assert.ok(result.substantialGap);
});

test("gauge reserves grey for unusually low prices and maps each arc boundary", () => {
  const gauge = (ask) => context.dealGaugePosition({ askingPrice: ask, comparisonPrice: 10000,
    estimatedRange: { min: 9000, max: 11000 }, highPriceCutoff: 11750 });
  assert.equal(gauge(6749).segment, 0);
  assert.equal(gauge(6750).segment, 1);
  assert.equal(gauge(6750).angle, -72);
  assert.equal(gauge(9000).segment, 2);
  assert.equal(gauge(9000).angle, -9);
  assert.equal(gauge(11750).angle, 45);
  assert.equal(gauge(11751).segment, 3);
  assert.equal(gauge(100000).angle, 90);
  const angles = [500, 6750, 8000, 9000, 10000, 11750, 13000, 20000].map((ask) => gauge(ask).angle);
  assert.ok(angles.every((angle, index) => !index || angle >= angles[index - 1]));
});

test("the high-mileage Camry example lands in green without changing its range", () => {
  const range = { min: 3950, max: 5500 };
  const rating = context.rateAskingPrice(3400, 5000, range);
  const gauge = context.dealGaugePosition(rating);
  assert.equal(gauge.segment, 1);
  assert.ok(gauge.angle > -72 && gauge.angle < -9);
  assert.deepEqual(rating.estimatedRange, range);
});

test("catalog naming equivalents match without confusing longer model names", () => {
  assert.equal(context.priceModelKey("GLB-Class"), context.priceModelKey("GLB"));
  assert.equal(context.priceModelKey("Model 3"), context.priceModelKey("3"));
  assert.notEqual(context.priceModelKey("Camry"), context.priceModelKey("Camry Solara"));
});

function panelContext({ listingFailure = false, forcarFailure = false, deferred = false } = {}) {
  const elements = new Map();
  function element() {
    return { hidden: false, textContent: "", children: [], attributes: {}, dataset: {},
      addEventListener(event, handler) { this[event] = handler; }, setAttribute(key, value) { this.attributes[key] = value; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; } };
  }
  const document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  }, createElement: element };
  const fields = ["id", "year", "model", "price", "mileage", "trim", "fuel", "drive", "transmission", "body", "seller", "vehicleHash"];
  let release;
  const gate = deferred ? new Promise((resolve) => { release = resolve; }) : Promise.resolve();
  const ctx = vm.createContext({ console, document, TextEncoder,
    crypto: require("node:crypto").webcrypto, chrome: { runtime: { getURL: (url) => url } },
    identityKey: (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, ""),
    setLookupStatus() {}, showUnavailableElements() {},
    fetch: async (url) => {
      await gate;
      if (url.includes("forcar") && forcarFailure || url.includes("listing-market") && listingFailure) throw new Error("Missing file");
      const data = url.includes("forcar") ? { records: [[2020, "Toyota", "Camry", 15000, 100000, 100]] } :
        url.endsWith("index.json") ? { fields, files: { toyota: "toyota.json" }, dateRange: ["2026-11-01", new Date().toISOString().slice(0, 10)], methodUrl: "https://www.itl.nist.gov/div898/software/dataplot/refman2/auxillar/iqrange.htm" } :
          { records: listings().map((row) => fields.map((field) => row[field] || "")) };
      return { ok: true, json: async () => data };
    }
  });
  for (const filename of ["extension/research/market-pricing.js", "extension/deal-evaluation.js", "extension/panel/deal-benchmark.js"]) {
    vm.runInContext(fs.readFileSync(path.join(root, filename), "utf8"), ctx);
  }
  return { ctx, elements, release };
}

test("panel loads individual comparables and exposes its method and debug records", async () => {
  const { ctx, elements } = panelContext();
  const result = await ctx.showDealBenchmark({ ...vehicle, askingPriceUsd: 11200 });
  assert.equal(result.match.source, "listings");
  assert.equal(elements.get("dealRating").hidden, false);
  assert.equal(elements.get("dealDetails").hidden, false);
  assert.match(elements.get("dealMethod").textContent, /middle 50%/);
  assert.match(elements.get("forcarCalculation").textContent, /quartiles/);
  assert.equal(elements.get("dealRatingLabel").textContent, "Fair deal");
  assert.equal(elements.get("dealConfidence").hidden, true);
});

test("a missing individual source uses a clearly limited ForCar fallback", async () => {
  const { ctx, elements } = panelContext({ listingFailure: true });
  const result = await ctx.showDealBenchmark({ ...vehicle, askingPriceUsd: 15000 });
  assert.equal(result.match.source, "forcar");
  assert.equal(elements.get("dealRating").hidden, true);
  assert.equal(elements.get("dealDetails").hidden, true);
  assert.equal(elements.get("showDealRating").hidden, false);
  assert.match(elements.get("dealMethod").textContent, /No mileage or title discount/);
  assert.match(elements.get("dealBenchmarkStatus").textContent, /rough price estimate/);
  assert.equal(elements.get("dealConfidence").hidden, true);
  assert.match(elements.get("dealConfidenceNote").textContent, /rough estimate/);
  const range = elements.get("dealRange").textContent;
  assert.match(range, /13,125.*16,875/);
  elements.get("showDealRating").click();
  assert.equal(elements.get("dealRating").hidden, false);
  assert.equal(elements.get("dealDetails").hidden, false);
  assert.equal(elements.get("dealConfidence").hidden, false);
  assert.equal(elements.get("showDealRating").textContent, "Hide rating");
  assert.equal(elements.get("dealRange").textContent, range);
  elements.get("dealDetails").open = true;
  elements.get("showDealRating").click();
  assert.equal(elements.get("dealRating").hidden, true);
  assert.equal(elements.get("dealDetails").hidden, true);
  assert.equal(elements.get("dealDetails").open, false);
  assert.equal(elements.get("dealConfidence").hidden, true);
  assert.equal(elements.get("showDealRating").textContent, "Show me anyway");
  ctx.resetDealBenchmark();
  assert.equal(elements.get("dealConfidence").hidden, true);
  assert.equal(elements.get("dealConfidenceNote").textContent, "");
});

test("ForCar fallback resolves explicit variants and normalized names without downgrading to a base model", () => {
  const {ctx}=panelContext();
  const index=new Map();
  for(const [year,model,price]of [[2020,"Civic",10000],[2020,"Civic Type R",30000],[2021,"GLB-Class",23000]]) {
    const make=model.startsWith("Civic")?"Honda":"Mercedes-Benz";
    index.set(ctx.marketKey(year,make,model),{year,make,model,averagePriceUsd:price,listingCount:30});
  }
  assert.equal(ctx.findMarketMatch(index,{year:2020,make:"Honda",model:"Civic",trim:"Type R"}).averagePriceUsd,30000);
  assert.equal(ctx.findMarketMatch(index,{year:2021,make:"Mercedes-Benz",model:"GLB"}).model,"GLB-Class");
  assert.equal(ctx.findMarketMatch(index,{year:2010,make:"Honda",model:"Civic",trim:"Type R"}),null);
  index.set(ctx.marketKey(2020,"Mclaren","720S"),{year:2020,make:"Mclaren",model:"720S",averagePriceUsd:190000,listingCount:30});
  assert.equal(ctx.findMarketMatch(index,{year:2020,make:"McLaren Automotive",model:"720S"}).model,"720S");
  assert.equal(ctx.priceMakeKey("mclarenautomotive"),ctx.priceMakeKey("McLaren Automotive"));
  assert.notEqual(ctx.priceMakeKey("BMW"),ctx.priceMakeKey("BMW Alpina"));
});

test("good-deal and unusually-low labels follow the displayed gauge color", () => {
  const { ctx, elements } = panelContext();
  const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const rating = context.rateAskingPrice(8000, 10000, { min: 9000, max: 11000 });
  ctx.renderDealRating(rating, usd, false);
  assert.equal(elements.get("dealRatingLabel").textContent, "Good deal");
  ctx.renderDealRating(rating, usd, true);
  assert.equal(elements.get("dealRatingLabel").textContent, "Lower asking price");
  assert.match(elements.get("dealConfidenceNote").textContent, /rough estimate/);
  ctx.renderDealRating(context.rateAskingPrice(6000, 10000, { min: 9000, max: 11000 }), usd, false);
  assert.equal(elements.get("dealRatingLabel").textContent, "Unusually low price");
});

test("individual listings still work when ForCar cannot load", async () => {
  const { ctx } = panelContext({ forcarFailure: true });
  assert.equal((await ctx.showDealBenchmark({ ...vehicle, askingPriceUsd: 11200 })).match.source, "listings");
});

test("switching listings during loading cannot display the earlier asking price", async () => {
  const { ctx, elements, release } = panelContext({ deferred: true });
  const earlier = ctx.showDealBenchmark({ ...vehicle, askingPriceUsd: 9000, listingUrl: "first" });
  const latest = ctx.showDealBenchmark({ ...vehicle, askingPriceUsd: 11200, listingUrl: "second" });
  release();
  await Promise.all([earlier, latest]);
  assert.equal(elements.get("dealGaugePrice").textContent, "$11,200");
});

test("both missing sources leave the rating unavailable", async () => {
  const { ctx, elements } = panelContext({ listingFailure: true, forcarFailure: true });
  await ctx.showDealBenchmark({ ...vehicle, askingPriceUsd: 11200 });
  assert.equal(elements.get("dealRating").hidden, true);
  assert.match(elements.get("dealBenchmarkStatus").textContent, /couldn’t find/);
});

test("title wording flags a title problem without treating a rebuilt engine as one", () => {
  const { ctx } = panelContext();
  ctx.findSellerIssues = () => [];
  ctx.formatUsd = (value) => "$" + value;
  vm.runInContext(fs.readFileSync(path.join(root, "extension/panel/listing-red-flags.js"), "utf8"), ctx);
  const flagged = (text) => ctx.checkListingRedFlags({ ...vehicle, sellerDescription: text }, null, null).flags
    .some((flag) => flag.name === "Title needs attention");
  assert.ok(flagged("Rebuilt title. Runs well."));
  assert.ok(flagged("No title."));
  assert.equal(flagged("Rebuilt engine. Clean title."), false);
  assert.equal(flagged("Not a salvage title."), false);
});

function redFlagContext() {
  const { ctx } = panelContext();
  ctx.findSellerIssues = () => [];
  ctx.formatUsd = (value) => "$" + value;
  ctx.researchText = (parent, tag, text) => {
    const element = ctx.document.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
  };
  vm.runInContext(fs.readFileSync(path.join(root, "extension/panel/listing-red-flags.js"), "utf8"), ctx);
  return ctx;
}

test("price red flags agree with the grey and red gauge segments", () => {
  const ctx = redFlagContext();
  for (const ask of [6749, 6750, 8000, 10000, 11200, 11750, 11751]) {
    const rating = ctx.rateAskingPrice(ask, 10000, { min: 9000, max: 11000 });
    const priceData = { match: { source: "listings" }, rating, lowConfidence: false };
    const result = ctx.checkListingRedFlags({ ...vehicle, askingPriceUsd: ask }, null, priceData);
    const names = result.flags.map((flag) => flag.name);
    assert.equal(names.includes("Unusually low price"), ask < 6750);
    assert.equal(names.includes("High asking price"), ask > 11750);
  }
});

test("limited-data price flags are qualified instead of silently suppressed", () => {
  const ctx = redFlagContext();
  for (const ask of [6000, 13000]) {
    const priceData = { match: { source: "forcar", listingCount: 5 }, lowConfidence: true,
      rating: ctx.rateAskingPrice(ask, 10000, { min: 9000, max: 11000 }) };
    const flag = ctx.checkListingRedFlags({ ...vehicle, askingPriceUsd: ask }, null, priceData).flags
      .find((flag) => ["Unusually low price", "High asking price"].includes(flag.name));
    assert.ok(flag);
    assert.match(flag.message, /comparison data is limited/);
    assert.match(flag.evidence, /estimated range \$9000–\$11000/);
  }
});

test("missing, stale and payment prices cannot create misleading price flags", () => {
  const ctx = redFlagContext();
  const priceData = { match: { source: "listings" },
    rating: ctx.rateAskingPrice(6000, 10000, { min: 9000, max: 11000 }) };
  const priceFlags = (input, data) => ctx.checkListingRedFlags(input, null, data).flags
    .filter((flag) => ["Unusually low price", "High asking price"].includes(flag.name));
  assert.equal(priceFlags({ ...vehicle, askingPriceUsd: 6000 }, null).length, 0);
  assert.equal(priceFlags({ ...vehicle, askingPriceUsd: 13000 }, priceData).length, 0);
  assert.equal(priceFlags({ ...vehicle, askingPriceUsd: 6000, sellerDescription: "$6000 down payment" }, priceData).length, 0);
});

test("the same odometer reading can be typical for one model and unusual for another", () => {
  const camrys = listings(30).map((row, index) => ({ ...row, mileage: 100000 + index * 3000 }));
  const rovers = listings(30).map((row, index) => ({ ...row, model: "Range Rover", mileage: 30000 + index * 2000 }));
  const camry = context.selectComparableListings(camrys, { ...vehicle, mileageMiles: 150000 });
  const rover = context.selectComparableListings(rovers,
    { ...vehicle, make: "Land Rover", model: "Range Rover", mileageMiles: 150000 });
  assert.equal(camry.mileageAssessment.direction, null);
  assert.equal(rover.mileageAssessment.direction, "high");
  assert.equal(rover.match, null); // Mileage caution survives even without close price comparables.
});

test("model mileage cautions require enough exact-year data and a meaningful difference", () => {
  assert.equal(context.selectComparableListings(listings(19), { ...vehicle, mileageMiles: 200000 }).mileageAssessment.usable, false);
  assert.equal(context.selectComparableListings(listings(25, { year: 2021 }), vehicle).mileageAssessment.usable, false);
  assert.equal(context.selectComparableListings(listings(), { ...vehicle, mileageMiles: null }).mileageAssessment.usable, false);
  assert.equal(context.selectComparableListings(listings(), { ...vehicle, mileageMiles: 85000 }).mileageAssessment.direction, null);
  assert.equal(context.selectComparableListings(listings(), { ...vehicle, mileageMiles: 20000 }).mileageAssessment.direction, "low");
});

test("model mileage distribution excludes the current vehicle", () => {
  const result = context.selectComparableListings(listings(20), { ...vehicle, postId: "0", mileageMiles: 200000 });
  assert.equal(result.mileageAssessment.listingCount, 19);
  assert.equal(result.mileageAssessment.usable, false);
});

test("high and low mileage cautions reach red flags with sample evidence", () => {
  const ctx = redFlagContext();
  for (const [mileage, name] of [[200000, "Unusually high mileage"], [20000, "Unusually low mileage"]]) {
    const input = { ...vehicle, mileageMiles: mileage };
    const data = ctx.selectComparableListings(listings(), input);
    const result = ctx.checkListingRedFlags(input, null, data);
    const flag = result.flags.find((flag) => flag.name === name);
    assert.ok(flag);
    assert.match(flag.evidence, /25 listings for the 2020 Toyota Camry/);
    assert.equal(ctx.checkListingRedFlags({ ...input, mileageMiles: 100000 }, null, data).flags
      .some((flag) => flag.name === name), false);
  }
});

test("model mileage survives both aggregate fallback and absent price matches", async () => {
  const input = { ...vehicle, askingPriceUsd: 15000, mileageMiles: 300000 };
  const normal = panelContext();
  const fallback = await normal.ctx.showDealBenchmark(input);
  assert.equal(fallback.match.source, "forcar");
  assert.equal(fallback.mileageAssessment.direction, "high");
  const noForcar = panelContext({ forcarFailure: true });
  const unmatched = await noForcar.ctx.showDealBenchmark(input);
  assert.equal(unmatched.match, null);
  assert.equal(unmatched.mileageAssessment.direction, "high");
});

test("EV driving range is not mistaken for mileage, including the Tesla wording", () => {
  const ctx = redFlagContext();
  for (const sellerDescription of ["Has Driving RANGE of 200miles at100%", "200 miles of electric range", "Range: 200 miles; odometer 104,000 miles"]) {
    const result = ctx.checkListingRedFlags({ ...vehicle, mileageMiles: 104000, sellerDescription }, null, null);
    assert.equal(result.flags.some((flag) => flag.name === "Mileage needs checking"), false);
  }
  const conflict = ctx.checkListingRedFlags({ ...vehicle, mileageMiles: 104000,
    sellerDescription: "Range of 200 miles and odometer 40,000 miles" }, null, null);
  assert.ok(conflict.flags.some((flag) => flag.name === "Mileage needs checking"));
});

test("red-flag lookup returns the final price flags and discards an old listing", async () => {
  const ctx = redFlagContext();
  let release;
  const earlier = ctx.showListingRedFlags({ ...vehicle, askingPriceUsd: 6000 }, null,
    new Promise((resolve) => { release = resolve; }));
  const input = { ...vehicle, askingPriceUsd: 13000 };
  const result = await ctx.showListingRedFlags(input, null, Promise.resolve({ match: { source: "listings" },
    rating: ctx.rateAskingPrice(13000, 10000, { min: 9000, max: 11000 }) }));
  assert.ok(result.flags.some((flag) => flag.name === "High asking price"));
  release(null);
  assert.equal(await earlier, null);
});

function reportContext() {
  const ctx = redFlagContext();
  ctx.currentSellerConcerns = async () => [];
  ctx.currentRepairResult = async () => null;
  vm.runInContext(fs.readFileSync(path.join(root, "extension/panel/clarity-report.js"), "utf8"), ctx);
  return ctx;
}

test("seller questions belong to triggered red flags and name the missing details", () => {
  const ctx = redFlagContext();
  const complete = { ...vehicle, askingPriceUsd: 10000, vin: "1HGCM82633A123456", sellerSpecs: { titleStatus: "clean" } };
  assert.equal(ctx.checkListingRedFlags(complete, null, null).flags.length, 0);
  const missing = ctx.checkListingRedFlags({ ...complete, vin: null, sellerSpecs: {} }, null, null).flags;
  assert.equal(missing.length, 1);
  assert.equal(missing[0].name, "Important details missing");
  assert.equal(missing[0].question, "Could you provide the title status and the VIN?");
  assert.equal(missing[0].message, "The listing doesn’t include title status and a VIN.");
  const vinOnly = ctx.checkListingRedFlags({ ...complete, vin: null }, null, null).flags[0];
  assert.equal(vinOnly.question, "Could you provide the VIN?");
  assert.equal(vinOnly.displayName, "Details to confirm");
  const payment = ctx.checkListingRedFlags({ ...complete, sellerDescription: "$500 down payment" }, null, null).flags;
  assert.match(payment.find(flag => flag.name === "Price may be a payment").question, /full purchase price/);
  for (const flag of [...missing, ...payment]) assert.equal(typeof flag.question, "string");
});

test("brief report includes current flags, the displayed price label/range and buyer observations", async () => {
  const ctx = reportContext();
  const input = { ...vehicle, listingUrl: "tesla-example", make: "TESLA", model: "Model 3", mileageMiles: 104000, askingPriceUsd: 10999 };
  const priceData = { summary: { label: "Unusually low price", lowConfidence: true, estimatedRange: { min: 18000, max: 22000 } } };
  await ctx.showClarityReport(input, [{ name: "Bumper damage" }], priceData,
    { flags: [{ name: "Unusually low price" }, { name: "Unusually high mileage" }] });
  const text = ctx.document.getElementById("clarityReportText").textContent;
  assert.match(text, /2020 Tesla Model 3 with 104,000 miles/);
  assert.match(text, /could be a good deal at \$10999, but it is unusually cheap compared with similar cars/);
  assert.match(text, /similar asking prices at \$18000–\$22000, but our comparison data is limited/);
  assert.match(text, /We flagged an unusually low price and unusually high mileage for a closer look/);
  assert.match(text, /bumper damage/);
  assert.ok(text.split(/\s+/).length < 100);
  assert.doesNotMatch(text, /repair costs|possible repairs|Price check:|Red flags:|Seller-disclosed concerns:/i);
});

test("no flags and unavailable checks are described differently", async () => {
  const ctx = reportContext();
  await ctx.showClarityReport(vehicle, [], null, { flags: [] });
  assert.match(ctx.document.getElementById("clarityReportText").textContent, /didn’t detect any listing red flags in the available checks/);
  ctx.resetClarityReport();
  await ctx.showClarityReport(vehicle, [], null, null);
  assert.match(ctx.document.getElementById("clarityReportText").textContent, /couldn’t complete all listing red-flag checks/);
});

test("changed flags regenerate the same listing's report", async () => {
  const ctx = reportContext();
  await ctx.showClarityReport(vehicle, [], null, { flags: [] });
  await ctx.showClarityReport(vehicle, [], null, { flags: [{ name: "Title needs attention" }] });
  assert.match(ctx.document.getElementById("clarityReportText").textContent, /We flagged a title that needs attention for a closer look/);
  assert.doesNotMatch(ctx.document.getElementById("clarityReportText").textContent, /didn’t detect any listing red flags/);
});

test("a slow seller lookup cannot overwrite a newer listing's report", async () => {
  const ctx = reportContext();
  let release;
  ctx.currentSellerConcerns = () => new Promise((resolve) => { release = resolve; });
  const earlier = ctx.showClarityReport({ ...vehicle, listingUrl: "first" }, [], null, { flags: [{ name: "Title needs attention" }] });
  ctx.currentSellerConcerns = async () => [];
  await ctx.showClarityReport({ ...vehicle, listingUrl: "second", model: "Corolla" }, [], null, { flags: [] });
  release([{ name: "Engine problem", severity: "serious" }]);
  await earlier;
  const text = ctx.document.getElementById("clarityReportText").textContent;
  assert.match(text, /Corolla/);
  assert.doesNotMatch(text, /Engine problem|title needs attention|Camry/);
});

test("report preserves the panel's edge wording and supports retry when seller analysis fails", async () => {
  const ctx = reportContext();
  ctx.currentSellerConcerns = async () => null;
  await ctx.showClarityReport({ ...vehicle, askingPriceUsd: 10000 }, [], { summary: { label: "Close to a fair price", lowConfidence: false,
    estimatedRange: { min: 10100, max: 12000 } } }, { flags: [] });
  const text = ctx.document.getElementById("clarityReportText").textContent;
  assert.match(text, /looks close to a fair deal at \$10000, compared with similar cars/);
  assert.match(text, /couldn’t check the seller’s description for problems/);
  assert.equal(ctx.document.getElementById("retryReport").hidden, false);
});

test("report leads with a plain deal verdict explained against similar cars", async () => {
  const ctx = reportContext();
  for (const [label, price, phrase] of [["Good deal", 8000, "looks like a good deal"],
    ["Fair deal", 10000, "looks like a fair deal"], ["A little pricey", 11200, "looks a little overpriced"],
    ["Overpriced", 13000, "looks overpriced"]]) {
    await ctx.showClarityReport({ ...vehicle, askingPriceUsd: price }, [],
      { summary: { label, lowConfidence: false, estimatedRange: { min: 9000, max: 11000 } } }, { flags: [] });
    const firstSentence = ctx.document.getElementById("clarityReportText").textContent.split(".")[0];
    assert.ok(firstSentence.includes(phrase));
    assert.match(firstSentence, /similar cars/);
    assert.doesNotMatch(firstSentence, /Price check:|Red flags:/);
  }
});

function sellerAnalysisContext() {
  const { ctx, elements } = panelContext();
  vm.runInContext(fs.readFileSync(path.join(root, "extension/panel/listing-issues.js"), "utf8"), ctx);
  return { ctx, elements };
}

function sellerItem(name, quote, status, severity = "check") {
  return { name, quote, status, severity, meaning: "Seller statement.",
    whyItMatters: "Verify the statement.", whatToDo: "Check the records." };
}

test("positive claims and past repairs stay separate from current problems regardless of severity", () => {
  const { ctx } = sellerAnalysisContext();
  const items = [sellerItem("Performance", "Runs like new", "fine"),
    sellerItem("Frame Condition", "Frame is solid", "fine"),
    sellerItem("Past Overheating", "Radiator replaced after overheating", "fixed", "serious"),
    sellerItem("Brake Trouble", "brakes squeal", "current", "minor")];
  const description = items.map((item) => item.quote).join(". ");
  const groups = ctx.groupSellerIssues(items, description, null);
  assert.equal(groups.concerns.length, 1);
  assert.equal(groups.concerns[0].name, "Brake Trouble");
  assert.equal(groups.claims.length, 3);
});

test("unknown statuses, invalid severity and invented quotes do not become seller concerns", () => {
  const { ctx } = sellerAnalysisContext();
  const items = [sellerItem("Problem", "brakes squeal", "unknown"),
    sellerItem("Problem", "brakes squeal", "current", "unknown"),
    sellerItem("Problem", "engine knocking", "current"), null];
  const groups = ctx.groupSellerIssues(items, "brakes squeal", null);
  assert.equal(groups.verified.length, 0);
  assert.equal(groups.concerns.length, 0);
});

test("seller cards keep verification advice without calling a positive claim a current problem", () => {
  const { ctx, elements } = sellerAnalysisContext();
  const item = sellerItem("Frame Condition", "Frame is solid", "fine", "check");
  const concerns = ctx.renderIssues([item], "Frame is solid", null);
  assert.equal(concerns.length, 0);
  assert.equal(elements.get("listingIssuesList").children.length, 0);
  assert.equal(elements.get("listingGoodSignsList").children.length, 1);
  assert.equal(elements.get("listingGoodSignsList").children[0].dataset.severity, "check");
  assert.equal(elements.get("listingGoodSigns").hidden, false);
  assert.match(elements.get("listingIssuesStatus").textContent, /No current problems identified/);
});

test("current issues retain severity ordering and duplicate title cards stay suppressed", () => {
  const { ctx } = sellerAnalysisContext();
  const items = [sellerItem("Worn Seat", "seat is torn", "current", "minor"),
    sellerItem("Engine Problem", "engine knocks", "current", "serious"),
    sellerItem("Rebuilt title", "rebuilt title", "current", "serious")];
  const groups = ctx.groupSellerIssues(items, "seat is torn; engine knocks; rebuilt title", "rebuilt");
  assert.equal(groups.concerns.length, 2);
  assert.equal(groups.concerns[0].name, "Engine Problem");
});

test("report does not describe positive claims or completed repairs as problems", async () => {
  const ctx = reportContext();
  ctx.currentSellerConcerns = async () => [sellerItem("Performance", "Runs like new", "fine"),
    sellerItem("Frame Condition", "Frame is solid", "fine"),
    sellerItem("New Tires", "new tires", "fixed"),
    sellerItem("Check Engine Light", "check engine light is on", "current")];
  await ctx.showClarityReport(vehicle, [], null, { flags: [] });
  const text = ctx.document.getElementById("clarityReportText").textContent;
  assert.match(text, /The seller mentions check engine light/);
  assert.doesNotMatch(text, /performance|frame condition|new tires/i);
  assert.equal(ctx.midSentence("A/C and ABS Warning Light"), "A/C and ABS warning light");
});
