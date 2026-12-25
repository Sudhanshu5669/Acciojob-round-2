const token = location.pathname.split("/").pop();
const list = document.querySelector("#messages");
const form = document.querySelector("#send");
const input = form.elements.text;
let waiting = false;

const time = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show({ messages, brand, withPerson }) {
  document.querySelector("#about").textContent = withPerson ? "You are chatting with our team" : `About your ${brand} order`;
  list.replaceChildren(...messages.map(({ sender, text, at }) => {
    const item = element("li", sender);
    if (sender === "desk") item.append(element("span", "who", "Dellivery team"));
    item.append(text, element("time", "", time.format(new Date(at))));
    return item;
  }));
  if (waiting) {
    const typing = element("li", "typing");
    typing.setAttribute("aria-label", "Dellivery is typing");
    typing.append(element("i"), element("i"), element("i"));
    list.append(typing);
  }
  list.scrollTop = list.scrollHeight;
}

function notice(text) {
  list.append(element("li", "notice", text));
  list.scrollTop = list.scrollHeight;
}

async function refresh() {
  const response = await fetch(`/api/chat/${token}`);
  const body = await response.json();
  if (response.ok) return show(body);
  list.replaceChildren();
  notice(body.error);
  form.hidden = true;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || waiting) return;
  waiting = true;
  form.querySelector("button").disabled = true;
  input.value = "";
  let problem = null;
  try {
    const response = await fetch(`/api/chat/${token}/messages`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }),
    });
    if (!response.ok) problem = (await response.json()).error;
  } catch {
    problem = "No connection. Your message was not sent.";
  }
  waiting = false;
  form.querySelector("button").disabled = false;
  await refresh().catch(() => {});
  if (problem) {
    input.value = text;
    notice(problem);
  }
  input.focus();
});

// Enter sends, as on a phone. Shift+Enter starts a new line. Skipped while an Indian-language keyboard is composing.
input.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  form.requestSubmit();
});

await refresh();
const live = new EventSource(`/api/chat/${token}/live`);
live.onmessage = () => refresh().catch(() => {});
// Catch up on anything missed while the connection was down.
live.onopen = () => refresh().catch(() => {});
