// Chat at the bottom of the report: the buyer asks follow-up questions and the Worker answers from this report.
const chatCard = document.getElementById("chatCard");
const chatSuggestions = document.getElementById("chatSuggestions");
const chatMessages = document.getElementById("chatMessages");
const chatForm = document.getElementById("chatForm");
const chatInput = document.getElementById("chatInput");
const chatSend = document.getElementById("chatSend");
const chatStatus = document.getElementById("chatStatus");
const chatQuestionLimit = 10;
// The Worker accepts 12 messages ending with a question, so the last 11 are sent.
const chatHistoryLimit = 11;
const chatReportLimit = 30000;
const chatFailure = "Couldn’t get an answer right now. Try again.";
// Report parts the chat answers from, read as text from the panel the same way saved reports are.
const chatSections = [
  ["listingRedFlags", "Listing red flags"], ["listingIssues", "What the seller mentioned"],
  ["researchComplaintsSection", "Owner complaints for this model"], ["researchRecallsSection", "Model recalls"],
  ["vinRecallCheck", "VIN recall check"], ["sellerIssues", "Buyer’s own observations"],
  ["repairCosts", "Repair estimates"], ["dealAnalysis", "Deal analysis"], ["researchOverview", "Vehicle overview"]
];
// { vehicle, chat } for the report on screen; chat lives in confirmedByTab, so it's cleared with the listing.
let chatTarget = null;

function resetChat() {
  chatTarget = null;
  chatCard.hidden = true;
  chatMessages.replaceChildren();
  chatStatus.textContent = "";
}

// Called once the Clarity report is ready. A different vehicle starts a new chat.
function showChat(vehicle, saved) {
  const key = JSON.stringify([vehicle.listingUrl, vehicle.year, vehicle.make, vehicle.model, vehicle.trim, vehicle.mileageMiles]);
  if (saved.chat?.key !== key) saved.chat = { key, messages: [], pending: false, error: "" };
  chatTarget = { vehicle, chat: saved.chat };
  chatCard.hidden = false;
  renderChat();
}

function questionsAsked(chat) {
  return chat.messages.filter((message) => message.role === "user").length;
}

function renderChat() {
  const { chat } = chatTarget;
  chatMessages.replaceChildren(...chat.messages.map(({ role, text }) => chatBubble(role, text)));
  if (chat.pending) chatBubble("model", "Thinking…", chatMessages).classList.add("chat-thinking");
  chatMessages.hidden = !chatMessages.children.length;
  chatMessages.scrollTop = chatMessages.scrollHeight;
  chatSuggestions.hidden = chat.messages.length > 0;
  const left = chatQuestionLimit - questionsAsked(chat);
  chatInput.disabled = chatSend.disabled = chat.pending || left <= 0;
  for (const button of chatSuggestions.querySelectorAll("button")) button.disabled = chat.pending;
  chatStatus.textContent = chat.error || (left <= 0
    ? "You’ve reached the question limit for this listing."
    : left + (left === 1 ? " question" : " questions") + " left for this listing");
}

function chatBubble(role, text, parent = null) {
  const bubble = document.createElement("p");
  bubble.className = "chat-message chat-" + role;
  bubble.textContent = text;
  parent?.append(bubble);
  return bubble;
}

// The report as plain text. The seller's description comes before the sections so the length cap trims those first.
function chatReportText(vehicle) {
  const lines = [
    "Listing title: " + (vehicle.postTitle || "Not listed"),
    "Trim: " + (vehicle.trim || "Not listed"),
    "Asking price: " + (Number.isFinite(vehicle.askingPriceUsd) && vehicle.askingPriceUsd > 0 ? formatUsd(vehicle.askingPriceUsd) : "Not listed"),
    "Mileage: " + (vehicle.mileageMiles == null ? "Not listed" : vehicle.mileageMiles.toLocaleString("en-US") + " miles"),
    "Seller-listed details: " + JSON.stringify(vehicle.sellerSpecs || {}),
    "", "CarClarity summary:", clarityReportText.textContent || "Not available",
    "", "Seller’s description:", vehicle.sellerDescription || "None"
  ];
  for (const [id, title] of chatSections) {
    const element = document.getElementById(id);
    if (!element || element.hidden) continue;
    const { text } = savedSection(id, title);
    if (!text.startsWith("No details available")) lines.push("", title + ":", text);
  }
  return lines.join("\n").slice(0, chatReportLimit);
}

async function requestChatAnswer(vehicle, messages) {
  const response = await fetch(issuesWorkerUrl + "/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      year: vehicle.year,
      make: vehicle.make,
      model: vehicle.model,
      mileageMiles: vehicle.mileageMiles ?? null,
      report: chatReportText(vehicle),
      messages: messages.slice(-chatHistoryLimit)
    }),
    signal: AbortSignal.timeout(35000)
  });
  if (response.status === 429) throw new Error("Too many questions at once. Wait a minute and try again.");
  if (!response.ok) throw new Error(chatFailure);
  const { answer } = await response.json();
  if (typeof answer !== "string" || !answer.trim()) throw new Error(chatFailure);
  // The Worker accepts earlier answers up to 2000 characters.
  return answer.trim().slice(0, 2000);
}

async function sendChat(question) {
  const target = chatTarget;
  const text = question.trim();
  if (!target || !text || target.chat.pending || questionsAsked(target.chat) >= chatQuestionLimit) return;
  const { chat, vehicle } = target;
  chat.messages.push({ role: "user", text });
  chat.pending = true;
  chat.error = "";
  chatInput.value = "";
  renderChat();
  try {
    chat.messages.push({ role: "model", text: await requestChatAnswer(vehicle, chat.messages) });
  } catch (error) {
    // A failed question doesn't count. It goes back in the box so the buyer can try again.
    chat.messages.pop();
    chat.error = error.message.startsWith("Too many") ? error.message : chatFailure;
    if (chatTarget?.chat === chat && !chatInput.value) chatInput.value = text;
  }
  chat.pending = false;
  // The answer is kept with its own listing, but only drawn if that listing is still on screen.
  if (chatTarget?.chat === chat) renderChat();
}

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendChat(chatInput.value);
});
for (const button of chatSuggestions.querySelectorAll("button")) {
  button.addEventListener("click", () => sendChat(button.textContent));
}
