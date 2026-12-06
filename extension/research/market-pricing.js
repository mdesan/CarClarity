// Local comparable listings. The statistical range is not a sale-price guarantee.
function priceIdentity(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function priceModelKey(value) {
  return priceIdentity(String(value || "").replace(/^model\s+/i, "").replace(/[-\s]+class$/i, ""));
}

function priceMakeKey(value) {
  return priceIdentity(value).replace(/(?:automotive|motors|motorcompany|motorcorporation|incorporated|inc|ltd|limited|llc)$/, "");
}

function pricePercentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const start = Math.floor(position);
  return sorted[start] + (sorted[Math.ceil(position)] - sorted[start]) * (position - start);
}

function priceFuel(value) {
  if (/plug.in hybrid|\bphev\b|\bprime\b(?!\s+(?:condition|shape))/i.test(value || "")) return "plug-in hybrid";
  if (/hybrid|\bhev\b/i.test(value || "")) return "hybrid";
  if (/electric|\bbev\b/i.test(value || "")) return "electric";
  if (/diesel/i.test(value || "")) return "diesel";
  if (/gasoline|\bgas\b/i.test(value || "")) return "gas";
  return "";
}

function priceDrive(value) {
  const text = String(value || "").toLowerCase();
  if (/awd|4wd|4x4|4matic|all.wheel|four.wheel|4.wheel/.test(text)) return "four wheels";
  if (/fwd|front.wheel/.test(text)) return "fwd";
  if (/rwd|rear.wheel/.test(text)) return "rwd";
  return "";
}

function priceTrim(value) {
  return String(value || "").toLowerCase().replace(/\b(?:hybrid|plug.in|awd|fwd|rwd|4wd|4x4|4matic|gas|diesel|electric)\b/g, " ")
    .match(/[a-z0-9]+/)?.[0] || "";
}

function priceModelOptions(vehicle) {
  const names = vehicle.trim ? [vehicle.model + " " + vehicle.trim,
    vehicle.model + " " + priceTrim(vehicle.trim), vehicle.model] : [vehicle.model];
  return [...new Set(names.map(priceModelKey))];
}

function priceBody(value) {
  const text = String(value || "").toLowerCase();
  if (/suv|sport.utility|crossover/.test(text)) return "suv";
  if (/mini.?van/.test(text)) return "minivan";
  if (/convertible|cabriolet/.test(text)) return "convertible";
  if (/hatchback|liftback/.test(text)) return "hatchback";
  if (/sedan|saloon/.test(text)) return "sedan";
  if (/coupe/.test(text)) return "coupe";
  if (/wagon/.test(text)) return "wagon";
  if (/pickup|^truck$/.test(text)) return "pickup";
  if (/van/.test(text)) return "van";
  return "";
}

function comparablePreferences(vehicle, vinData) {
  const specs = vinData?.specs || {};
  const seller = vehicle.sellerSpecs || {};
  const identity = [vehicle.model, vehicle.trim, vehicle.postTitle].filter(Boolean).join(" ");
  const identityFuel = priceFuel(identity);
  const specialFuel = ["hybrid", "plug-in hybrid", "electric"].includes(identityFuel) ? identityFuel : "";
  return {
    trim: priceTrim(vehicle.trim),
    fuel: specialFuel || priceFuel(specs.electrification) || priceFuel(specs.fuelType) || identityFuel || priceFuel(seller.fuelType),
    drive: priceDrive(vehicle.drivetrain || specs.drivetrain || seller.drivetrain),
    transmission: /manual/i.test(specs.transmission || seller.transmission || "") &&
      !/auto/i.test(specs.transmission || seller.transmission || "") ? "manual" :
      /auto|cvt/i.test(specs.transmission || seller.transmission || "") ? "automatic" : "",
    body: priceBody(specs.bodyStyle) || priceBody(seller.bodyStyle)
  };
}

function assessModelMileage(candidates, vehicle) {
  // Use the whole same-year sample, before selecting nearby odometers for price.
  const mileages = candidates.filter((row) => row.year === vehicle.year).map((row) => row.mileage);
  const result = { year: vehicle.year, make: vehicle.make, model: vehicle.model,
    mileageMiles: vehicle.mileageMiles, listingCount: mileages.length, usable: false, direction: null };
  if (!Number.isFinite(vehicle.mileageMiles) || vehicle.mileageMiles < 0) {
    return { ...result, reason: "Mileage was not supplied." };
  }
  if (mileages.length < 20) {
    return { ...result, reason: "Fewer than 20 same-model, same-year listings for a mileage comparison." };
  }
  const median = pricePercentile(mileages, 0.5);
  const low = pricePercentile(mileages, 0.1);
  const high = pricePercentile(mileages, 0.9);
  const gap = vehicle.mileageMiles - median;
  const direction = vehicle.mileageMiles > high && gap >= 20000 ? "high" :
    vehicle.mileageMiles < low && gap <= -20000 ? "low" : null;
  return { ...result, usable: true, direction, medianMileage: median,
    lowerMileage: low, upperMileage: high,
    reason: direction ? "Outside the 10th–90th mileage percentiles and at least 20,000 miles from the median." :
      "Mileage is within the model's typical range or less than 20,000 miles from its median." };
}

