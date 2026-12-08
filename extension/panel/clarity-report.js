// Clarity report: a short summary built only from what the other sections already found.
const clarityReportText = document.getElementById("clarityReportText");
const retryReport = document.getElementById("retryReport");
let activeReport = null;

function resetClarityReport() {
  activeReport = null;
  if (typeof setSaveableReport === "function") setSaveableReport(null);
  clarityReportText.textContent = "";
  retryReport.hidden = true;
}

// "Air conditioning leak" reads better mid-sentence as "air conditioning leak"; "A/C leak" stays as is.
function midSentence(name) {
  return name.replace(/\b[A-Z][a-z]+\b/g, (word) => word.toLowerCase());
}

// NHTSA can send makes in capitals ("HYUNDAI"). Short ones like "BMW" are kept as they are.
function displayMake(make) {
  return make.length > 3 && make === make.toUpperCase()
    ? make.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (letter) => letter.toUpperCase())
    : make;
}

// A comma before the last "and" keeps names like "knocking and misfiring" from running together.
function listWords(items) {
  if (items.length < 2) return items.join("");
  const lastJoin = items.some((item) => / and /i.test(item)) ? ", and " : " and ";
  return items.slice(0, -1).join(", ") + lastJoin + items.at(-1);
}

function showClarityReport(vehicle, userIssues, priceData, redFlags) {
  const observations = userIssues.map((issue) => issue.name);
  const dealSummary = priceData?.summary || null;
  const key = JSON.stringify([vehicle.tabId, vehicle.listingUrl, vehicle.year, vehicle.make, vehicle.model,
    vehicle.trim, vehicle.mileageMiles, vehicle.askingPriceUsd, vehicle.sellerDescription,
    observations, dealSummary, redFlags?.flags]);
  if (activeReport?.key === key) return activeReport.promise;
  resetClarityReport();
  const request = { key, dealSummary, redFlags, priceData, userIssues, startedAt: new Date().toISOString() };
  activeReport = request;
  clarityReportText.textContent = "Putting your report together…";
  request.promise = buildClarityReport(request, vehicle, observations).catch(() => {
    if (activeReport !== request) return;
    clarityReportText.textContent = "Some report details couldn’t load. Please try again.";
    retryReport.hidden = false;
  });
  return request.promise;
}

