const savedPanel = document.getElementById("savedReportsPanel");
const savedList = document.getElementById("savedReportsList");
const savedStatus = document.getElementById("savedReportsStatus");
const savedViewer = document.getElementById("savedReportViewer");
const savedComparison = document.getElementById("savedComparison");
const openSavedButton = document.getElementById("openSavedReports");
const bookmarkReport = document.getElementById("bookmarkReport");
const saveReportStatus = document.getElementById("saveReportStatus");
let saveableReport = null;
let currentSavedReport = null;
let viewedReport = null;
let renderedSavedReport = null;
let renderedCachedReport = null;
let savedView = null;
let bookmarkBusy = false;
let bookmarkViewRequest = 0;
let savedReportItems = [];
let savedListRequest = 0;
let selectingReports = false;
let savedRegenerationRequest = 0;
let lastSavedReportUpdate = null;
const comparedReportIds = new Set();

function savedText(parent, tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  parent.append(element);
  return element;
}

function savedButton(parent, label, action) {
  const button = savedText(parent, "button", label);
  button.type = "button";
  button.addEventListener("click", action);
  return button;
}

function savedReportUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function savedLink(parent, label, url) {
  const href = savedReportUrl(url);
  if (!href) return;
  const link = savedText(parent, "a", label);
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
}

function savedCarName(report) {
  const car = report.vehicle;
  return [car.year, car.make, car.model, car.trim].filter(Boolean).join(" ");
}

function savedSource(report) {
  const url = savedReportUrl(report.vehicle.listingUrl);
  if (!url) return "Unavailable";
  const host = new URL(url).hostname;
  return /(^|\.)craigslist\.org$/i.test(host) ? "Craigslist" : host;
}

function savedDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" }) : "Unavailable";
}

function savedMoney(value) {
  return Number.isFinite(value) && value > 0 ? "$" + value.toLocaleString("en-US") : "Unavailable";
}

function savedRange(report) {
  const range = report.dealAnalysis?.summary?.estimatedRange;
  return range ? savedMoney(range.min) + "–" + savedMoney(range.max) : "Unavailable";
}

function setSaveableReport(report) {
  saveableReport = report;
  if (report) currentSavedReport = null;
  bookmarkViewRequest++;
  saveReportStatus.textContent = "";
  saveReportStatus.classList.remove("error", "confirmation-complete");
  updateBookmark();
  if (report && supportedSavedVehicle(report.vehicle)) return refreshGeneratedSavedReport(report);
}

async function refreshGeneratedSavedReport(report) {
  const update = { listingUrl: report.vehicle.listingUrl, postId: report.vehicle.postId, status: "Updating" };
  lastSavedReportUpdate = update;
  try {
    // Capture the completed listing before any await can switch the live panel.
    const snapshot = captureSavedReport();
    const result = await savedReportMessage("refresh", { report: snapshot });
    update.status = result.updated === false ? "Skipped" : "Updated";
    update.reason = result.reason || null;
    await loadSavedReports();
  } catch {
    update.status = "Failed";
    if (saveableReport !== report) return;
    saveReportStatus.textContent = "Couldn’t update saved reports. Unsave and save again to retry.";
    saveReportStatus.classList.add("error");
  } finally {
    updateSavedReportDebug();
  }
}

function bookmarkTarget() {
  if (savedView && savedView !== "report") return null;
  return savedView === "report" ? viewedReport : saveableReport || currentSavedReport;
}

function sameSavedListing(report, target) {
  if (target.id === report.id) return true;
  const address = savedReportUrl(target.vehicle.listingUrl);
  if (!address) return false;
  const url = new URL(address);
  const postId = target.vehicle.postId || url.pathname.match(/\/(\d+)\.html$/)?.[1];
  if (postId && /(^|\.)craigslist\.org$/i.test(url.hostname) &&
      (report.id === "craigslist:" + postId || String(report.vehicle.postId) === String(postId))) return true;
  const other = new URL(report.vehicle.listingUrl);
  return url.hostname.replace(/^www\./, "") === other.hostname.replace(/^www\./, "") &&
    url.pathname.replace(/\/$/, "") === other.pathname.replace(/\/$/, "");
}

