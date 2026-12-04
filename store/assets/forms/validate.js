// Marks each field the way a real app's validation would, so screenshots show pass and fail honestly.
// `data-mark="ok"` also marks passing fields green; without it only failures are shown.
const form = document.querySelector("form");
const markOk = form.dataset.mark === "ok";
form.addEventListener("submit", (event) => event.preventDefault());
const check = (input) => {
  const field = input.closest(".field");
  if (!field) return;
  const empty = input.value === "";
  field.classList.toggle("bad", !empty && !input.checkValidity());
  field.classList.toggle("ok", markOk && !empty && input.checkValidity());
  field.dataset.error = input.dataset.error || "Not valid";
};
for (const input of form.querySelectorAll("input, select")) {
  input.addEventListener("input", () => check(input));
  input.addEventListener("change", () => check(input));
  input.addEventListener("blur", () => check(input));
}
window.__reset = () => { form.reset(); for (const f of form.querySelectorAll(".field")) f.classList.remove("ok", "bad"); };