async function buildClarityReport(request, vehicle, observations) {
  const sellerDetails = await currentSellerConcerns();
  if (activeReport !== request) return;
  const concerns = sellerDetails === null ? null : sellerDetails.filter((issue) => issue.status === "current");
  retryReport.hidden = concerns !== null;
  const sentences = [];

  const car = [vehicle.year, displayMake(vehicle.make), vehicle.model, vehicle.trim].filter(Boolean).join(" ");
  const miles = vehicle.mileageMiles == null ? "" : " with " + vehicle.mileageMiles.toLocaleString("en-US") + " miles";
  const price = Number.isFinite(vehicle.askingPriceUsd) && vehicle.askingPriceUsd > 0 ? vehicle.askingPriceUsd : null;
  if (price === null) {
    sentences.push("This " + car + miles + " doesn’t list a price, so we can’t compare it with similar cars.");
  } else if (request.dealSummary) {
    const { label, lowConfidence, estimatedRange } = request.dealSummary;
    const verdicts = {
      "Good deal": ["looks like a good deal", "because it is priced lower than similar cars"],
      "Lower asking price": ["could be a good deal", "because it is priced lower than similar cars"],
      "Unusually low price": ["could be a good deal", "but it is unusually cheap compared with similar cars"],
      "Fair deal": [lowConfidence ? "may be a fair deal" : "looks like a fair deal", "because it is priced about the same as similar cars"],
      "A little pricey": [lowConfidence ? "may be a little overpriced" : "looks a little overpriced", "compared with similar cars"],
      "Overpriced": [lowConfidence ? "may be overpriced" : "looks overpriced", "compared with similar cars"],
      "Close to a fair price": ["looks close to a fair deal", "compared with similar cars"],
      "On the edge of overpriced": ["looks a bit pricey", "compared with similar cars"]
    };
    const [verdict, comparison] = verdicts[label] || ["is listed", ""];
    sentences.push("This " + car + miles + " " + verdict + " at " + formatUsd(price) +
      (comparison ? ", " + comparison : "") + ".");
    sentences.push("We estimate similar asking prices at " + formatUsd(estimatedRange.min) + "–" + formatUsd(estimatedRange.max) +
      (lowConfidence ? ", but our comparison data is limited." : "."));
  } else {
    sentences.push("This " + car + miles + " is listed for " + formatUsd(price) +
      ". We couldn’t make a reliable price comparison.");
  }

  if (request.redFlags) {
    const descriptions = {
      "Price may be a payment": "a price that may only be a payment",
      "Title needs attention": "a title that needs attention",
      "Vehicle details conflict": "conflicting vehicle details",
      "Mileage needs checking": "mileage that needs checking",
      "Important details missing": "missing vehicle details",
      "Repair needs checking": "unclear repair needs",
      "Unusually low price": "an unusually low price",
      "High asking price": "a high asking price",
      "Manual transmission": "a manual transmission (stick shift)"
    };
    const names = request.redFlags.flags.map((flag) => descriptions[flag.name] || midSentence(flag.name));
    sentences.push(names.length ? "We flagged " + listWords(names) + " for a closer look." : "We didn’t detect any listing red flags in the available checks.");
  } else {
    sentences.push("We couldn’t complete all listing red-flag checks.");
  }

  const sellerNames = (concerns || []).map((issue) => midSentence(issue.name));
  if (concerns === null) {
    sentences.push("We couldn’t check the seller’s description for problems.");
  } else if (sellerNames.length) {
    sentences.push("The seller mentions " + listWords(sellerNames) + ".");
  }
  if (observations.length) {
    sentences.push("You also noted " + listWords(observations.map(midSentence)) + ".");
  } else {
    sentences.push("You haven’t added any observations.");
  }

  // Worded so it reads right whether a name is singular or plural ("fuel pump issues").
  const serious = (concerns || []).filter((issue) => issue.severity === "serious").map((issue) => midSentence(issue.name));
  if (serious.length) {
    sentences.push("Have " + listWords(serious) + " checked first.");
  }

  // Repair estimates are optional: if they fail, the rest of the report still shows.
  const repair = await currentRepairResult();
  if (activeReport !== request) return;
  const estimates = repair?.estimates;
  if (estimates === null) {
    sentences.push("We couldn’t estimate repair costs right now.");
    retryReport.hidden = false;
  } else if (estimates?.length) {
    const priced = estimates.filter((estimate) => estimate.lowUsd != null && estimate.highUsd != null);
    const unpriced = estimates.length - priced.length;
    if (priced.length) {
      const low = priced.reduce((sum, estimate) => sum + estimate.lowUsd, 0);
      const high = priced.reduce((sum, estimate) => sum + estimate.highUsd, 0);
      sentences.push("Possible repairs could add " + formatUsd(low) + "–" + formatUsd(high) + (price === null
        ? "."
        : ", making the total cost about " + formatUsd(price + low) + "–" + formatUsd(price + high) + "."));
    }
    if (unpriced) {
      sentences.push("A mechanic needs to price " + (priced.length
        ? unpriced + (unpriced === 1 ? " other item." : " other items.")
        : unpriced === 1 ? "the possible repair." : "the possible repairs."));
    }
  }

  sentences.push("Get an independent inspection before buying.");
  clarityReportText.textContent = sentences.join(" ");
  if (typeof setSaveableReport === "function") {
    await setSaveableReport({ vehicle, userIssues: request.userIssues, sellerConcerns: sellerDetails,
      dealAnalysis: request.priceData, redFlags: request.redFlags,
      summary: clarityReportText.textContent, generationStartedAt: request.startedAt, generatedAt: new Date().toISOString() });
  }
}