function updateBookmark() {
  bookmarkReport.hidden = savedView === "list" || savedView === "compare";
  const target = bookmarkTarget();
  const saved = target && savedReportItems.find((report) => sameSavedListing(report, target));
  bookmarkReport.classList.toggle("is-saved", Boolean(saved));
  bookmarkReport.setAttribute("aria-pressed", String(Boolean(saved)));
  const unsupported = target && !supportedSavedVehicle(target.vehicle);
  bookmarkReport.disabled = !target || bookmarkBusy || (!saved && unsupported);
  bookmarkReport.setAttribute("aria-label", saved ? "Unsave report" : "Save report");
  bookmarkReport.title = !target ? "Open or generate a report to save it" : saved ? "Unsave report" : unsupported ? "This listing is not supported" : "Save report";
  updateSavedListingHome();
  if (savedView === "report") document.getElementById("savedReportsTitle").textContent = saved ? "Saved report" : "Report";
  updateSavedReportDebug();
}

function updateSavedReportDebug() {
  document.getElementById("savedReportDebug").textContent = JSON.stringify({
    screen: savedView || "home", savedCount: savedReportItems.length,
    selectedForComparison: [...comparedReportIds], bookmarkBusy,
    displayedListing: bookmarkTarget()?.vehicle?.listingUrl || null,
    lastSavedReportUpdate,
    reports: savedReportItems.map((report) => ({ id: report.id, listingUrl: report.vehicle.listingUrl,
      savedAt: report.savedAt, generationStartedAt: report.generationStartedAt, generatedAt: report.generatedAt,
      hasLayout: Boolean(report.layout?.length), supported: supportedSavedVehicle(report.vehicle) }))
  }, null, 2);
}

function appendSavedDebug(report, container) {
  const debug = savedText(container, "div", "");
  debug.className = "saved-report-debug";
  debug.hidden = !debugMode.checked;
  const group = savedText(debug, "details", "");
  savedText(group, "summary", "Saved report data");
  const { layout, ...data } = report;
  savedText(group, "pre", JSON.stringify({ ...data, layoutCards: layout?.map((card) => card.attrs?.id || card.tag) || [] }, null, 2));
}

function updateSavedDebugVisibility() {
  for (const section of document.querySelectorAll(".saved-report-debug")) section.hidden = !debugMode.checked;
  updateSavedReportDebug();
}

function updateSavedListingHome() {
  const notice = document.getElementById("savedListingNotice");
  const home = document.getElementById("cachedReportHome");
  const stored = currentSavedReport && savedReportItems.some((report) => sameSavedListing(report, currentSavedReport));
  notice.hidden = !stored;
  home.hidden = !currentSavedReport || Boolean(stored);
  // A stored report waits behind View report. Only an unsaved, in-memory copy
  // remains on Home so removing a bookmark never discards what the user read.
  if (!home.hidden && renderedCachedReport !== currentSavedReport) {
    renderSavedReportCards(currentSavedReport, home, "cached-");
    renderedCachedReport = currentSavedReport;
  }
}

function setSavedView(view) {
  savedView = view;
  if (view !== "compare") {
    selectingReports = false;
    comparedReportIds.clear();
  }
  bookmarkViewRequest++;
  savedPanel.hidden = !view;
  document.getElementById("liveReportView").hidden = Boolean(view);
  document.getElementById("savedReportsLibrary").hidden = view !== "list";
  savedViewer.hidden = view !== "report";
  document.getElementById("savedReportsTitle").textContent = view === "report" ? "Saved report" : view === "compare" ? "Compare reports" : "Saved reports";
  document.getElementById("savedReportsHome").hidden = !view;
  const backLabel = view === "report" || view === "compare" ? "Back to saved reports" : "Back to home";
  document.getElementById("savedReportsHome").setAttribute("aria-label", backLabel);
  document.getElementById("savedReportsHome").title = backLabel;
  saveReportStatus.textContent = "";
  document.querySelector(".panel-settings").open = false;
  renderSavedReports();
}

