/**
 * The optional rating request for people who fill straight from the icon and never see the popup.
 * A small note in the corner that leaves the form alone, removes itself, and is shown at most twice.
 */
import type { ReviewChoice } from "../shared/reviewPrompt";

export const REVIEW_HOST_ID = "smart-autofill-review";
const VISIBLE_MS = 15_000;

const HOST_STYLE = "all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647";
/** Set through the style property, which a page's content security policy cannot block. */
const NOTE_STYLE = "max-width:300px;padding:12px 14px;border-radius:10px;background:#202124;color:#e8eaed;font:13px/1.45 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.3)";
const ROW_STYLE = "display:flex;gap:14px;align-items:center;margin-top:8px";
const BUTTON_STYLE = "all:unset;cursor:pointer;color:#a8c7fa;font-weight:600;text-decoration:underline;text-underline-offset:2px";
const QUIET_STYLE = "all:unset;cursor:pointer;color:#9aa0a6;margin-left:auto;text-decoration:underline;text-underline-offset:2px";

let hideTimer: ReturnType<typeof setTimeout> | undefined;

export function showReviewNote(choose: (choice: ReviewChoice) => void): void {
  clearTimeout(hideTimer);
  document.getElementById(REVIEW_HOST_ID)?.remove();

  const host = document.createElement("div");
  host.id = REVIEW_HOST_ID;
  host.style.cssText = HOST_STYLE;
  // Closed, so the page's own scripts cannot press these buttons.
  const root = host.attachShadow({ mode: "closed" });
  const note = document.createElement("div");
  note.style.cssText = NOTE_STYLE;
  note.setAttribute("role", "dialog");
  note.setAttribute("aria-label", "Rate Smart Autofill");
  const text = document.createElement("div");
  text.textContent = "Finding Smart Autofill useful? A short rating helps other testers find it.";
  const row = document.createElement("div");
  row.style.cssText = ROW_STYLE;
  const button = (label: string, choice: ReviewChoice, quiet = false): HTMLButtonElement => {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.style.cssText = quiet ? QUIET_STYLE : BUTTON_STYLE;
    element.addEventListener("click", () => { close(); choose(choice); });
    return element;
  };
  row.append(button("Rate it", "rate"), button("Later", "later"), button("Don't ask again", "never", true));
  note.append(text, row);
  root.append(note);
  document.documentElement.append(host);

  function close(): void {
    clearTimeout(hideTimer);
    host.remove();
  }
  hideTimer = setTimeout(close, VISIBLE_MS);
}
