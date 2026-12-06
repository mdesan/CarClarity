const dealBenchmark = document.getElementById("dealAnalysis");
const dealBenchmarkStatus = document.getElementById("dealBenchmarkStatus");
const dealBenchmarkRows = document.getElementById("dealBenchmarkRows");
const forcarDebug = document.getElementById("forcarDebug");
const forcarCalculation = document.getElementById("forcarCalculation");
const dealRating = document.getElementById("dealRating");
const showDealRating = document.getElementById("showDealRating");
const dealRatingLabel = document.getElementById("dealRatingLabel");
const dealScale = document.getElementById("dealScale");
const dealNeedle = document.getElementById("dealNeedle");
const dealGaugePrice = document.getElementById("dealGaugePrice");
const dealConfidence = document.getElementById("dealConfidence");
const dealConfidenceNote = document.getElementById("dealConfidenceNote");
const dealRange = document.getElementById("dealRange");
const dealMileageAdjustment = document.getElementById("dealMileageAdjustment");
const dealTakeaway = document.getElementById("dealTakeaway");
const dealCaution = document.getElementById("dealCaution");
const dealDetails = document.getElementById("dealDetails");
const dealWarnings = document.getElementById("dealWarnings");
const dealMethod = document.getElementById("dealMethod");
const dealSources = document.getElementById("dealSources");
let marketIndexRequest;
let listingIndexRequest;
const listingMakeRequests = new Map();
let dealRequest = 0;
let activeDealKey = null;
let activeDealPromise = null;
// Snapshot for the report: price zone, confidence, displayed label, and range.
let currentDealSummary = null;

showDealRating.addEventListener("click", () => {
  setDealRatingVisible(dealRating.hidden);
});

function setDealRatingVisible(visible) {
  dealRating.hidden = !visible;
  dealDetails.hidden = !visible;
  if (!visible) dealDetails.open = false;
  dealConfidence.hidden = !(visible && currentDealSummary?.lowConfidence);
  showDealRating.textContent = visible ? "Hide rating" : "Show me anyway";
  showDealRating.setAttribute("aria-expanded", String(visible));
}

function marketKey(year, make, model) {
  return [year, priceMakeKey(make), identityKey(model)].join(":");
}

async function loadMarketIndex() {
  const response = await fetch(chrome.runtime.getURL("data/forcar-market.json"));
  if (!response.ok) throw new Error("Local ForCar data is unavailable.");
  const data = await response.json();
  const index = new Map();
  for (const row of data.records) {
    const [year, make, model, averagePriceUsd, averageMileageMiles, listingCount] = row;
    if (!Number.isFinite(averagePriceUsd) || averagePriceUsd <= 0) continue;
    const key = marketKey(year, make, model);
    // Conflicting rows do not make a single trustworthy benchmark.
    index.set(key, index.has(key) ? null : { year, make, model, averagePriceUsd, averageMileageMiles, listingCount });
  }
  return index;
}

async function priceJson(path) {
  const response = await fetch(chrome.runtime.getURL(path));
  if (!response.ok) throw new Error("Local price data is unavailable: " + path);
  return response.json();
}

