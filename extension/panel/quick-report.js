const quickReportActions = document.getElementById("quickReportActions");
const quickReportButton = document.getElementById("quickReportButton");
const quickReportStatus = document.getElementById("quickReportStatus");
let quickReportRequest = null;

quickReportButton.addEventListener("click", () => startQuickReport());

function selectPreviewMode(saved, selection) {
  if (!selection || saved.previewModeToken === selection.token) return;
  saved.previewModeToken = selection.token;
  if (!selection.quickReport) {
    saved.quickReport = false;
    delete saved.view;
    if (saved.vehicle?.autoDetected) delete saved.vehicle;
  }
}

async function startQuickReport() {
  const listing = activeListing;
  if (!listing || quickReportRequest === listing) return;
  quickReportRequest = listing;
  quickReportButton.disabled = true;
  quickReportStatus.textContent = "Checking vehicle details…";
  try {
    const saved = getConfirmations(listing);
    if (!saved.vehicle && (!Number.isInteger(listing.year) || listing.year < 1984 ||
        listing.year > new Date().getFullYear() + 1 || !listing.make || !listing.model)) {
      showVehicleMode(true);
      quickReportStatus.textContent = "Check and confirm the vehicle details, then try the quick report again.";
      return;
    }
    const vehicle = saved.vehicle || await findVehicle(listing.year, listing.make, listing.model);
    if (activeListing !== listing) return;
    if (vehicle.error) {
      showVehicleMode(true);
      quickReportStatus.textContent = "Check and confirm the vehicle details, then try the quick report again.";
      return;
    }
    if (!saved.vehicle) {
      saved.vehicle = { ...vehicle, trim: listing.trim ?? null,
        mileageMiles: listing.mileageMiles ?? null, autoDetected: true };
    }
    saved.quickReport = true;
    saved.view = "brief";
    // The quick summary skips the Observations step, so it counts as confirmed with whatever was added.
    if (saved.post) saved.post = { ...saved.post, issuesVerified: true };
    confirmedByTab.set(listing.tabId, saved);
    showVehicleMode(false, true);
    setStatus(verificationStatus, saved.vehicle.autoDetected
      ? "Vehicle found in the NHTSA database. Details selected automatically."
      : vehicleConfirmedMessage(saved.vehicle));
    quickReportStatus.textContent = "";
    const card = document.getElementById("clarityReportCard");
    setCardCollapsed(card, false);
    showListingJson(listing, true);
    card.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      block: "start"
    });
  } catch {
    if (activeListing === listing) quickReportStatus.textContent =
      "Vehicle lookup couldn’t finish. Try again or use the guided confirmation.";
  } finally {
    if (quickReportRequest === listing) {
      quickReportRequest = null;
      quickReportButton.disabled = false;
    }
  }
}
