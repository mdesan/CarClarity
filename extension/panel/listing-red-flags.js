const redFlagList = document.getElementById("redFlagList");
const redFlagStatus = document.getElementById("redFlagStatus");
const redFlagDebug = document.getElementById("redFlagDebug");
let redFlagRequest = 0;

function missingDetailsList(evidence = "", question = false) {
  const names = evidence.split(",").map((name) => name.trim()).filter(Boolean).map((name) => {
    if (name === "VIN") return question ? "the VIN" : "a VIN";
    return (question ? "the " : "") + name.toLowerCase();
  });
  return !names.length ? "the missing information" : names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names.at(-1);
}

function sellerQuestionForFlag(name, evidence) {
  const questions = {
    "Price may be a payment": "What is the full purchase price, including any required fees?",
    "Title needs attention": "What is the title status, and what documents can you provide to transfer it?",
    "Vehicle details conflict": "Can you confirm the year, make and model and provide a photo of the VIN plate?",
    "Mileage needs checking": "What does the odometer show now, and do you have records that support that mileage?",
    "Unusually high mileage": "What major maintenance has been done, and what work is coming due?",
    "Unusually low mileage": "Do you have service or inspection records that confirm the low mileage?",
    "Repair needs checking": "What exactly needs repairing, and can the car be driven safely?",
    "Unusually low price": "Why is the price this low, and does it represent the full purchase price?",
    "High asking price": "What explains the higher price compared with similar cars, and is it negotiable?",
    // A heads-up for beginners, not something to ask the seller about.
    "Manual transmission": null
  };
  if (name === "Important details missing") return "Could you provide " + missingDetailsList(evidence, true) + "?";
  return name in questions ? questions[name] : "Can you clarify this concern and provide any supporting records?";
}

