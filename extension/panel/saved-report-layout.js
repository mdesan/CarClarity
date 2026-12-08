// Save the extension's report structure, not arbitrary HTML from the seller.
const savedLayoutTags = new Set(["section", "div", "h2", "h3", "h4", "p", "span", "strong", "small",
  "dl", "dt", "dd", "ul", "li", "details", "summary", "a", "br", "select", "option", "button",
  "svg", "path", "line", "circle"]);
const savedLayoutAttributes = new Set(["id", "class", "hidden", "open", "role", "aria-label", "aria-hidden",
  "aria-describedby", "aria-controls", "aria-expanded", "viewBox", "d", "pathLength", "x1", "y1", "x2", "y2",
  "cx", "cy", "r", "transform", "width", "height", "fill", "stroke", "stroke-width", "stroke-linecap",
  "stroke-linejoin", "type", "value", "selected", "disabled", "href", "data-severity"]);
const savedLayoutControls = new Set(["vehicleFields", "confirmVehicle", "editVehicle", "quickReportActions",
  "addIssueForm", "editIssues", "clarityChecklist", "clarityReportStatus", "generateReport", "retryReport", "chatCard"]);

function captureSavedNode(node) {
  if (node.nodeType === 3) return node.textContent;
  if (node.nodeType !== 1 || savedLayoutControls.has(node.id) ||
      node.classList.contains("review-card-toggle") || node.classList.contains("remove-issue")) return null;
  const tag = node.tagName.toLowerCase() === "form" ? "section" : node.tagName.toLowerCase();
  if (!savedLayoutTags.has(tag)) return null;
  if (tag === "button" && node.id !== "showDealRating" && !node.classList.contains("caution-icon")) return null;
  const attrs = {};
  for (const attribute of node.attributes) {
    if (savedLayoutAttributes.has(attribute.name)) attrs[attribute.name] = attribute.value;
  }
  if (tag === "select") attrs.disabled = "";
  if (tag === "option") {
    delete attrs.selected;
    if (node.selected) attrs.selected = "";
  }
  return { tag, attrs, children: [...node.childNodes].map(captureSavedNode).filter((child) => child !== null) };
}