async function loadListingMatch(vehicle, vinData) {
  if (!listingIndexRequest) {
    listingIndexRequest = priceJson("data/listing-market/index.json").catch((error) => {
      listingIndexRequest = null;
      throw error;
    });
  }
  const metadata = await listingIndexRequest;
  const make = Object.keys(metadata.files).find((name) => priceMakeKey(name) === priceMakeKey(vehicle.make));
  const filename = metadata.files[make];
  if (!filename) return { match: null, metadata, diagnostics: { reason: "Make not present in the recent snapshot." } };
  const ageDays = Math.floor((Date.now() - Date.parse(metadata.dateRange[1])) / 86400000);
  if (!Number.isFinite(ageDays) || ageDays > 365) {
    return { match: null, metadata, diagnostics: { reason: "Listing snapshot is too old for a current comparison.", ageDays } };
  }
  if (!listingMakeRequests.has(make)) {
    listingMakeRequests.set(make, priceJson("data/listing-market/" + filename).then((data) =>
      data.records.map((row) => Object.fromEntries(metadata.fields.map((field, index) => [field, row[index]]))))
      .catch((error) => { listingMakeRequests.delete(make); throw error; }));
  }
  const rows = await listingMakeRequests.get(make);
  let vehicleHash = "";
  if (vinData && vehicle.vin) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(vehicle.vin.trim().toUpperCase()));
    vehicleHash = [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 16);
  }
  const result = selectComparableListings(rows, vehicle, vinData, vehicleHash);
  if (result.mileageAssessment && ageDays > 180) {
    result.mileageAssessment.usable = false;
    result.mileageAssessment.direction = null;
    result.mileageAssessment.reason = "Snapshot is more than six months old; model mileage check skipped.";
  }
  if (result.match && ageDays > 180) {
    result.match.warnings.push("the listing snapshot is more than six months old");
    result.match.lowConfidence = true;
  }
  return { ...result, metadata };
}

function showPriceSources(match, metadata) {
  dealSources.replaceChildren();
  if (match.source === "listings") {
    dealSources.textContent = "Source: local Craigslist asking-price snapshot, " + metadata.dateRange.join(" to ") + ". ";
    dealMethod.textContent = "We used the middle 50% of comparable asking prices and their median as the midpoint. " +
      "A minimum of " + match.rangeFloorPercent + "% either side avoids a misleadingly narrow range; amounts are rounded to $50. " +
      "These are advertised prices, not completed sales. Location, condition, title status, and unmatched trims can affect the price. ";
    const link = document.createElement("a");
    link.href = metadata.methodUrl;
    link.textContent = "Method: NIST interquartile range";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    dealMethod.append(link);
  } else {
    dealMethod.textContent = "There weren’t enough close individual listings. This fallback uses a ForCar average with a range of ±12.5%. " +
      "That range is a CarClarity rule, not a measured spread or a ForCar deal-rating formula. No mileage or title discount is applied.";
    const link = document.createElement("a");
    link.href = "https://forcar.org/open-data/";
    link.textContent = "ForCar Open Data (CC BY 4.0)";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    dealSources.append("Source: ", link, " · Adapted for CarClarity");
  }
}

function findMarketMatch(index, vehicle) {
  const { year, make } = vehicle;
  const records = [...index.values()].filter((row) => row && priceMakeKey(row.make) === priceMakeKey(make));
  // A known catalog variant must not fall back to the cheaper base model.
  let model;
  for (const option of priceModelOptions(vehicle)) {
    model = records.find((row) => priceModelKey(row.model) === option)?.model;
    if (model) break;
  }
  if (!model) return null;
  const exact = index.get(marketKey(year, make, model));
  if (exact) return exact;
  for (const gap of [1, 2]) {
    const older = index.get(marketKey(year - gap, make, model));
    const newer = index.get(marketKey(year + gap, make, model));
    if (older && newer) return (newer.listingCount ?? 0) > (older.listingCount ?? 0) ? newer : older;
    if (older || newer) return older || newer;
  }
  return null;
}