function openSavedReport(report) {
  viewedReport = report;
  renderedSavedReport = null;
  setSavedView("report");
  renderSavedReportViewer();
  window.scrollTo(0, 0);
}

function resetSavedListingView() {
  currentSavedReport = null;
  renderedCachedReport = null;
  document.getElementById("cachedReportHome").hidden = true;
  document.getElementById("cachedReportHome").replaceChildren();
  updateBookmark();
  refreshSavedRegeneration();
}

async function canRegenerateSavedReport(report, tab) {
  if (!report || !supportedSavedVehicle(report.vehicle)) return false;
  try {
    if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (supportedSavedListingUrl(tab?.url)) return sameSavedListing(report, { vehicle: { listingUrl: tab.url } });
    const url = new URL(tab?.url);
    if (!/(^|\.)craigslist\.org$/i.test(url.hostname) || !url.pathname.includes("/search/")) return false;
    const selection = await getPreviewSelection(tab);
    return Boolean(selection && sameSavedListing(report, { vehicle: { listingUrl: selection.listingUrl } }));
  } catch { return false; }
}

async function refreshSavedRegeneration() {
  const request = ++savedRegenerationRequest;
  const buttons = [[document.getElementById("regenerateSavedReport"), currentSavedReport],
    [savedViewer.querySelector(".saved-report-regenerate"), viewedReport]];
  for (const [button, report] of buttons) {
    if (!button) continue;
    const enabled = await canRegenerateSavedReport(report);
    if (request !== savedRegenerationRequest) return;
    button.disabled = !enabled;
    button.title = enabled ? "Read this listing again and rebuild its report" : "Open the matching Craigslist listing to regenerate this report";
  }
}

async function regenerateSavedReport(report) {
  if (!await canRegenerateSavedReport(report)) { refreshSavedRegeneration(); return; }
  setSavedView(null);
  showListing(true, report);
}

// Store readable section snapshots as text, never executable seller HTML.
function savedSection(id, title) {
  const original = document.getElementById(id);
  if (!original || original.hidden) return { title, text: "Unavailable at save time.", links: [] };
  const copy = original.cloneNode(true);
  for (const element of copy.querySelectorAll("[hidden], button, input, select, svg, [role='tooltip']")) element.remove();
  const links = [...copy.querySelectorAll("a")].map((link) => ({ text: link.textContent, url: link.href }));
  for (const element of copy.querySelectorAll("p, li, dt, dd, summary, h2, h3, h4, small")) element.append("\n");
  const text = copy.textContent.split("\n").map((line) => line.trim()).filter(Boolean).join("\n");
  return { title, text: text || "No details available at save time.", links };
}

function captureSavedReport() {
  if (!saveableReport) throw new Error("Generate a report before saving it.");
  let research = null;
  try { research = JSON.parse(document.getElementById("researchJson").textContent); } catch { /* Research may be unavailable. */ }
  const sections = [
    ["researchOverview", "Vehicle overview"], ["listingIssues", "What the seller mentioned"],
    ["researchComplaintsSection", "Worth checking"], ["researchRecallsSection", "Possible model recalls"],
    ["vinRecallCheck", "VIN recall check"], ["sellerIssues", "Your observations"],
    ["repairCosts", "Repair estimates"], ["dealComparisonContent", "How we compared prices"],
    ["researchSources", "Research sources"]
  ].map(([id, title]) => savedSection(id, title));
  const layout = [...document.querySelectorAll("#vehicleForm, #reportSections > .review-card")]
    .filter((card) => !card.hidden).map(captureSavedNode).filter(Boolean);
  return JSON.parse(JSON.stringify({ ...saveableReport, schemaVersion: 1, research, sections, layout }));
}

async function savedReportMessage(action, fields = {}) {
  const result = await chrome.runtime.sendMessage({ type: "saved-reports", action, ...fields });
  if (!result?.ok) throw new Error(result?.error || "Saved reports could not be reached. Please try again.");
  return result;
}

async function findSavedListing(vehicle) {
  try {
    return (await savedReportMessage("find", { vehicle })).report;
  } catch {
    // A local-storage failure must not prevent the normal listing workflow.
    return null;
  }
}

