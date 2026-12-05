const debugMode = document.getElementById("debugMode");
const debugSections = document.getElementById("debugSections");
const debugModeKey = "carclarity.debugMode";
const unavailableElements = document.getElementById("unavailableElements");
const noUnavailableElements = document.getElementById("noUnavailableElements");
const unavailableBySection = new Map();

function setLookupStatus(source, status = "Waiting for vehicle confirmation") {
  document.getElementById("lookup-" + source).textContent = status;
}

function showUnavailableElements(section, messages = []) {
  if (messages.length) unavailableBySection.set(section, messages);
  else unavailableBySection.delete(section);

  unavailableElements.replaceChildren();
  for (const [name, entries] of unavailableBySection) {
    const group = document.createElement("li");
    group.textContent = name;
    const list = document.createElement("ul");
    for (const message of entries) {
      const item = document.createElement("li");
      item.textContent = message;
      list.append(item);
    }
    group.append(list);
    unavailableElements.append(group);
  }
  noUnavailableElements.hidden = unavailableBySection.size > 0;
}

function updateDebugVisibility() {
  debugSections.hidden = !debugMode.checked || document.getElementById("formatted").hidden;
}

debugMode.checked = localStorage.getItem(debugModeKey) === "true";
updateDebugVisibility();

debugMode.addEventListener("change", () => {
  updateDebugVisibility();
  localStorage.setItem(debugModeKey, String(debugMode.checked));
});

function setCardCollapsed(card, collapsed) {
  card.classList.toggle("review-card-minimized", collapsed);
  const button = card.querySelector(".review-card-toggle");
  const title = card.querySelector("h2").firstChild.textContent.trim();
  button.textContent = collapsed ? "+" : "−";
  button.setAttribute("aria-expanded", String(!collapsed));
  button.setAttribute("aria-label", (collapsed ? "Expand " : "Minimize ") + title);
}

function setVehicleDetailsQuickMode(enabled) {
  const card = document.getElementById("vehicleForm");
  card.querySelector(".review-card-toggle").hidden = !enabled;
  setCardCollapsed(card, enabled);
}

for (const card of document.querySelectorAll("#vehicleForm, #reportSections > .review-card")) {
  const title = card.querySelector(":scope > h2");
  if (!title) continue;

  const header = document.createElement("div");
  header.className = "review-card-header";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "review-card-toggle";
  title.before(header);
  header.append(title, button);
  const isVehicleDetails = card.id === "vehicleForm";
  button.hidden = isVehicleDetails;
  setCardCollapsed(card, !isVehicleDetails);
  button.addEventListener("click", () => {
    setCardCollapsed(card, !card.classList.contains("review-card-minimized"));
  });
}