function renderDealRating(result, usd, lowConfidence) {
  const { rating, askingPrice, estimatedRange, highPriceCutoff, mileageDiscount, mileageGap } = result;
  const { min, max } = estimatedRange;
  const gauge = dealGaugePosition(result);
  const zone = ["Below band", "Within band", "Above band", "Well above band"].indexOf(rating);
  let label = [gauge.segment === 0 ? "Unusually low price" : lowConfidence ? "Lower asking price" : "Good deal",
    "Fair deal", "A little pricey", "Overpriced"][zone];
  let takeaway = [
    gauge.segment === 0 ? "Proceed with caution. Ask why the price is unusually low before buying." :
      "Priced lower than similar asking prices. Check the car’s condition before buying.",
    "Priced about the same as similar cars.",
    "Priced a bit higher than similar cars.",
    "Priced much higher than similar cars."
  ][zone];
  const edgeMargin = 0.02;
  const fairEdge = zone === 0 ? min : max;
  const fairGap = Math.abs(askingPrice - fairEdge);
  const highGap = Math.abs(askingPrice - highPriceCutoff);
  const nearFairRange = (zone === 0 || zone === 2) && fairGap <= fairEdge * edgeMargin;
  if (nearFairRange) {
    label = "Close to a fair price";
    takeaway = "Only " + usd.format(fairGap) + (zone === 0 ? " below" : " above") +
      " the estimated range.";
  } else if (zone === 1 && askingPrice - min <= min * edgeMargin) {
    takeaway = "Near the low end of the estimated range.";
  } else if (zone === 1 && max - askingPrice <= max * edgeMargin) {
    takeaway = "Near the high end of the estimated range.";
  } else if ((zone === 2 || zone === 3) && highGap <= highPriceCutoff * edgeMargin) {
    label = "On the edge of overpriced";
    takeaway = askingPrice === highPriceCutoff ? "Right at the overpriced cutoff." :
      "Only " + usd.format(highGap) + (zone === 2 ? " below" : " above") + " the overpriced cutoff.";
  }
  currentDealSummary = { zone, lowConfidence, label, estimatedRange };
  dealNeedle.setAttribute("transform", "rotate(" + gauge.angle + " 110 104)");
  dealGaugePrice.textContent = usd.format(askingPrice);
  dealScale.setAttribute("aria-label", dealGaugePrice.textContent + " asking price. " + label + ".");
  dealRatingLabel.textContent = label;
  dealTakeaway.textContent = takeaway;
  dealCaution.hidden = !nearFairRange;
  dealConfidenceNote.textContent = lowConfidence ? "Limited comparable data. Treat this as a rough estimate." : "";
  dealRange.textContent = "Estimated price range " + usd.format(min) + "–" + usd.format(max);
  dealMileageAdjustment.hidden = !mileageDiscount;
  if (mileageDiscount) {
    dealMileageAdjustment.textContent = "The listing has " + Math.round(mileageGap).toLocaleString("en-US") +
      " more miles than average, so we lowered the estimate by " +
      (mileageDiscount * 100).toLocaleString("en-US", { maximumFractionDigits: 1 }) + "%.";
  }
  showDealRating.hidden = !lowConfidence;
  setDealRatingVisible(!lowConfidence);
}

function addBenchmarkRow(label, value) {
  const term = document.createElement("dt");
  const detail = document.createElement("dd");
  term.textContent = label;
  detail.textContent = value;
  dealBenchmarkRows.append(term, detail);
}

function resetDealBenchmark() {
  setLookupStatus("forcar");
  dealRequest++;
  activeDealKey = null;
  currentDealSummary = null;
  showUnavailableElements("Deal analysis");
  dealBenchmark.hidden = true;
  dealDetails.hidden = true;
  dealDetails.open = false;
  dealMileageAdjustment.hidden = true;
  dealConfidence.hidden = true;
  dealConfidenceNote.textContent = "";
  dealWarnings.hidden = true;
  dealWarnings.textContent = "";
  setDealRatingVisible(false);
  showDealRating.hidden = true;
  forcarDebug.hidden = true;
  forcarCalculation.textContent = "";
  dealBenchmarkStatus.textContent = "";
  dealBenchmarkRows.replaceChildren();
  dealMethod.textContent = "";
  dealSources.replaceChildren();
}

function showDealBenchmark(vehicle, vinData) {
  const dealKey = JSON.stringify([vehicle.tabId, vehicle.listingUrl, vehicle.year, vehicle.make,
    vehicle.model, vehicle.trim, vehicle.askingPriceUsd, vehicle.mileageMiles, vehicle.postId,
    vehicle.drivetrain, vehicle.sellerSpecs, vehicle.vin, vinData?.specs]);
  if (activeDealKey === dealKey) return activeDealPromise;
  activeDealPromise = loadDealBenchmark(vehicle, dealKey, vinData);
  return activeDealPromise;
}