function showSavedListing(report) {
  currentSavedReport = report;
  savedReportItems = [report, ...savedReportItems.filter((item) => item.id !== report.id)];
  document.getElementById("description").textContent = "";
  document.getElementById("vehicleForm").hidden = true;
  document.getElementById("reportSections").hidden = true;
  document.getElementById("reportPending").hidden = true;
  const link = document.getElementById("previewLink");
  link.href = savedReportUrl(report.vehicle.listingUrl);
  link.hidden = !savedReportUrl(report.vehicle.listingUrl);
  setSavedView(null);
  loadSavedReports();
}

async function toggleReportBookmark() {
  const target = bookmarkTarget();
  if (!target || bookmarkBusy) return;
  const request = bookmarkViewRequest;
  const saved = savedReportItems.find((report) => sameSavedListing(report, target));
  bookmarkBusy = true;
  updateBookmark();
  saveReportStatus.textContent = "";
  saveReportStatus.classList.remove("error", "confirmation-complete");
  try {
    if (saved) await savedReportMessage("delete", { id: saved.id });
    else await savedReportMessage("save", { report: target === saveableReport ? captureSavedReport() : target });
    await loadSavedReports();
  } catch (error) {
    if (request === bookmarkViewRequest) {
      saveReportStatus.textContent = error.message;
      saveReportStatus.classList.add("error");
    }
  } finally {
    bookmarkBusy = false;
    updateBookmark();
  }
}

async function loadSavedReports() {
  const request = ++savedListRequest;
  try {
    const result = await savedReportMessage("list");
    if (request !== savedListRequest) return;
    savedReportItems = result.reports.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
    viewedReport = refreshedSavedCopy(viewedReport);
    currentSavedReport = refreshedSavedCopy(currentSavedReport);
    renderSavedReports();
  } catch (error) {
    if (request === savedListRequest) savedStatus.textContent = error.message;
  }
}

function refreshedSavedCopy(report) {
  if (!report) return null;
  const stored = savedReportItems.find((item) => sameSavedListing(item, report));
  if (!stored) return report; // Keep an unsaved report readable in memory.
  if (stored.generationStartedAt !== report.generationStartedAt || stored.generatedAt !== report.generatedAt) return stored;
  report.savedAt = stored.savedAt;
  return report;
}

async function editSavedReport(action, fields) {
  try {
    await savedReportMessage(action, fields);
    await loadSavedReports();
  } catch (error) { savedStatus.textContent = error.message; }
}

