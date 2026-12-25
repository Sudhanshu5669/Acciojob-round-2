const form = document.querySelector("#try");
const button = form.querySelector("button");
const error = form.querySelector(".error");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  button.textContent = "Creating the delivery…";
  error.hidden = true;
  try {
    const response = await fetch("/api/try", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(response.status === 400 ? "Use letters only in the name." : body.error);
    location.href = body.link;
  } catch (problem) {
    error.textContent = problem.message;
    error.hidden = false;
    button.disabled = false;
    button.textContent = "Start the chat";
  }
});
