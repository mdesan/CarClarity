const listingIssues = document.getElementById("listingIssues");
const listingIssuesStatus = document.getElementById("listingIssuesStatus");
const listingIssuesList = document.getElementById("listingIssuesList");
const listingGoodSigns = document.getElementById("listingGoodSigns");
const listingGoodSignsList = document.getElementById("listingGoodSignsList");
const listingIssuesNote = document.getElementById("listingIssuesNote");
const issueSeverities = {
  serious: { rank: 0, label: "Serious" },
  check: { rank: 1, label: "Check before buying" },
  minor: { rank: 2, label: "Minor" }
};
// Written ahead of time because a title problem can appear only in Craigslist's specs, where Gemini's quotes can't show it.
const titleProblems = {
  rebuilt: {
    name: "Rebuilt title",
    severity: "serious",
    meaning: "An insurance company once decided this car was too damaged to be worth fixing. It was later repaired and passed a state inspection.",
    whyItMatters: "It’s usually worth much less, can be harder to insure, and the repairs may not have been done well.",
    whatToDo: "Ask what happened and for the repair records, and have a mechanic inspect it before paying."
  },
  salvage: {
    name: "Salvage title",
    severity: "serious",
    meaning: "An insurance company decided this car was too damaged to be worth fixing.",
    whyItMatters: "In many states it can’t be driven until it’s repaired and inspected. It can also be hard to insure, and the damage may not be fully fixed.",
    whatToDo: "Ask what happened to it and have a mechanic inspect it before paying."
  },
  lien: {
    name: "Lien on the title",
    severity: "check",
    meaning: "A lender still has a legal claim on this car, usually because a loan isn’t paid off.",
    whyItMatters: "The seller may not be able to give you the title until the loan is paid, so you could pay for a car you don’t legally own yet.",
    whatToDo: "Ask for proof that the loan will be paid off, and don’t pay until you know you’ll get the title."
  },
  missing: {
    name: "Missing title",
    severity: "serious",
    meaning: "The seller doesn’t have the title, the document that proves who owns the car.",
    whyItMatters: "Without it, you may not be able to register the car in your name.",
    whatToDo: "Ask the seller to get a replacement title from the state before you pay."
  },
  "parts only": {
    name: "Parts-only title",
    severity: "serious",
    meaning: "This car is being sold for its parts and isn’t meant to be driven.",
    whyItMatters: "In most states it can’t be registered for the road, even if it looks fine.",
    whatToDo: "Only buy it if you want it for parts, not as a car to drive."
  }
};
const issuesWorkerUrl = "https://carclarity-worker.mdesan.workers.dev";
const maxDescriptionLength = 6000;
// Keeps each listing's result for this session so Gemini's free quota isn't used twice.
const issueResults = new Map();
let activeIssues = null;

function resetListingIssues() {
  setLookupStatus("gemini");
  activeIssues = null;
  listingIssues.hidden = true;
  listingIssuesStatus.textContent = "";
  listingIssuesList.replaceChildren();
  listingGoodSigns.hidden = true;
  listingGoodSignsList.replaceChildren();
  listingIssuesNote.hidden = true;
}