function selectComparableListings(rows, vehicle, vinData, vehicleHash = "") {
  const preferences = comparablePreferences(vehicle, vinData);
  const mileage = vehicle.mileageMiles;
  const hasMileage = Number.isFinite(mileage) && mileage >= 0;
  const model = priceModelKey(vehicle.model);
  const diagnostics = { preferences, rejected: {}, stages: [] };
  if (!Number.isInteger(vehicle.year) || vehicle.year < 1984 || vehicle.year > new Date().getFullYear() + 1 || !model) {
    diagnostics.reason = "A supported model year and model are required.";
    return { match: null, diagnostics };
  }
  const options = priceModelOptions(vehicle).filter((key) => key !== model);
  const specificModel = options.find((key) => rows.some((row) => priceModelKey(row.model) === key));
  diagnostics.configurationModel = specificModel || model;
  function matchesTrim(row) {
    if (specificModel && priceModelKey(row.model) === specificModel) return true;
    return priceTrim(row.trim) === preferences.trim;
  }
  function reject(reason) {
    diagnostics.rejected[reason] = (diagnostics.rejected[reason] || 0) + 1;
    return false;
  }
  const candidates = rows.filter((row) => {
    const rowModel = priceModelKey(row.model);
    if (specificModel) {
      if (rowModel !== specificModel && !(rowModel === model && matchesTrim(row))) return false;
    } else if (rowModel !== model) return false;
    if (String(row.id) === String(vehicle.postId) || (vehicleHash && row.vehicleHash === vehicleHash)) return reject("sameListingOrVin");
    if (Math.abs(row.year - vehicle.year) > 1) return reject("modelYear");
    if (!Number.isInteger(row.year) || !Number.isFinite(row.price) || !Number.isFinite(row.mileage) ||
        !(row.price >= 500 && row.price <= 200000 && row.mileage >= 0 && row.mileage <= 500000)) return reject("invalidNumbers");
    // Never knowingly mix gasoline, hybrid, diesel and electric configurations.
    if (preferences.fuel && row.fuel && row.fuel !== preferences.fuel) return reject("fuel");
    if (preferences.drive && row.drive && priceDrive(row.drive) && priceDrive(row.drive) !== preferences.drive) return reject("drive");
    if (preferences.transmission && row.transmission && row.transmission !== "other" && row.transmission !== preferences.transmission) return reject("transmission");
    if (preferences.body && priceBody(row.body) && priceBody(row.body) !== preferences.body) return reject("body");
    return true;
  });
  const mileageAssessment = assessModelMileage(candidates, vehicle);
  diagnostics.mileageAssessment = mileageAssessment;
  const exactStages = hasMileage ? [[0, 20000], [0, 35000], [0, 50000]] : [[0, null]];
  const nearbyStages = hasMileage ? [[1, 25000], [1, 50000]] : [[1, null]];
  const sameTrim = preferences.trim ? candidates.filter(matchesTrim) : [];
  const searches = preferences.trim ? [
    { rows: sameTrim, stages: exactStages, trimMatched: true },
    { rows: candidates, stages: exactStages, trimMatched: false },
    { rows: sameTrim, stages: nearbyStages, trimMatched: true },
    { rows: candidates, stages: nearbyStages, trimMatched: false }
  ] : [{ rows: candidates, stages: exactStages }, { rows: candidates, stages: nearbyStages }];
  let chosen = null;
  for (const search of searches) {
    let sample = null;
    for (const [yearGap, mileageWindow] of search.stages) {
      const found = search.rows.filter((row) => Math.abs(row.year - vehicle.year) <= yearGap &&
        (!hasMileage || Math.abs(row.mileage - mileage) <= mileageWindow));
      const stage = { yearGap, mileageWindow, trimMatched: Boolean(search.trimMatched) };
      diagnostics.stages.push({ ...stage, count: found.length });
      if (!sample || found.length > sample.rows.length) sample = { rows: found, stage };
      if (found.length >= 8) break;
    }
    if (!chosen || sample.rows.length > chosen.rows.length) chosen = sample;
    if (sample.rows.length >= 8) { chosen = sample; break; }
  }
  let selection = chosen?.rows || [];
  const stage = chosen?.stage;
  if (!selection.length) return { match: null, diagnostics, mileageAssessment };
  const warnings = [];
  if (preferences.trim && !stage.trimMatched) warnings.push("not enough listings for the exact trim; other trims are included");
  // Up to 40 nearest odometers prevent a large, distant sample dominating.
  selection.sort((a, b) => Math.abs(a.year - vehicle.year) - Math.abs(b.year - vehicle.year) ||
    (hasMileage ? Math.abs(a.mileage - mileage) - Math.abs(b.mileage - mileage) : 0) || String(a.id).localeCompare(String(b.id)));
  selection = selection.slice(0, 40);
  const prices = selection.map((row) => row.price);
  const midpoint = pricePercentile(prices, 0.5);
  const q1 = pricePercentile(prices, 0.25);
  const q3 = pricePercentile(prices, 0.75);
  // Rounded ads can have identical quartiles. Keep a small, disclosed floor.
  const rangeFloorPercent = selection.length < 5 ? 20 : 5;
  const min = Math.floor(Math.min(q1, midpoint * (1 - rangeFloorPercent / 100)) / 50) * 50;
  const max = Math.ceil(Math.max(q3, midpoint * (1 + rangeFloorPercent / 100)) / 50) * 50;
  const years = [...new Set(selection.map((row) => row.year))].sort();
  const averageMileageMiles = Math.round(selection.reduce((sum, row) => sum + row.mileage, 0) / selection.length);
  if (selection.length < 5) warnings.push("fewer than five comparable listings; this is only a rough reference");
  else if (selection.length < 20) warnings.push("fewer than 20 comparable listings");
  if (years.some((year) => year !== vehicle.year)) warnings.push("an adjacent model year is included");
  if (!hasMileage) warnings.push("mileage was not supplied");
  else if (Math.abs(averageMileageMiles - mileage) > 20000) warnings.push("the sample mileage still differs from this car");
  if ((max - min) / midpoint > 0.6) warnings.push("comparable asking prices vary widely");
  if (!preferences.fuel && new Set(selection.map((row) => row.fuel).filter(Boolean)).size > 1) warnings.push("fuel configuration is not confirmed");
  if (preferences.fuel && selection.some((row) => !row.fuel)) warnings.push("some comparable fuel types are unknown");
  const match = {
    source: "listings", year: vehicle.year, make: vehicle.make, model: vehicle.model,
    averagePriceUsd: midpoint, averageMileageMiles, listingCount: selection.length,
    estimatedRange: { min, max }, rangeFloorPercent, warnings, lowConfidence: warnings.length > 0,
    yearRange: years, mileageRange: [Math.min(...selection.map((row) => row.mileage)), Math.max(...selection.map((row) => row.mileage))]
  };
  diagnostics.selection = { stage, quartiles: [q1, midpoint, q3], rangeFloorPercent,
    roundingUsd: 50, rows: selection };
  return { match, diagnostics, mileageAssessment };
}