async function loadDealBenchmark(vehicle, dealKey, vinData) {
  resetDealBenchmark();
  activeDealKey = dealKey;
  const request = dealRequest;
  dealBenchmark.hidden = false;
  const usd = new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD", maximumFractionDigits: 2, minimumFractionDigits: 0
  });
  const ask = vehicle.askingPriceUsd;
  const key = marketKey(vehicle.year, vehicle.make, vehicle.model);
  const lookup = "Lookup key: " + key + "\nAsking price: " + (Number.isFinite(ask) ? usd.format(ask) : "Unavailable");
  forcarDebug.hidden = false;
  forcarCalculation.textContent = lookup + "\nLoading local comparable listings…";
  dealBenchmarkStatus.textContent = "Checking prices for similar cars…";
  setLookupStatus("forcar", "Loading…");

  try {
    if (!marketIndexRequest) {
      marketIndexRequest = loadMarketIndex().catch((error) => {
        marketIndexRequest = null;
        throw error;
      });
    }
    const [listingResult, forcarResult] = await Promise.allSettled([
      loadListingMatch(vehicle, vinData), marketIndexRequest
    ]);
    if (request !== dealRequest) return;
    const listingData = listingResult.status === "fulfilled" ? listingResult.value : null;
    const fallback = forcarResult.status === "fulfilled" ? findMarketMatch(forcarResult.value, vehicle) : null;
    const individual = listingData?.match;
    const match = individual?.listingCount >= 5 ? individual :
      fallback ? { ...fallback, source: "forcar" } : individual;
    if (!match) {
      if (listingResult.status === "rejected" || forcarResult.status === "rejected") activeDealKey = null;
      dealBenchmarkStatus.textContent = "We couldn’t find enough similar cars to compare prices.";
      setLookupStatus("forcar", "No usable match");
      const reason = "No close individual listings and no usable ForCar fallback within two model years.";
      showUnavailableElements("Deal analysis", [reason]);
      forcarCalculation.textContent = lookup + "\n" + reason + "\n" + JSON.stringify(listingData?.diagnostics || {}, null, 2);
      return { match: null, rating: null, mileageAssessment: listingData?.mileageAssessment };
    }
    const hasAsk = Number.isFinite(ask) && ask > 0;
    setLookupStatus("forcar", match.source === "listings" ? "Loaded comparable listings" : "Loaded ForCar fallback");
    if (hasAsk) addBenchmarkRow("Asking price", usd.format(ask));
    dealDetails.hidden = false;
    if (match.year !== vehicle.year) addBenchmarkRow("Model year used", String(match.year));
    if (match.source === "listings") {
      addBenchmarkRow("Mileage in sample", match.mileageRange.map((miles) => miles.toLocaleString("en-US")).join("–") + " mi");
      addBenchmarkRow("Model years in sample", match.yearRange.join(", "));
    }
    if (match.listingCount != null) addBenchmarkRow("Listings in sample", match.listingCount.toLocaleString("en-US"));
    if (match.averageMileageMiles != null) addBenchmarkRow("Average mileage", match.averageMileageMiles.toLocaleString("en-US") + " mi");
    const difference = hasAsk ? ask - match.averagePriceUsd : null;
    const missing = [];
    if (difference === null) missing.push("Asking price and comparison — no asking price was captured.");
    if (match.listingCount == null) missing.push("Listings in sample — ForCar did not provide a count.");
    if (match.averageMileageMiles == null) missing.push("Average mileage — ForCar did not provide mileage.");
    const warnings = [...(match.warnings || [])];
    if (match.year !== vehicle.year) warnings.push("we used prices for the " + match.year + " model");
    if (match.source === "forcar") warnings.push("aggregate fallback; exact mileage and configuration are not matched");
    if (match.source === "forcar" && !(match.listingCount >= 20)) warnings.push("fewer than 20 listings or unknown sample size");
    const ratio = ask / match.averagePriceUsd;
    const rating = hasAsk && ratio >= 0.1 && ratio <= 5
      ? match.source === "listings"
        ? rateAskingPrice(ask, match.averagePriceUsd, match.estimatedRange)
        : calculateDealRating(ask, match.averagePriceUsd, vehicle.mileageMiles, match.averageMileageMiles) : null;
    const unavailable = hasAsk
      ? "The asking price is outside the usable comparison limits."
      : "A positive asking price is needed.";
    if (rating) {
      if (match.source === "forcar") {
        addBenchmarkRow("Fallback range", "±" + fairPriceMargin * 100 + "% around the ForCar average");
        if (rating.mileageGap === null) warnings.push("mileage comparison unavailable");
        else if (rating.substantialGap) warnings.push("mileage differs substantially from the sample average");
      }
      renderDealRating(rating, usd, warnings.length > 0);
      dealBenchmarkStatus.textContent = warnings.length ? "Limited comparable data makes this a rough price estimate." : "";
      dealWarnings.hidden = !warnings.length;
      dealWarnings.textContent = warnings.length ? "Why confidence is low: " + warnings.join("; ") + "." : "";
    } else {
      missing.push("Deal rating — " + unavailable);
      dealBenchmarkStatus.textContent = "We couldn’t compare the asking price for this listing.";
    }
    showPriceSources(match, listingData?.metadata);
    showUnavailableElements("Deal analysis", missing);
    const formula = difference === null
      ? "Not calculated (asking price missing)"
      : usd.format(ask) + " − " + usd.format(match.averagePriceUsd) + " = " + usd.format(difference);
    forcarCalculation.textContent = [
      lookup,
      "Source: " + match.source,
      "Matched vehicle: " + [match.year, match.make, match.model].join(" "),
      (match.source === "listings" ? "Median" : "Average") + " asking price: " + usd.format(match.averagePriceUsd),
      "Listing count: " + (match.listingCount ?? "Unavailable"),
      "Average mileage: " + (match.averageMileageMiles == null ? "Unavailable" : match.averageMileageMiles + " mi"),
      "",
      "Difference = asking price − comparison midpoint",
      formula,
      "",
      "Deal rating: " + (rating ? rating.rating + (warnings.length ? " (low confidence)" : "") : unavailable),
      ...(rating ? [
        "Mileage adjustment: none; individual listings are selected by odometer when available.",
        "Comparison midpoint: " + usd.format(rating.comparisonPrice),
        "Grey zone below: " + usd.format(dealGaugePosition(rating).lowPriceCutoff),
        "Asking price vs. adjusted midpoint: " + ((ask - rating.comparisonPrice) / rating.comparisonPrice)
          .toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" }),
        "Red zone starts above: " + usd.format(rating.highPriceCutoff)
      ] : []),
      "Comparison band: " + (rating ? usd.format(rating.estimatedRange.min) + "–" + usd.format(rating.estimatedRange.max) : "Unavailable"),
      ...warnings,
      "",
      "Local listing diagnostics: " + JSON.stringify(listingData?.diagnostics || {
        error: listingResult.status === "rejected" ? String(listingResult.reason) : "No listing data"
      }, null, 2),
      "Snapshot metadata: " + JSON.stringify(listingData?.metadata || {}, null, 2),
      "Source failures: " + JSON.stringify({
        listings: listingResult.status === "rejected" ? String(listingResult.reason) : null,
        forcar: forcarResult.status === "rejected" ? String(forcarResult.reason) : null
      }, null, 2)
    ].join("\n");
    return { match, rating, summary: currentDealSummary, lowConfidence: warnings.length > 0,
      mileageAssessment: listingData?.mileageAssessment };
  } catch (error) {
    if (request !== dealRequest) return;
    activeDealKey = null;
    dealBenchmarkStatus.textContent = "Price data couldn’t load right now.";
    setLookupStatus("forcar", "Could not load price data");
    const reason = "The bundled price data could not be read.";
    showUnavailableElements("Deal analysis", [reason]);
    forcarCalculation.textContent = lookup + "\n" + reason + "\n" + String(error);
  }
}