function renderSavedReports() {
  savedList.replaceChildren();
  const ids = new Set(savedReportItems.map((report) => report.id));
  for (const id of comparedReportIds) if (!ids.has(id)) comparedReportIds.delete(id);
  savedStatus.textContent = savedReportItems.length ? selectingReports ? "Select two reports: " + comparedReportIds.size + " of 2 selected." : "" : "No saved reports yet. Generate a report, then click the bookmark to save it.";
  document.getElementById("startSavedComparison").hidden = savedView !== "list" || selectingReports;
  document.getElementById("startSavedComparison").disabled = savedReportItems.length < 2;
  document.getElementById("savedComparisonActions").hidden = !selectingReports;
  document.getElementById("compareSelectedReports").disabled = comparedReportIds.size !== 2;
  for (const report of savedReportItems) {
    const row = document.createElement("li");
    row.className = "issue-card";
    const heading = savedText(row, "div", "");
    heading.className = "saved-report-heading";
    if (selectingReports) {
      const label = savedText(heading, "label", "");
      label.className = "saved-report-choice";
      const select = document.createElement("input");
      select.type = "checkbox";
      select.checked = comparedReportIds.has(report.id);
      select.disabled = comparedReportIds.size === 2 && !select.checked;
      select.setAttribute("aria-label", "Compare " + savedCarName(report));
      label.append(select);
      select.addEventListener("change", () => toggleComparedReport(report.id));
    }
    const title = savedButton(heading, savedCarName(report), () => selectingReports ? toggleComparedReport(report.id) : openSavedReport(report));
    title.className = "saved-report-title";
    title.disabled = selectingReports && comparedReportIds.size === 2 && !comparedReportIds.has(report.id);
    savedText(row, "p", savedMoney(report.vehicle.askingPriceUsd) + " · " + savedSource(report));
    const timestamp = savedText(row, "time", "Saved " + savedDate(report.savedAt));
    timestamp.dateTime = report.savedAt;
    timestamp.className = "saved-timestamp";
    const thumbnail = savedReportUrl(report.vehicle.thumbnailUrl);
    if (thumbnail && new URL(thumbnail).protocol === "https:" && new URL(thumbnail).hostname === "images.craigslist.org") {
      const image = document.createElement("img");
      image.className = "saved-report-thumbnail";
      image.alt = "";
      image.width = 76;
      image.height = 76;
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      image.addEventListener("error", () => {
        image.remove();
        row.classList.remove("has-thumbnail");
      }, { once: true });
      row.classList.add("has-thumbnail");
      image.src = thumbnail;
      row.append(image);
    }
    const actions = savedText(row, "div", "");
    actions.className = "panel-actions saved-report-actions";
    const remove = savedButton(actions, "", () => editSavedReport("delete", { id: report.id }));
    remove.className = "remove-saved-report";
    remove.setAttribute("aria-label", "Delete " + savedCarName(report));
    remove.title = "Delete saved report";
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", width: "18", height: "18", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) icon.setAttribute(key, value);
    const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
    shape.setAttribute("d", "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7");
    icon.append(shape);
    remove.append(icon);
    savedList.append(row);
  }
  renderSavedComparison();
  renderSavedReportViewer();
  updateBookmark();
  refreshSavedRegeneration();
}

function toggleComparedReport(id) {
  if (comparedReportIds.has(id)) comparedReportIds.delete(id);
  else if (comparedReportIds.size < 2) comparedReportIds.add(id);
  renderSavedReports();
}

function savedReportFields(report) {
  const car = report.vehicle;
  const research = report.research;
  const summary = report.dealAnalysis?.summary;
  const names = (items) => items == null ? "Unavailable" : items.length ? items.map((item) => item.name).join(", ") : "None recorded";
  return [
    ["Vehicle", savedCarName(report)], ["Source", savedSource(report)],
    ["Asking price", savedMoney(car.askingPriceUsd)],
    ["Mileage", Number.isFinite(car.mileageMiles) ? car.mileageMiles.toLocaleString("en-US") + " mi" : "Unavailable"],
    ["Estimated range", savedRange(report)], ["Deal rating", summary?.label || "Unavailable"],
    ["Price confidence", summary ? summary.lowConfidence ? "Limited data; rough estimate" : "No limited-data warning" : "Unavailable"],
    ["Title status", car.sellerSpecs?.titleStatus || "Unavailable"],
    ["Drivetrain", car.drivetrain || "Unavailable"],
    ["Fuel economy", research?.combinedMpg ? research.combinedMpg + " " + (research.fuelEconomyUnit || "MPG") + " combined" : "Unavailable"],
    ["Seller concerns", names(report.sellerConcerns?.filter((issue) => issue.status === "current"))],
    ["Your observations", names(report.userIssues)], ["Red flags", names(report.redFlags?.flags)],
    ["Clarity report", report.summary], ["Saved", savedDate(report.savedAt)]
  ];
}