function dealGaugePosition(result) {
  const { askingPrice, comparisonPrice, estimatedRange, highPriceCutoff } = result;
  const { min } = estimatedRange;
  // Grey is reserved for prices more than 25% below the range's lower end.
  const lowPriceCutoff = min * 0.75;
  const prices = [0, lowPriceCutoff, min, highPriceCutoff, highPriceCutoff + comparisonPrice * 0.3];
  const arc = [0, 0.1, 0.45, 0.75, 1];
  const segment = askingPrice < lowPriceCutoff ? 0 : askingPrice < min ? 1 : askingPrice <= highPriceCutoff ? 2 : 3;
  const progress = Math.max(0, Math.min(1, (askingPrice - prices[segment]) / (prices[segment + 1] - prices[segment])));
  const position = arc[segment] + progress * (arc[segment + 1] - arc[segment]);
  return { segment, lowPriceCutoff, angle: -90 + 180 * position };
}

function rateAskingPrice(askingPrice, comparisonPrice, estimatedRange) {
  if (!Number.isFinite(askingPrice) || askingPrice <= 0 || !Number.isFinite(comparisonPrice) || comparisonPrice <= 0 ||
      !estimatedRange || !Number.isFinite(estimatedRange.min) || !Number.isFinite(estimatedRange.max) ||
      estimatedRange.min <= 0 || estimatedRange.max <= estimatedRange.min ||
      comparisonPrice < estimatedRange.min || comparisonPrice > estimatedRange.max) return null;
  const highPriceCutoff = Math.round(estimatedRange.max + comparisonPrice * 0.075);
  const rating = askingPrice < estimatedRange.min ? "Below band" : askingPrice <= estimatedRange.max ? "Within band" :
    askingPrice <= highPriceCutoff ? "Above band" : "Well above band";
  return { rating, askingPrice, comparisonPrice, estimatedRange, highPriceCutoff, mileageDiscount: 0, substantialGap: false };
}