function restoreSavedNode(data, prefix) {
  if (typeof data === "string") return document.createTextNode(data);
  if (!data || !savedLayoutTags.has(data.tag)) return null;
  const svg = ["svg", "path", "line", "circle"].includes(data.tag);
  const element = svg ? document.createElementNS("http://www.w3.org/2000/svg", data.tag) : document.createElement(data.tag);
  for (const [name, value] of Object.entries(data.attrs || {})) {
    if (!savedLayoutAttributes.has(name) || typeof value !== "string") continue;
    if (name === "id") {
      if (/^[\w-]+$/.test(value)) element.id = prefix + value;
    } else if (name === "aria-controls" || name === "aria-describedby") {
      element.setAttribute(name, value.split(/\s+/).map((id) => prefix + id).join(" "));
    } else if (name === "href") {
      const href = savedReportUrl(value);
      if (data.tag === "a" && href) element.setAttribute("href", href);
    } else if ((name === "fill" || name === "stroke") && !/^(none|currentColor|white|black|#[a-f\d]{3,8})$/i.test(value)) {
      continue;
    } else element.setAttribute(name, value);
  }
  const id = data.attrs?.id;
  if (id && /^[\w-]+$/.test(id)) element.classList.add("snapshot-" + id);
  if (id === "verificationStatus") element.classList.add("confirmation-complete");
  if (data.tag === "button") element.type = "button";
  if (data.tag === "select") element.disabled = true;
  if (data.tag === "a") { element.target = "_blank"; element.rel = "noopener noreferrer"; }
  for (const child of data.children || []) {
    const restored = restoreSavedNode(child, prefix);
    if (restored) element.append(restored);
  }
  return element;
}

function bindSavedRating(container, report) {
  const button = container.querySelector(".snapshot-showDealRating");
  const rating = container.querySelector(".snapshot-dealRating");
  if (!button || !rating) return;
  button.addEventListener("click", () => {
    const visible = rating.hidden;
    rating.hidden = !visible;
    const details = container.querySelector(".snapshot-dealDetails");
    if (details) { details.hidden = !visible; if (!visible) details.open = false; }
    const caution = container.querySelector(".snapshot-dealConfidence");
    if (caution) caution.hidden = !(visible && report.dealAnalysis?.summary?.lowConfidence);
    button.textContent = visible ? "Hide rating" : "Show me anyway";
    button.setAttribute("aria-expanded", String(visible));
  });
}

function renderSavedReportCards(report, container, prefix = "saved-") {
  container.replaceChildren();
  if (report.layout?.length) {
    for (const data of report.layout) {
      const card = restoreSavedNode(data, prefix);
      if (!card) continue;
      container.append(card);
      setupReportCard(card, data.attrs?.id !== "clarityReportCard");
    }
    bindSavedRating(container, report);
  } else {
    renderOlderSavedReport(report, container, prefix);
  }
  const vehicleCard = container.querySelector(".snapshot-vehicleForm");
  if (vehicleCard) {
    let link = vehicleCard.querySelector(".snapshot-previewLink");
    if (!link) {
      const line = savedText(vehicleCard, "p", "");
      line.className = "vehicle-listing-link";
      savedLink(line, "Open original listing", report.vehicle.listingUrl);
    } else {
      link.href = savedReportUrl(report.vehicle.listingUrl);
      link.hidden = !savedReportUrl(report.vehicle.listingUrl);
    }
  }
  appendSavedDebug(report, container);
}

// Reports saved before layout snapshots still use the same cards and controls.
function renderOlderSavedReport(report, container, prefix) {
  function card(title, collapsed = true) {
    const element = savedText(container, "section", "");
    element.className = "review-card";
    savedText(element, "h2", title);
    setupReportCard(element, collapsed);
    return element;
  }
  function section(parent, title) {
    const stored = report.sections.find((item) => item.title === title);
    if (!stored) return;
    savedText(parent, "p", stored.text).className = "saved-section-text";
    for (const link of stored.links || []) savedLink(savedText(parent, "p", ""), link.text, link.url);
  }
  const car = report.vehicle;
  const vehicle = card("Vehicle details");
  vehicle.classList.add("snapshot-vehicleForm");
  const fields = savedText(vehicle, "dl", "");
  fields.className = "vehicle-preview";
  for (const [name, value] of [["Year", car.year], ["Make", car.make], ["Model", car.model], ["Trim", car.trim || "N/A"],
    ["Mileage", Number.isFinite(car.mileageMiles) ? car.mileageMiles.toLocaleString("en-US") + " mi" : "Unavailable"]]) {
    savedText(fields, "dt", name); savedText(fields, "dd", String(value ?? "Unavailable"));
  }
  section(card("Vehicle overview"), "Vehicle overview");
  const flags = card("Listing red flags");
  const list = savedText(flags, "ul", "");
  list.className = "issue-cards";
  for (const flag of report.redFlags?.flags || []) {
    const item = savedText(list, "li", "");
    item.className = "issue-card";
    item.dataset.severity = "check";
    savedText(item, "p", flag.displayName || flag.name).className = "issue-name";
    savedText(item, "p", flag.message || "");
    savedText(item, "p", flag.evidence || "").className = "issue-quote";
    const ask = flag.question || sellerQuestionForFlag(flag.name, flag.evidence);
    if (ask) {
      const question = savedText(item, "p", "");
      savedText(question, "strong", "Ask the seller: ");
      question.append(ask);
    }
  }
  if (!report.redFlags?.flags?.length) savedText(flags, "p", report.redFlags ? "No listing red flags detected." : "Listing checks were unavailable.");
  const issues = card("Vehicle issues");
  for (const title of ["What the seller mentioned", "Worth checking", "Possible model recalls", "VIN recall check"]) {
    const group = savedText(issues, "details", "");
    savedText(group, "summary", title);
    section(group, title);
  }
  const observations = card("Observations");
  const observationsList = savedText(observations, "ul", "");
  for (const issue of report.userIssues || []) savedText(observationsList, "li", issue.name);
  if (!report.userIssues?.length) savedText(observations, "p", "No observations recorded.");
  section(observations, "Repair estimates");
  const deal = card("Deal analysis");
  const rating = report.dealAnalysis?.rating;
  if (rating?.estimatedRange && Number.isFinite(rating.askingPrice)) {
    const gauge = restoreSavedNode(captureSavedNode(document.getElementById("dealScale")), prefix);
    const needle = gauge.querySelector(".snapshot-dealNeedle");
    needle.setAttribute("transform", "rotate(" + dealGaugePosition(rating).angle + " 110 104)");
    gauge.setAttribute("aria-label", savedMoney(car.askingPriceUsd) + " asking price. " + report.dealAnalysis.summary?.label);
    deal.append(gauge);
  }
  savedText(deal, "p", report.dealAnalysis?.summary?.label || "Price comparison unavailable.").className = "deal-gauge-caption";
  savedText(deal, "p", "Estimated price range " + savedRange(report)).className = "deal-gauge-caption";
  if (report.dealAnalysis?.summary?.lowConfidence) savedText(deal, "p", "Limited comparable data. Treat this as a rough estimate.");
  const method = savedText(deal, "details", "");
  savedText(method, "summary", "How we compared prices");
  section(method, "How we compared prices");
  savedText(card("Clarity report", false), "p", report.summary);
}
