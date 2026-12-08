function readCraigslistListing(tabId, page = document, listingUrl = location.href) {
  const url = new URL(listingUrl);
  // Shared links leave the category out of the URL. Read it from the breadcrumb.
  if (url.pathname.startsWith("/view/d/")) {
    const categoryLink = page.querySelector(".breadcrumbs .category a");
    if (!categoryLink) return null;

    const category = new URL(categoryLink.getAttribute("href") || categoryLink.href, url).searchParams.get("cat");
    if (category !== "cta" && category !== "cto" && category !== "ctd") return null;
  }

  function nodeText(node) {
    return (node?.innerText ?? node?.textContent ?? "").trim();
  }

  function text(selector) {
    return nodeText(page.querySelector(selector));
  }

  const title = text("#titletextonly");
  const description = text("#postingbody");
  if (!title && !description) return null;

  function readNumber(value, pattern, allowK = false) {
    const match = value?.match(pattern);
    if (!match) return null;
    let number = Number(match[1].replaceAll(",", ""));
    if (allowK && match[2]) number *= 1000;
    return Number.isFinite(number) && number <= Number.MAX_SAFE_INTEGER ? number : null;
  }

  const legacyVehicle = text(".attrgroup span.postingtitle");
  const legacyYear = legacyVehicle?.match(/^(\d{4}|['’]?\d{2})(?=\s|$)/)?.[1];
  const yearText = text(".attrgroup .year") || legacyYear || "";
  const nextYear = new Date().getFullYear() + 1;
  let year = null;
  if (/^\d{4}$/.test(yearText)) {
    year = Number(yearText);
  } else if (/^['’]?\d{2}$/.test(yearText)) {
    const shortYear = Number(yearText.slice(-2));
    year = 2000 + shortYear;
    if (year > nextYear) year -= 100;
  }
  if (year !== null && (year < 1900 || year > nextYear)) year = null;
  const legacyMakeModel = legacyYear ? legacyVehicle.slice(legacyYear.length).trim() : legacyVehicle;
  const vehicle = (text(".attrgroup .makemodel") || legacyMakeModel)
    ?.replace(/\s+/g, " ");

  // FuelEconomy.gov vehicles.csv: makes from 1984+ car, wagon, SUV, pickup,
  // minivan, two-seater, and passenger van records.
  const makes = [
    "acura", "alfa romeo", "asc incorporated", "aston martin", "audi", "aurora cars ltd",
    "autokraft limited", "avanti motor corporation", "bentley", "bertone", "bill dovell motor car company",
    "bitter gmbh and co. kg", "bmw", "bmw alpina", "bugatti", "bugatti rimac", "buick", "byd",
    "cadillac", "ccc engineering", "chevrolet", "chrysler", "coda automotive", "consulier industries inc",
    "cx automotive", "dabryan coach builders inc", "dacia", "daewoo", "daihatsu", "dodge", "eagle",
    "environmental rsch and devp corp", "evans automobiles", "excalibur autos", "federal coach",
    "ferrari", "fiat", "fisker", "ford", "genesis", "geo", "gmc", "goldacre", "honda", "hummer",
    "hyundai", "import foreign auto sales inc", "import trade services", "ineos automotive", "infiniti",
    "isis imports ltd", "isuzu", "j.k. motors", "jaguar", "jba motorcars, inc.", "jeep", "kandi", "karma",
    "kenyon corporation of america", "kia", "koenigsegg", "lambda control systems", "lamborghini",
    "land rover", "lexus", "lincoln", "london coach co inc", "lordstown", "lotus", "lucid", "mahindra",
    "maserati", "maybach", "mazda", "mcevoy motors", "mclaren automotive", "mercedes-benz", "mercury",
    "merkur", "mini", "mitsubishi", "morgan", "nissan", "oldsmobile", "pagani", "panos",
    "panoz auto-development", "panther car company limited", "pas inc - gmc", "pas, inc", "peugeot",
    "pininfarina", "plymouth", "polestar", "pontiac", "porsche", "quantum technologies", "qvale", "ram",
    "red shift ltd.", "renault", "rivian", "rolls-royce", "roush performance", "ruf automobile",
    "ruf automobile gmbh", "saab", "saleen", "saleen performance", "saturn", "scion", "shelby", "smart",
    "spyker", "srt", "sterling", "sti", "subaru", "suzuki", "tecstar, lp", "tesla", "texas coach company",
    "toyota", "tvr engineering ltd", "vector", "vinfast", "volkswagen", "volvo", "wallace environmental", "yugo"
  ];
  const aliases = {
    "am general": "am general",
    "chevy": "chevrolet",
    "datsun": "datsun",
    "ineos": "ineos automotive",
    "mclaren": "mclaren automotive",
    "mercedes benz": "mercedes-benz",
    "panoz": "panoz auto-development",
    "rolls royce": "rolls-royce",
    "vw": "volkswagen"
  };
  // Check longer names first so BMW Alpina matches before BMW.
  const makeNames = [...makes, ...Object.keys(aliases)];
  makeNames.sort((a, b) => b.length - a.length);
  const lowerVehicle = vehicle?.toLowerCase() || "";
  const makeText = makeNames.find((name) => lowerVehicle === name || lowerVehicle.startsWith(name + " "));
  const make = makeText ? aliases[makeText] || makeText : null;
  const modelValue = makeText ? vehicle.slice(makeText.length).trim() : "";
  const ambiguousModel = /\s(?:or|\/)\s|[|*]|^(?:unknown|other|n\/?a)$/i.test(modelValue);
  const modelText = ambiguousModel ? "" : modelValue;
  const titleParts = title?.split(/\s+[|*•]\s*/) ?? [];
  const headline = titleParts[0]?.replace(/^[^\p{L}\p{N}]+/u, "").trim();
  const expectedHeadline = [year, makeText, modelText].join(" ").toLowerCase();

  const details = [];
  const price = text(".postingtitletext .price");
  const askingPriceUsd = readNumber(price, /^\$?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?)$/);
  let mileageMiles = null;
  let vin = null;
  const sellerSpecs = {
    condition: null,
    titleStatus: null,
    cylinders: null,
    drivetrain: null,
    fuelType: null,
    paintColor: null,
    transmission: null,
    bodyStyle: null,
    size: null
  };
  const specFields = {
    "condition": "condition",
    "title status": "titleStatus",
    "drive": "drivetrain",
    "fuel": "fuelType",
    "paint color": "paintColor",
    "transmission": "transmission",
    "type": "bodyStyle",
    "size": "size"
  };
  if (title) details.push(title);
  if (price) details.push("Price: " + price);

  const specs = page.querySelectorAll(".attrgroup .attr, p.attrgroup > span");
  for (const spec of specs) {
    const line = nodeText(spec).replace(/\s+/g, " ");
    if (/^(?:vin\s*:|show vin data\b)/i.test(line)) {
      const value = nodeText(spec.querySelector(".valu")) || line;
      const foundVin = value.match(/\b[A-HJ-NPR-Z0-9]{17}\b/i);
      if (foundVin) vin = foundVin[0].toUpperCase();
      continue;
    }
    const labeledSpec = line.match(/^([^:]+):\s*(.+)$/);
    if (labeledSpec) {
      const label = labeledSpec[1].trim().toLowerCase();
      const value = labeledSpec[2];
      if (label === "odometer") {
        mileageMiles = readNumber(value, /^(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k)?\s*(?:mi(?:les)?)?$/i, true);
      } else if (label === "cylinders") {
        sellerSpecs.cylinders = readNumber(value, /^(\d+)\s*(?:cylinders?)?$/i);
      } else if (Object.hasOwn(specFields, label)) {
        sellerSpecs[specFields[label]] = value;
      }
    }
    if (line) details.push(line);
  }
  const excludedType = /^(?:motorcycle|moped|scooter|atv|rv|motorhome|bus|boat|aircraft|commercial truck|cargo van)$/i;
  const commercialBody = /\b(?:box truck|dump truck|tow truck|flatbed truck|semi[- ]truck|tractor[- ]trailer|commercial truck|cargo van|chassis cab|cab and chassis|motorhome|school bus)\b/i;
  const commercialMake = /^(?:freightliner|kenworth|peterbilt|mack|western star)\b/i;
  const advertisedVehicle = headline?.split(/\b(?:trade for|trades? welcome|will trade|swap for)\b/i)[0] || "";
  if (!sellerSpecs.drivetrain && year && makeText && modelText) {
    const titleKey = advertisedVehicle.toLowerCase().replace(/[^a-z0-9]/g, "");
    const vehicleKey = expectedHeadline.replace(/[^a-z0-9]/g, "");
    if (titleKey.startsWith(vehicleKey)) {
      const drives = new Set(advertisedVehicle.toUpperCase().match(/\b(?:AWD|4WD|FWD|RWD|2WD|4X4|4MATIC)\b/g));
      if (drives.size === 1) sellerSpecs.drivetrain = [...drives][0];
    }
  }
  if (excludedType.test(sellerSpecs.bodyStyle || "") || commercialBody.test(vehicle || "") ||
      commercialBody.test(advertisedVehicle) || commercialMake.test(vehicle || "")) {
    return { unsupportedReason: "CarClarity supports passenger vehicles and pickup trucks only." };
  }
  if (!vin && year !== null && year < 1984) {
    return { unsupportedReason: "CarClarity supports model years 1984 and newer." };
  }
  details.push("VIN: " + (vin || "Unavailable"));

  let postId = null;
  for (const info of page.querySelectorAll(".postinginfo, .postinginfos")) {
    const match = nodeText(info).match(/\bpost\s+id\s*:\s*(\d+)/i);
    if (match) {
      postId = match[1];
      break;
    }
  }
  // Classic listing URLs end in the numeric post ID. Shared links use a different ID.
  if (!postId) postId = url.pathname.match(/\/(\d+)\.html$/)?.[1] ?? null;
  if (postId) details.push("Post ID: " + postId);

  const photo = page.querySelector('meta[property="og:image"]')?.getAttribute("content") ||
    page.querySelector("#thumbs a")?.getAttribute("href") ||
    page.querySelector(".gallery .slide img")?.getAttribute("src");
  let thumbnailUrl = null;
  try {
    const imageUrl = new URL(photo || "", url);
    if (imageUrl.protocol === "https:" && imageUrl.hostname === "images.craigslist.org" &&
        !imageUrl.username && !imageUrl.password) thumbnailUrl = imageUrl.href;
  } catch {}

  // Only contacts already included in the post are read. No Reply request is made.
  const contactEmail = page.querySelector('#postingbody a[href^="mailto:"]')?.getAttribute("href")?.slice(7).split("?")[0];
  const contactPhone = page.querySelector('#postingbody a[href^="tel:"]')?.getAttribute("href")?.slice(4);
  const email = (contactEmail || description).match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)?.[0] || null;
  // Separators avoid mistaking a price, mileage, VIN, or post ID for a phone number.
  const phone = contactPhone || description.match(/(?<!\d)(?:\+?1[ .-]?)?(?:\(\d{3}\)\s*|\d{3}[ .-])\d{3}[ .-]\d{4}(?!\d)/)?.[0] || null;

  const listingData = {
    tabId,
    listingUrl,
    postId,
    thumbnailUrl,
    sellerContact: { email, phone },
    sourceSite: "Craigslist",
    vehicleTitle: null,
    postTitle: title || "",
    year,
    make,
    model: null,
    trim: null,
    askingPriceUsd,
    mileageMiles,
    vin,
    sellerSpecs,
    sellerDescription: description || "",
    userVerified: false
  };
  return { listingData, details, listedModel: modelText };
}
