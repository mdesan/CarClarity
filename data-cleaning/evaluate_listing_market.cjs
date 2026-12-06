// Reproducible holdout check against advertised prices, not completed sales.
// Run: node data-cleaning/evaluate_listing_market.cjs [sample size]
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const root = path.resolve(__dirname, "..");
const directory = path.join(root, "extension/data/listing-market");
const metadata = JSON.parse(fs.readFileSync(path.join(directory, "index.json")));
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(root, "extension/research/market-pricing.js"), "utf8"), context);
const groups = new Map();
const targets = [];
for (const [make, filename] of Object.entries(metadata.files)) {
  const rows = JSON.parse(fs.readFileSync(path.join(directory, filename))).records.map((row) =>
    Object.fromEntries(metadata.fields.map((field, index) => [field, row[index]])));
  groups.set(make, rows);
  for (const row of rows) {
    const order = crypto.createHash("sha256").update(make + ":" + row.id).digest("hex");
    targets.push({ make, row, order });
  }
}
targets.sort((a, b) => a.order.localeCompare(b.order));
const sample = targets.slice(0, Number(process.argv[2]) || 1000);
const outcomes = [];
let unavailable = 0;
for (const { make, row } of sample) {
  const vehicle = { postId: row.id, year: row.year, make, model: row.model, trim: row.trim,
    mileageMiles: row.mileage, drivetrain: row.drive,
    sellerSpecs: { fuelType: row.fuel, bodyStyle: row.body, transmission: row.transmission } };
  const result = context.selectComparableListings(groups.get(make), vehicle, null, row.vehicleHash);
  if (!result.match) { unavailable++; continue; }
  const match = result.match;
  outcomes.push({ error: Math.abs(match.averagePriceUsd - row.price) / row.price,
    inside: row.price >= match.estimatedRange.min && row.price <= match.estimatedRange.max,
    lowConfidence: match.lowConfidence, count: match.listingCount });
}
function summarize(rows) {
  return { count: rows.length,
    medianAbsolutePercentError: context.pricePercentile(rows.map((row) => row.error * 100), 0.5),
    within25Percent: rows.length ? rows.filter((row) => row.error <= 0.25).length / rows.length : null,
    insideDisplayedRange: rows.length ? rows.filter((row) => row.inside).length / rows.length : null };
}
console.log(JSON.stringify({ sampleSize: sample.length, unavailable, allMatches: summarize(outcomes),
  matchesWithFiveOrMore: summarize(outcomes.filter((row) => row.count >= 5)),
  strongerMatches: summarize(outcomes.filter((row) => !row.lowConfidence)),
  limitedMatches: summarize(outcomes.filter((row) => row.lowConfidence)),
  note: "Targets excluded by ID/VIN. Same-snapshot asking-price consistency only; not independent sale-value validation."
}, null, 2));
