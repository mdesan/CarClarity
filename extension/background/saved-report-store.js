// One queue avoids two open panels overwriting each other's saved reports.
const savedReportsKey = "carclarity.savedReports";
let savedReportQueue = Promise.resolve();

function savedListingKey(vehicle) {
  const url = new URL(vehicle.listingUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("The listing link is invalid.");
  const craigslist = /(^|\.)craigslist\.org$/i.test(url.hostname);
  const postId = vehicle.postId || url.pathname.match(/\/(\d+)\.html$/)?.[1];
  if (craigslist && /^\d+$/.test(String(postId || ""))) return "craigslist:" + postId;
  // Search parameters and fragments do not make this a different listing.
  return url.hostname.toLowerCase().replace(/^www\./, "") + url.pathname.replace(/\/$/, "");
}

function savedReportIndex(reports, vehicle) {
  const id = savedListingKey(vehicle);
  const urlKey = savedListingKey({ listingUrl: vehicle.listingUrl });
  return reports.findIndex((item) => item.id === id || savedListingKey(item.vehicle) === id ||
    savedListingKey({ listingUrl: item.vehicle.listingUrl }) === urlKey);
}

async function changeSavedReports(message) {
  const stored = (await chrome.storage.local.get(savedReportsKey))[savedReportsKey];
  if (stored !== undefined && !Array.isArray(stored)) throw new Error("Saved reports could not be read. Existing data was left unchanged.");
  const reports = stored || [];
  if (reports.some((report) => !report || report.schemaVersion !== 1 || typeof report.id !== "string" ||
      !report.vehicle?.listingUrl || typeof report.summary !== "string" || !Array.isArray(report.sections))) {
    throw new Error("Saved reports could not be read. Existing data was left unchanged.");
  }
  if (message.action === "list") return { reports };
  if (message.action === "find") {
    return { report: reports[savedReportIndex(reports, message.vehicle)] || null };
  }

  if (message.action === "save" || message.action === "refresh") {
    const report = message.report;
    if (report?.schemaVersion !== 1 || typeof report.summary !== "string" || !report.summary.trim() ||
        !report.vehicle?.year || !report.vehicle.make || !report.vehicle.model || !Array.isArray(report.sections)) {
      throw new Error("Generate a report before saving it.");
    }
    const id = savedListingKey(report.vehicle);
    if (!supportedSavedVehicle(report.vehicle)) throw new Error("Only supported Craigslist car listings can be saved.");
    const index = savedReportIndex(reports, report.vehicle);
    if (message.action === "refresh") {
      // Regeneration updates an existing bookmark; it never creates one or
      // brings back a report that the user deleted while work was running.
      if (index < 0) return { reports, updated: false, reason: "Listing is not bookmarked" };
      const started = Date.parse(report.generationStartedAt || report.generatedAt);
      const previous = Date.parse(reports[index].generationStartedAt || reports[index].generatedAt);
      if (Number.isFinite(started) && Number.isFinite(previous) && started < previous) return { reports, updated: false, reason: "A newer generation is already saved" };
    } else if (index >= 0 && !message.replace) return { duplicate: true, reports };
    const saved = { ...report, id: index >= 0 ? reports[index].id : id, savedAt: new Date().toISOString() };
    if (new TextEncoder().encode(JSON.stringify(saved)).length > 250 * 1024) {
      throw new Error("This report is too large to save locally.");
    }
    if (index >= 0) reports[index] = saved;
    else {
      if (reports.length >= 50) throw new Error("You have 50 saved reports. Delete one before saving another.");
      reports.unshift(saved);
    }
  } else if (message.action === "delete") {
    const index = reports.findIndex((item) => item.id === message.id);
    if (index >= 0) reports.splice(index, 1);
  } else if (message.action === "move") {
    if (![1, -1].includes(message.direction)) throw new Error("Invalid report order.");
    const index = reports.findIndex((item) => item.id === message.id);
    const next = index + message.direction;
    if (index >= 0 && next >= 0 && next < reports.length) {
      [reports[index], reports[next]] = [reports[next], reports[index]];
    }
  } else throw new Error("Unknown saved-report action.");

  if (new TextEncoder().encode(JSON.stringify(reports)).length > 8 * 1024 * 1024) {
    throw new Error("Saved-report storage is full. Delete a report and try again.");
  }
  await chrome.storage.local.set({ [savedReportsKey]: reports });
  return { reports, updated: message.action === "refresh" };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== "saved-reports" || sender.id !== chrome.runtime.id) return;
  savedReportQueue = savedReportQueue.catch(() => {}).then(() => changeSavedReports(message));
  savedReportQueue.then((result) => respond({ ok: true, ...result }), (error) =>
    respond({ ok: false, error: error.message || "Saved reports could not be updated. Please try again." }));
  savedReportQueue.catch(() => {});
  return true;
});
