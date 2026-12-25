const $ = (selector) => document.querySelector(selector);
const app = $("#app");
const filters = $("#filters");
let view = "all";
let page = 0;
let openId = null;
let me = null;
let live = null;
let lastStamp = null;

const REASONS = {
  CUSTOMER_NOT_REACHABLE: "Not reachable", ADDRESS_ISSUE: "Address issue", COD_NOT_READY: "Cash not ready",
  CUSTOMER_REFUSED: "Refused", FUTURE_DELIVERY_REQUESTED: "Later delivery",
};
const LANGUAGES = { en: "English", hinglish: "Hinglish", hi: "Hindi", ta: "Tamil" };
const VIEWS = {
  all: "All chats", needs_person: "Needs a person", with_desk: "With the desk", active: "Agent working",
  no_reply: "No reply", resolved: "Resolved", closed: "Closed",
};
const HANDOVERS = {
  ASKED_FOR_PERSON: "The customer asked for a person.",
  NOT_UNDERSTOOD: "The agent could not understand the customer.",
  NO_REPLY: "No reply after one reminder. Try calling.",
  TMS_PROBLEM: "The transport system did not accept the change. Check the shipment before promising anything.",
  AI_DOWN: "The agent could not read the message because the AI service was down.",
  CHANGED_MIND_AFTER_RETURN: "The customer wants the parcel after its return was confirmed.",
  NOT_ALLOWED_BY_BRAND: "The customer asked for something this brand does not allow the agent to do.",
};
const CHANGES = { reattempt: "new slot", address: "new address", prepaid: "online payment", rto: "return", opt_out: "opt-out" };
const EVENTS = {
  DELIVERY_FAILED: (d) => `Delivery attempt ${d.attempt} failed: ${(REASONS[d.reason] ?? d.reason).toLowerCase()}`,
  FIRST_MESSAGE_SENT: (d) => `First message sent in ${LANGUAGES[d.language]}`,
  NOT_CONTACTED: () => "Not contacted, because this customer opted out earlier",
  CUSTOMER_REPLIED: () => "Customer replied",
  PINCODE_CHECKED: (d) => (d.ok ? "Pincode checked: we deliver there" : "Pincode refused"),
  ASKED_TO_CONFIRM: (d) => `Asked the customer to confirm: ${list(d.changes)}`,
  CUSTOMER_CONFIRMED: (d) => `Customer said yes: ${list(d.changes)}`,
  WRITE_REQUESTED: (d) => `Sending to the TMS: ${CHANGES[d.kind]}`,
  WRITE_CONFIRMED: (d) => `TMS updated${d.verified ? " and checked" : ""}: ${CHANGES[d.kind]}`,
  WRITE_DELAYED: () => "TMS not responding. We will send it again",
  WRITE_REJECTED: (d) => `TMS refused the ${CHANGES[d.kind]} (${d.errorCode})`,
  WRITE_MISMATCH: (d) => `TMS shows something different from the ${CHANGES[d.kind]} we sent`,
  REMINDER_SENT: () => "Reminder sent",
  SENT_TO_DESK: (d) => `Sent to the desk. ${HANDOVERS[d.reason] ?? ""}`,
  TAKEN_OVER: (d) => `${name(d.by)} took over the chat`,
  HANDED_BACK: (d) => `${name(d.by)} handed the chat back to the agent`,
  DESK_REPLIED: (d) => `${name(d.by)} replied`,
  DESK_CHANGED_SHIPMENT: (d) => `${name(d.by)} set the ${CHANGES[d.change]}`,
  CLOSED_POLITELY: () => "Closed politely",
  OPTED_OUT: () => "Customer opted out. No more messages",
};
const GOOD = ["WRITE_CONFIRMED"];
const BAD = ["WRITE_REJECTED", "WRITE_MISMATCH", "WRITE_DELAYED", "SENT_TO_DESK", "OPTED_OUT"];
const list = (changes = []) => changes.map((change) => CHANGES[change]).join(", ");
const name = (user = "") => user.charAt(0).toUpperCase() + user.slice(1);

const clock = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const day = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

