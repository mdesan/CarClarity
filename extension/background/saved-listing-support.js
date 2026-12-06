// Shared by the saved-report store and panel; this does not fetch a listing.
function supportedSavedListingUrl(address) {
  try {
    const url = new URL(address);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password &&
      /(^|\.)craigslist\.org$/i.test(url.hostname) &&
      (/\/(?:cto|ctd)\/d\/[^/]+\/\d+\.html$/.test(url.pathname) || /^\/view\/d\/[^/]+\/[\w-]+\/?$/.test(url.pathname));
  } catch { return false; }
}

function supportedSavedVehicle(vehicle) {
  return Boolean(vehicle && supportedSavedListingUrl(vehicle.listingUrl) && Number.isInteger(vehicle.year) &&
    vehicle.year >= 1984 && vehicle.year <= new Date().getFullYear() + 1 &&
    typeof vehicle.make === "string" && vehicle.make.trim() && typeof vehicle.model === "string" && vehicle.model.trim());
}