function comparableText(text) {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function addIssueText(card, className, text) {
  const line = document.createElement("p");
  line.className = className;
  line.textContent = text;
  card.append(line);
}

function addIssueDetail(card, label, text) {
  const line = document.createElement("p");
  const name = document.createElement("strong");
  name.textContent = label + " ";
  line.append(name, text);
  card.append(line);
}

function issueCard(issue) {
  const card = document.createElement("li");
  card.className = "issue-card";
  card.dataset.severity = issue.severity;
  addIssueText(card, "issue-name", issue.name);
  addIssueText(card, "issue-severity", issueSeverities[issue.severity].label);
  addIssueText(card, "issue-quote", issue.source ?? "“" + issue.quote + "”");
  addIssueDetail(card, "What it means:", issue.meaning);
  addIssueDetail(card, "Why it matters:", issue.whyItMatters);
  addIssueDetail(card, "What to do:", issue.whatToDo);
  return card;
}

function sellerClaimCard(issue) {
  const card = document.createElement("li");
  card.className = "issue-card";
  card.dataset.severity = issue.severity === "minor" ? "good" : "check";
  addIssueText(card, "issue-name", issue.name);
  addIssueText(card, "issue-severity", issue.status === "fixed" ? "Seller-reported repair" : "Seller’s claim");
  addIssueText(card, "issue-quote", "“" + issue.quote + "”");
  addIssueDetail(card, "What it means:", issue.meaning);
  if (issue.severity !== "minor") addIssueDetail(card, "Why to verify:", issue.whyItMatters);
  addIssueDetail(card, "What to do:", issue.whatToDo);
  return card;
}

function groupSellerIssues(allIssues, description, shownTitleProblem) {
  if (!Array.isArray(allIssues)) throw new Error("Seller analysis did not return an issue list.");
  // A quote the seller never wrote means Gemini made it up, so that item is dropped.
  const seller = comparableText(description);
  const verified = allIssues.filter((issue) => {
    if (!issue || typeof issue.name !== "string" || typeof issue.quote !== "string" ||
        !["current", "fixed", "fine"].includes(issue.status) || !Object.hasOwn(issueSeverities, issue.severity)) return false;
    const quote = comparableText(issue.quote);
    return quote && seller.includes(quote);
  });
  // The title card is already on the page, so Gemini's version of the same problem would repeat it.
  const repeatsTitleCard = (issue) => {
    const text = (issue.name + " " + issue.quote).toLowerCase();
    return shownTitleProblem && text.includes("title") && text.includes(shownTitleProblem);
  };
  const issues = verified.filter((issue) => !repeatsTitleCard(issue));
  // Severity describes what to verify; status says whether a problem exists now.
  const concerns = issues
    .filter((issue) => issue.status === "current")
    .sort((a, b) => issueSeverities[a.severity].rank - issueSeverities[b.severity].rank);
  const claims = issues.filter((issue) => issue.status === "fine" || issue.status === "fixed");
  return { verified, concerns, claims };
}

function renderIssues(allIssues, description, shownTitleProblem) {
  const { verified, concerns, claims } = groupSellerIssues(allIssues, description, shownTitleProblem);

  listingIssuesStatus.textContent = concerns.length || shownTitleProblem ? "" : verified.length
    ? "No current problems identified. Verify the seller’s claims below."
    : "No supported condition details were identified in the seller’s description.";
  listingIssuesList.append(...concerns.map(issueCard));
  listingGoodSignsList.append(...claims.map(sellerClaimCard));
  listingGoodSigns.hidden = !claims.length;
  if (concerns.length || claims.length) listingIssuesNote.hidden = false;
  return concerns;
}

async function requestIssues(car, description) {
  const response = await fetch(issuesWorkerUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...car, description }),
    signal: AbortSignal.timeout(35000)
  });
  if (!response.ok) throw new Error("Worker returned " + response.status);
  return (await response.json()).issues;
}

function showListingIssues(vehicle, retry = false) {
  const description = (vehicle.sellerDescription || "").trim().slice(0, maxDescriptionLength);
  const car = {
    year: vehicle.year,
    make: vehicle.make,
    model: vehicle.model,
    mileageMiles: vehicle.mileageMiles ?? null,
    titleStatus: vehicle.sellerSpecs?.titleStatus ?? null
  };
  const key = JSON.stringify([vehicle.listingUrl, car, description]);
  // The panel refreshes on every confirmation change. Only a different car or listing needs new work.
  if (activeIssues?.key === key && !(retry && activeIssues.failed)) return;
  resetListingIssues();
  const request = { key };
  activeIssues = request;
  listingIssues.hidden = false;

  // Shown right away and doesn't depend on Gemini.
  const titleStatus = (car.titleStatus || "").trim().toLowerCase();
  const titleProblem = Object.hasOwn(titleProblems, titleStatus) ? titleStatus : null;
  if (titleProblem) {
    listingIssuesList.append(issueCard({ ...titleProblems[titleProblem], source: "Listed in Craigslist’s title status" }));
    listingIssuesNote.hidden = false;
  }
  request.concerns = loadSellerIssues(request, car, description, titleProblem);
}

// Resolves to the problem cards shown, or null if the description couldn't be analyzed.
async function loadSellerIssues(request, car, description, titleProblem) {
  if (!description) {
    setLookupStatus("gemini", "Skipped because the listing has no description");
    listingIssuesStatus.textContent = "The seller didn’t write a description to analyze.";
    return [];
  }

  listingIssuesStatus.textContent = "Reading the seller’s description…";
  setLookupStatus("gemini", "Loading…");
  try {
    if (!issueResults.has(request.key)) {
      issueResults.set(request.key, requestIssues(car, description).catch((error) => {
        issueResults.delete(request.key);
        throw error;
      }));
    }
    const issues = await issueResults.get(request.key);
    if (activeIssues !== request) return [];
    const concerns = renderIssues(issues, description, titleProblem);
    setLookupStatus("gemini", "Loaded");
    return concerns;
  } catch (error) {
    if (activeIssues !== request) return [];
    request.failed = true;
    setLookupStatus("gemini", error.name === "TimeoutError" ? "Timed out" : "Could not analyze the listing");
    listingIssuesStatus.textContent = "We couldn’t analyze the seller’s description right now. Try again in a moment.";
    return null;
  }
}

// Used by the Repair costs section, which waits for the Vehicle issues result.
function currentSellerConcerns() {
  return activeIssues?.concerns ?? Promise.resolve([]);
}