function renderSavedComparison() {
  const reports = savedReportItems.filter((report) => comparedReportIds.has(report.id));
  savedComparison.replaceChildren();
  savedComparison.hidden = savedView !== "compare" || reports.length !== 2;
  if (savedView !== "compare") return;
  if (reports.length !== 2) {
    setSavedView("list");
    return;
  }
  savedText(savedComparison, "p", "These are saved snapshots, not refreshed prices or availability.");
  const scroll = savedText(savedComparison, "div", "");
  scroll.className = "saved-comparison-scroll";
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", "Saved car comparison");
  const table = savedText(scroll, "table", "");
  table.setAttribute("aria-label", "Saved report comparison");
  const head = savedText(savedText(table, "thead", ""), "tr", "");
  savedText(head, "th", "Details").scope = "col";
  for (const report of reports) {
    const cell = savedText(head, "th", "");
    cell.scope = "col";
    savedLink(cell, savedCarName(report), report.vehicle.listingUrl);
  }
  const body = savedText(table, "tbody", "");
  const columns = reports.map(savedReportFields);
  for (const [index, [label]] of columns[0].entries()) {
    const row = savedText(body, "tr", "");
    savedText(row, "th", label).scope = "row";
    for (const column of columns) {
      const cell = savedText(row, "td", "");
      if (label === "Clarity report") {
        const details = savedText(cell, "details", "");
        savedText(details, "summary", "Read report");
        savedText(details, "p", column[index][1]);
      } else cell.textContent = column[index][1];
    }
  }
  if (scroll.scrollWidth > scroll.clientWidth) savedText(savedComparison, "small", "Scroll sideways to see both cars.");
}

function renderSavedReportViewer() {
  const report = viewedReport;
  savedViewer.hidden = savedView !== "report" || !report;
  if (!report) return;
  const metadata = "Saved " + savedDate(report.savedAt) + " · " + savedSource(report) + ". Listing details may have changed since this report was saved.";
  if (report === renderedSavedReport) {
    savedViewer.querySelector(".saved-report-metadata").textContent = metadata;
    return;
  }
  savedViewer.replaceChildren();
  renderedSavedReport = report;
  savedText(savedViewer, "h3", savedCarName(report));
  savedText(savedViewer, "p", metadata).className = "saved-report-metadata";
  const contact = report.vehicle.sellerContact;
  const email = typeof contact?.email === "string" && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(contact.email) ? contact.email : null;
  const phone = typeof contact?.phone === "string" ? contact.phone.replace(/\D/g, "") : "";
  if (email || /^(?:1)?\d{10}$/.test(phone)) {
    const line = savedText(savedViewer, "p", "Seller contact: ");
    line.className = "saved-report-contact";
    function contactLink(label, href) {
      const link = savedText(line, "a", label);
      link.href = href;
    }
    if (email) contactLink(email, "mailto:" + encodeURIComponent(email));
    if (/^(?:1)?\d{10}$/.test(phone)) {
      if (email) line.append(" · ");
      contactLink(contact.phone, "tel:" + phone);
    }
  }
  if (report.vehicle.quickReport && !report.vehicle.userVerified) savedText(savedViewer, "p", "1-Click report: vehicle details were selected automatically.");
  const actions = savedText(savedViewer, "div", "");
  actions.className = "panel-actions saved-report-actions saved-report-controls";
  const regenerate = savedButton(actions, "Regenerate report", () => regenerateSavedReport(report));
  regenerate.className = "saved-report-regenerate";
  regenerate.disabled = true;
  savedLink(actions, "Open listing", report.vehicle.listingUrl);
  const cards = savedText(savedViewer, "div", "");
  renderSavedReportCards(report, cards);
}

openSavedButton.addEventListener("click", () => {
  setSavedView("list");
  loadSavedReports();
  window.scrollTo(0, 0);
});
document.getElementById("savedReportsHome").addEventListener("click", () => {
  setSavedView(savedView === "report" || savedView === "compare" ? "list" : null);
  window.scrollTo(0, 0);
});
document.getElementById("startSavedComparison").addEventListener("click", () => {
  selectingReports = true;
  comparedReportIds.clear();
  renderSavedReports();
});
document.getElementById("compareSelectedReports").addEventListener("click", () => {
  if (comparedReportIds.size === 2) {
    setSavedView("compare");
    window.scrollTo(0, 0);
  }
});
document.getElementById("cancelSavedComparison").addEventListener("click", () => setSavedView("list"));
document.getElementById("regenerateSavedReport").addEventListener("click", () => {
  regenerateSavedReport(currentSavedReport);
});
document.getElementById("viewCurrentSavedReport").addEventListener("click", () => {
  if (currentSavedReport) openSavedReport(currentSavedReport);
});
bookmarkReport.addEventListener("click", toggleReportBookmark);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes["carclarity.savedReports"]) loadSavedReports();
});
loadSavedReports();