async function api(path, body) {
  const response = await fetch(`/api/console/${path}`, body === undefined ? {} : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (response.status === 401 && path !== "login") showLogin();
  if (!response.ok) throw new Error(result.error);
  return result;
}

// --- Signing in ----------------------------------------------------------------------------------

function showLogin() {
  live?.close();
  app.hidden = true;
  $("#login").hidden = false;
}

$("#login").addEventListener("submit", async (event) => {
  event.preventDefault();
  const error = $("#login .error");
  try {
    await api("login", Object.fromEntries(new FormData(event.target)));
    event.target.reset();
    error.hidden = true;
    await begin();
  } catch (problem) {
    error.textContent = problem.message;
    error.hidden = false;
  }
});

$("#logout").addEventListener("click", async () => {
  await api("logout", {});
  showLogin();
});

async function begin() {
  me = (await api("me")).name;
  $("#me").textContent = me;
  $("#login").hidden = true;
  app.hidden = false;
  const brands = await api("brands");
  filters.elements.brand.replaceChildren(new Option("All brands", ""), ...brands.map((brand) => new Option(brand, brand)));
  await refresh();
  live?.close();
  live = new EventSource("/api/console/live");
  live.onmessage = (event) => refreshSoon(event.data);
  live.onopen = () => refreshSoon(openId);
}

// --- Refreshing ----------------------------------------------------------------------------------

let timer = null;
let openChanged = false;
/** Loading the feed changes hundreds of chats at once, so changes are gathered into one refresh. */
function refreshSoon(id) {
  openChanged ||= id === openId;
  timer ??= setTimeout(async () => {
    timer = null;
    const reload = openChanged;
    openChanged = false;
    await Promise.all([refresh(), reload && openId ? showChat(openId) : null]).catch(() => {});
  }, 700);
}

async function refresh() {
  const query = new URLSearchParams([...new FormData(filters)].filter(([, value]) => value));
  const [metrics] = [await api(`metrics?${query}`)];
  query.set("view", view);
  query.set("page", page);
  const result = await api(`chats?${query}`);
  showMetrics(metrics);
  showViews(result.counts);
  showList(result);
}

function showMetrics(m) {
  const share = (part, whole) => (whole ? `${((100 * part) / whole).toFixed(part && part / whole < 0.1 ? 1 : 0)}%` : "–");
  const rows = [
    ["Contacted", m.contacted, `of ${m.failed} failed`],
    ["Replied", share(m.replied, m.contacted), `${m.replied}`],
    ["Resolved", m.resolved, `${m.returned} returned`],
    ["Rescued", share(m.rescued, m.contacted), `${m.rescued} of ${m.contacted}`],
    ["Rescued of those who replied", share(m.rescued_after_reply, m.replied), ""],
    ["Median time to resolve", duration(m.seconds_from_failure), m.resolved ? `${duration(m.seconds_from_first_message)} from first message` : ""],
    ["AI cost per rescue", m.rescued ? `₹${(m.aiCostRupees / m.rescued).toFixed(2)}` : "–", ""],
  ];
  $("#metrics").replaceChildren(...rows.map(([label, value, extra]) =>
    element("div", "", element("dt", "", label), element("dd", "", String(value), " ", element("small", "", extra)))));
}

function duration(seconds) {
  if (seconds === null || seconds === undefined) return "–";
  if (seconds < 90) return `${Math.round(seconds)} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  if (seconds < 172800) return `${(seconds / 3600).toFixed(1)} h`;
  return `${(seconds / 86400).toFixed(1)} days`;
}

function showViews(counts) {
  $("#views").replaceChildren(...Object.entries(VIEWS).map(([key, label]) => {
    const button = element("button", key === "needs_person" && counts[key] > 0 ? "urgent" : "", label, element("span", "count", String(counts[key])));
    button.setAttribute("aria-current", key === view);
    button.addEventListener("click", () => {
      view = key;
      page = 0;
      refresh().catch(() => {});
    });
    return button;
  }));
}

function statusOf({ status, outcome, takenOverBy, taken_over_by }) {
  if (status === "human") return ["human", name(takenOverBy ?? taken_over_by)];
  if (status === "desk") return ["desk", "Needs a person"];
  if (status === "opted_out") return ["opted_out", "Opted out"];
  if (outcome === "reattempt") return ["reattempt", "Rescued"];
  if (outcome === "return") return ["return", "Returned"];
  return status === "closed" ? ["", "Closed"] : ["", "Agent"];
}

function showList({ chats, more }) {
  const rows = chats.map((chat) => {
    const [style, label] = chat.handover === "NO_REPLY" ? ["", "No reply"] : statusOf(chat);
    const button = element("button", "",
      element("strong", "", chat.customer), element("time", "", clock.format(new Date(chat.last_at))),
      element("span", "what", `${chat.brand}, ${(REASONS[chat.reason_code] ?? chat.reason_code).toLowerCase()}`), element("span", `tag ${style}`, label),
      element("span", "last", chat.last_message ?? "Not contacted"));
    button.setAttribute("aria-current", chat.id === openId);
    button.addEventListener("click", () => openChat(chat.id));
    return element("li", "", button);
  });
  $("#chats").replaceChildren(...(rows.length ? rows : [element("li", "empty", "No chats match. Change the filters, or start one from the trial page.")]));
  const [newer, older] = $("#pages").children;
  newer.disabled = page === 0;
  older.disabled = !more;
}

$("#pages").addEventListener("click", ({ target }) => {
  page += Number(target.dataset.step ?? 0);
  refresh().catch(() => {});
});
let typing = null;
filters.addEventListener("input", () => {
  clearTimeout(typing);
  typing = setTimeout(() => {
    page = 0;
    refresh().catch(() => {});
  }, 250);
});
filters.addEventListener("submit", (event) => event.preventDefault());

// --- One chat ------------------------------------------------------------------------------------

function openChat(id) {
  openId = id;
  lastStamp = null;
  $("#reply").reset();
  $("#problem").hidden = true;
  app.classList.add("reading");
  document.querySelectorAll("#chats button").forEach((button) => button.removeAttribute("aria-current"));
  return Promise.all([showChat(id), refresh()]).catch(() => {});
}

$("#back").addEventListener("click", () => app.classList.remove("reading"));

async function showChat(id) {
  const chat = await api(`chats/${id}`);
  if (id !== openId) return; // Another chat was opened while this one loaded.
  $("#nothing").hidden = true;
  $("#open").hidden = false;
  $("#shipment").hidden = false;
  $("#who").textContent = `${chat.customer}, ${LANGUAGES[chat.language]}`;

  const mine = chat.status === "human" && chat.takenOverBy === me;
  const take = $("#take");
  take.hidden = chat.status === "opted_out" || (chat.status === "human" && !mine);
  take.textContent = mine ? "Hand back to the agent" : "Take over";
  take.className = mine ? "button quiet" : "button";
  take.onclick = () => act(mine ? "hand-back" : "take-over");
  $("#reply").hidden = !mine;
  $("#book").hidden = !mine || chat.returned;

  const why = $("#why");
  why.textContent = chat.status === "desk" ? HANDOVERS[chat.handover] ?? ""
    : chat.status === "opted_out" ? "This customer opted out. Nobody may message them."
    : chat.status === "human" && !mine ? `${name(chat.takenOverBy)} is handling this chat.` : "";
  why.hidden = !why.textContent;

  const messages = $("#messages");
  const senders = { customer: chat.customer, agent: "Agent", desk: "Desk" };
  messages.replaceChildren(...chat.messages.map(({ sender, text, at }) =>
    element("li", sender, element("span", "by", `${senders[sender]}, ${clock.format(new Date(at))}`), text)));
  messages.scrollTop = messages.scrollHeight;

  $("#awb").textContent = chat.awb;
  const [style, label] = statusOf({ ...chat, status: chat.outcome ? "resolved" : chat.status });
  const stamp = $("#stamp");
  stamp.hidden = !chat.outcome && chat.status !== "opted_out";
  stamp.textContent = label;
  stamp.className = `stamp ${style} ${lastStamp === false && !stamp.hidden ? "new" : ""}`;
  lastStamp = !stamp.hidden;

  const { address } = chat;
  const facts = {
    Brand: chat.brand,
    Item: chat.item,
    Payment: chat.prepaid ? "Online" : `Cash, ₹${chat.amount}`,
    Phone: chat.phone,
    Address: [address.line1, address.landmark && `near ${address.landmark}`, `${address.city} ${address.pincode}`].filter(Boolean).join(", "),
    Failed: `${REASONS[chat.reason] ?? chat.reason}, ${clock.format(new Date(chat.attemptedAt))}`,
    "Next attempt": chat.booked ? `${day.format(new Date(chat.booked.date))}, ${chat.booked.slot}${chat.waitingForTms ? " (waiting for the TMS)" : ""}` : "None booked",
  };
  $("#facts").replaceChildren(...Object.entries(facts).flatMap(([label, value]) => [element("dt", "", label), element("dd", "", value ?? "–")]));

  $("#timeline").replaceChildren(...chat.timeline.map(({ type, detail, at }) =>
    element("li", GOOD.includes(type) ? "good" : BAD.includes(type) ? "bad" : "", EVENTS[type]?.(detail) ?? type, element("time", "", clock.format(new Date(at))))));
}

async function act(path, body = {}) {
  const problem = $("#problem");
  problem.hidden = true;
  try {
    const result = await api(`chats/${openId}/${path}`, body);
    if (result.status && !["confirmed", "pending"].includes(result.status)) {
      throw new Error(`The transport system refused this${result.errorCode ? ` (${result.errorCode})` : ""}.`);
    }
    await Promise.all([showChat(openId), refresh()]);
    return true;
  } catch (error) {
    problem.textContent = error.message;
    problem.hidden = false;
    return false;
  }
}

$("#reply").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (await act("messages", { text: event.target.elements.text.value })) event.target.reset();
});

$("#book").addEventListener("submit", (event) => {
  event.preventDefault();
  act("book", Object.fromEntries(new FormData(event.target)));
});

// Two clicks, because a confirmed return can't be undone.
const returnButton = $("#return");
returnButton.addEventListener("click", () => {
  if (returnButton.dataset.sure) {
    delete returnButton.dataset.sure;
    returnButton.textContent = "Return to brand";
    act("return");
    return;
  }
  returnButton.dataset.sure = "yes";
  returnButton.textContent = "Yes, return it";
  setTimeout(() => {
    delete returnButton.dataset.sure;
    returnButton.textContent = "Return to brand";
  }, 4000);
});

// Today to 3 days ahead in India, without Sundays.
const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
$("#book").elements.date.replaceChildren(...[0, 1, 2, 3].map((ahead) => new Date(Date.parse(today) + ahead * 86_400_000))
  .filter((date) => date.getUTCDay() !== 0)
  .map((date) => new Option(day.format(date), date.toISOString().slice(0, 10))));
// Most bookings are for the next working day.
$("#book").elements.date.selectedIndex = 1;

if ((await fetch("/api/console/me")).ok) await begin();
else showLogin();