function checkListingRedFlags(vehicle, vinData, priceData) {
  const flags = [];
  const checks = [];
  function record(check, flag, reason) {
    checks.push({ check, status: flag ? "Flagged" : "No flag", reason });
    if (flag) flags.push({ name: check, ...flag, question: sellerQuestionForFlag(check, flag.evidence) });
  }
  const text = [vehicle.postTitle, vehicle.sellerDescription].filter(Boolean).join("\n");
  const clauses = text.replace(/[’‘]/g, "'").split(/[!?;\n]+|\.\s+|,?\s+\b(?:but|however)\b\s+/i);
  function evidence(pattern) {
    for (const clause of clauses) {
      const match = pattern.exec(clause);
      if (!match) continue;
      const before = clause.slice(0, match.index);
      const after = clause.slice(match.index + match[0].length);
      if (/\b(?:no|not|never|without|no longer)\s+(?:a\s+)?$/i.test(before) ||
          /\b(?:used to|previously|formerly)\s*$/i.test(before) ||
          /^\s*(?:was\s+|has been\s+|is\s+)?(?:fixed|repaired|resolved)\b/i.test(after)) continue;
      return clause.trim();
    }
    return null;
  }

  const payment = evidence(/\b(?:down\s*payment|monthly payments?|payments? (?:of|as low as)\s*\$|\$[\d,]+\s*(?:\/\s*mo(?:nth)?|per month))\b/i);
  record("Price may be a payment", payment && {
    message: "The advertised price may not be the full purchase price. Ask for the total price.",
    evidence: payment
  }, payment ? "Payment wording found." : "No explicit payment wording found.");

  const title = (vehicle.sellerSpecs?.titleStatus || "").trim().toLowerCase();
  const titleMessages = {
    salvage: "Ask about the damage and whether this car can be registered to drive.",
    rebuilt: "Ask for repair and inspection records, and check insurance availability.",
    lien: "Confirm how the loan will be paid off and the title transferred.",
    missing: "Ask for a valid title before paying. Registration may be difficult.",
    "parts only": "This car may be intended for parts and may not be eligible for road use."
  };
  const titleText = evidence(/\b(?:(?:salvage|rebuilt|reconstructed|branded|flood(?: damaged)?|parts.only)\s+title|(?:missing|lost|no)\s+title|title\s+(?:is\s+)?(?:missing|lost)|lien\s+on\s+(?:the\s+)?title)\b/i);
  const titleConcern = titleMessages[title] || titleText;
  record("Title needs attention", titleConcern && {
    message: titleMessages[title] || "Ask about the title history and confirm that the car can be transferred, registered, and insured.",
    evidence: titleMessages[title] ? "Seller title status: " + title : titleText
  }, titleConcern ? "A title concern was found in seller details or text." : "No explicit title concern found.");

  // Not a problem with the car, but a manual is hard for a beginner to drive. The seller's Craigslist field wins,
  // then the VIN, then clear phrases in the text ("owner's manual" and "manual windows" don't count).
  const sellerTransmission = (vehicle.sellerSpecs?.transmission || "").trim();
  const vinTransmission = vinData?.specs?.transmission || "";
  const manual = sellerTransmission
    ? (/manual/i.test(sellerTransmission) ? "Craigslist transmission: " + sellerTransmission.toLowerCase() : null)
    : /manual/i.test(vinTransmission) && !/auto/i.test(vinTransmission) ? "VIN decode: " + vinTransmission
    : evidence(/\b(?:manual transmission|stick shift|\d[- ]?speed manual|manual \d[- ]?speed|standard transmission)\b/i);
  record("Manual transmission", manual && {
    displayName: "Manual transmission (stick shift)",
    message: "This car is listed as a manual. The driver presses a clutch pedal and shifts gears by hand, which takes practice to learn. It isn’t a problem with the car, but it isn’t beginner-friendly.",
    evidence: manual
  }, manual ? "The listing says the car has a manual transmission." : "No manual transmission found.");

  const seller = vehicle.sellerIdentity || {};
  const differences = [];
  if (vinData) {
    if (seller.year && seller.year !== vinData.year) {
      differences.push("Seller year " + seller.year + "; VIN year " + vinData.year);
    }
    if (seller.make && identityKey(seller.make) !== identityKey(vinData.make)) {
      differences.push("Seller make " + seller.make + "; VIN make " + vinData.make);
    }
    // Only compare model names that were resolved against the NHTSA catalog.
    if (seller.catalogModel && identityKey(seller.catalogModel) !== identityKey(vinData.model)) {
      differences.push("Seller model " + seller.catalogModel + "; VIN model " + vinData.model);
    }
  }
  record("Vehicle details conflict", differences.length && {
    message: "The VIN and seller details describe different vehicles. Double-check the listing.",
    evidence: differences.join(". ")
  }, vinData ? "Compared available seller fields with a valid VIN decode." : "No valid VIN decode to compare.");

  const mileage = vehicle.mileageMiles;
  const mileageAssessment = priceData?.mileageAssessment;
  const hasModelMileage = mileageAssessment?.usable && mileageAssessment.year === vehicle.year &&
    identityKey(mileageAssessment.make) === identityKey(vehicle.make) &&
    priceModelKey(mileageAssessment.model) === priceModelKey(vehicle.model) && mileageAssessment.mileageMiles === mileage;
  const mileageEvidence = [];
  if (Number.isFinite(mileage)) {
    for (const clause of clauses) {
      // Service and replacement mileages describe events, not the current odometer.
      if (/\b(?:replac\w*|rebuild|rebuilt|repair\w*|service\w*|warranty|tires?|oil changes?|every|per year|per month|annually|km|kilometers)\b/i.test(clause)) continue;
      for (const match of clause.matchAll(/\b(\d{1,3}(?:[,.]\d{3})+|\d+(?:\.\d+)?)\s*(k)?\s*(?:mi(?:les)?|mileage)\b/gi)) {
        const before = clause.slice(0, match.index);
        const after = clause.slice(match.index + match[0].length);
        // EV driving range is distance per charge, not the car's odometer.
        if (/\brange\s*(?:(?:of|is|about|up to|:)\s*)?$/i.test(before) ||
            /^\s*(?:of\s+)?(?:(?:driving|battery|electric)\s+)?range\b/i.test(after)) continue;
        const number = match[2] ? Number(match[1]) * 1000 : Number(match[1].replace(/[,.]/g, ""));
        if (Number.isFinite(number) && Math.abs(number - mileage) > Math.max(2000, mileage * 0.05)) {
          mileageEvidence.push(match[0] + " in seller text; " + mileage.toLocaleString("en-US") + " mi entered");
        }
      }
    }
    const age = new Date().getFullYear() - vehicle.year;
    if (!hasModelMileage && age >= 5 && mileage < age * 1000) {
      mileageEvidence.push(mileage.toLocaleString("en-US") + " mi for a " + vehicle.year + " vehicle");
    }
  }
  record("Mileage needs checking", mileageEvidence.length && {
    message: "Confirm the current odometer reading and ask for mileage records.",
    evidence: [...new Set(mileageEvidence)].join(". ")
  }, Number.isFinite(mileage) ? "Checked explicit mileage statements and unusually low mileage for age." : "Mileage unavailable.");

  const modelMileageEvidence = hasModelMileage ? mileage.toLocaleString("en-US") + " mi; typical mileage " +
    (Math.round(mileageAssessment.lowerMileage / 1000) * 1000).toLocaleString("en-US") + "–" +
    (Math.round(mileageAssessment.upperMileage / 1000) * 1000).toLocaleString("en-US") + " mi across " + mileageAssessment.listingCount +
    " listings for the " + vehicle.year + " " + vehicle.make + " " + vehicle.model : "";
  const mileageReason = hasModelMileage ? mileageAssessment.reason :
    mileageAssessment?.reason || "No usable same-model mileage distribution.";
  record("Unusually high mileage", hasModelMileage && mileageAssessment.direction === "high" && {
    message: "More miles than most listings for this model and year. Check service records and upcoming maintenance.",
    evidence: modelMileageEvidence
  }, mileageReason);
  record("Unusually low mileage", hasModelMileage && mileageAssessment.direction === "low" && {
    message: "Fewer miles than most listings for this model and year. Confirm the odometer reading and mileage records.",
    evidence: modelMileageEvidence
  }, mileageReason);

  const missing = [];
  if (!Number.isFinite(vehicle.askingPriceUsd) || vehicle.askingPriceUsd <= 0) missing.push("Full asking price");
  if (!Number.isFinite(mileage) || mileage < 0) missing.push("Mileage");
  if (!title || /^(?:unknown|n\/?a|unavailable)$/.test(title)) missing.push("Title status");
  if (!vehicle.vin) missing.push("VIN");
  record("Important details missing", missing.length && {
    displayName: "Details to confirm",
    message: "The listing doesn’t include " + missingDetailsList(missing.join(", ")) + ".",
    evidence: missing.join(", ")
  }, missing.length ? "Important listing details are missing; this alone does not mean the listing is misleading." : "Price, mileage, title status and VIN are present.");

  const vagueRepair = findSellerIssues(text).find((issue) => issue.issueId === "unspecified-repair");
  const nonRunning = evidence(/\b(?:mechanic'?s? special|doesn't run|does not run|won't run|not running|non[- ]running)\b/i);
  const repair = vagueRepair?.sourceText || nonRunning;
  record("Repair needs checking", repair && {
    message: "Ask exactly what work is needed, what it may cost, and whether the car can be driven.",
    evidence: repair
  }, repair ? "Seller describes repair needs or a non-running vehicle." : "No current vague-repair wording found.");

  const match = priceData?.match;
  const rating = priceData?.rating;
  const range = rating?.estimatedRange;
  const usablePrice = match && range && Number.isFinite(range.min) && range.min > 0 &&
    Number.isFinite(range.max) && range.max >= range.min &&
    Number.isFinite(rating.comparisonPrice) && rating.comparisonPrice > 0 &&
    Number.isFinite(rating.highPriceCutoff) && rating.highPriceCutoff >= range.max &&
    Number.isFinite(vehicle.askingPriceUsd) && vehicle.askingPriceUsd > 0 &&
    rating.askingPrice === vehicle.askingPriceUsd && !payment;
  const gauge = usablePrice ? dealGaugePosition(rating) : null;
  const limited = Boolean(priceData?.lowConfidence || match?.lowConfidence || match?.source !== "listings");
  const priceEvidence = usablePrice ? formatUsd(vehicle.askingPriceUsd) + " asking price; estimated range " +
    formatUsd(range.min) + "–" + formatUsd(range.max) : "";
  const skipped = payment ? "Skipped because the advertised price may be a payment." : "No usable deal analysis for this asking price.";
  const unusuallyLow = gauge?.segment === 0;
  record("Unusually low price", unusuallyLow && {
    message: limited ? "This price looks unusually low, but comparison data is limited. Confirm the full price and ask why." :
      "Ask why it is priced this low and confirm the full asking price.",
    evidence: priceEvidence
  }, usablePrice ? "Uses the same unusually-low threshold as the grey gauge segment." : skipped);
  const overpriced = gauge?.segment === 3;
  record("High asking price", overpriced && {
    message: limited ? "This price looks high, but comparison data is limited. Compare a few more listings." :
      "The asking price is much higher than similar listings. Compare prices before making an offer.",
    evidence: priceEvidence
  }, usablePrice ? "Uses the same overpriced threshold as the red gauge segment." : skipped);
  return { flags, checks };
}

function resetListingRedFlags() {
  redFlagRequest++;
  redFlagList.replaceChildren();
  redFlagStatus.textContent = "";
  redFlagDebug.textContent = "";
}

async function showListingRedFlags(vehicle, vinData, priceLookup) {
  const request = ++redFlagRequest;
  function render(priceData) {
    const result = checkListingRedFlags(vehicle, vinData, priceData);
    redFlagList.replaceChildren();
    for (const flag of result.flags) {
      const card = document.createElement("li");
      card.className = "issue-card";
      card.dataset.severity = "check";
      researchText(card, "p", flag.displayName || flag.name).className = "issue-name";
      researchText(card, "p", flag.message);
      if (flag.name !== "Important details missing") researchText(card, "p", flag.evidence).className = "issue-quote";
      if (flag.question) {
        const question = researchText(card, "p", "");
        researchText(question, "strong", "Ask the seller: ");
        question.append(flag.question);
      }
      redFlagList.append(card);
    }
    redFlagStatus.textContent = result.flags.length ? "" : "No listing red flags detected.";
    redFlagDebug.textContent = JSON.stringify(result, null, 2);
    return result;
  }
  let result = render(null);
  try {
    const priceData = await priceLookup;
    if (request !== redFlagRequest) return null;
    result = render(priceData);
  } catch {
    // Keep the listing checks if the price lookup fails.
  }
  return request === redFlagRequest ? result : null;
}
