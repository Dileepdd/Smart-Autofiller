const HOST_ID = "smart-autofill-toast";
const VISIBLE_MS = 2500;

/** Set through the style property, which a page's content security policy cannot block. */
const HOST_STYLE = "all:initial;position:fixed;top:16px;right:16px;z-index:2147483647;pointer-events:none";
const NOTE_STYLE = "display:flex;align-items:center;gap:8px;padding:10px 14px;border-radius:8px;background:#202124;color:#fff;font:500 13px/1.4 system-ui,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.25)";

const CHECK_STYLE = "flex:none;display:block;width:18px;height:18px";

export type ToastTone = "plain" | "success";

/** A green circle with a white tick, drawn in SVG so it needs no font or image file. */
function successIcon(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 18 18");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = CHECK_STYLE;
  const circle = document.createElementNS(ns, "circle");
  circle.setAttribute("cx", "9"); circle.setAttribute("cy", "9"); circle.setAttribute("r", "9");
  circle.setAttribute("fill", "#1e8e3e");
  const tick = document.createElementNS(ns, "path");
  tick.setAttribute("d", "M5 9.3l2.6 2.6L13 6.5");
  tick.setAttribute("fill", "none"); tick.setAttribute("stroke", "#fff");
  tick.setAttribute("stroke-width", "2"); tick.setAttribute("stroke-linecap", "round"); tick.setAttribute("stroke-linejoin", "round");
  svg.append(circle, tick);
  return svg;
}

let hideTimer: ReturnType<typeof setTimeout> | undefined;

export function filledMessage(filled: number): string {
  if (filled === 0) return "No fields filled";
  return `${filled} ${filled === 1 ? "field" : "fields"} filled`;
}

/** A brief note over the page. Its shadow root keeps the page's styles out, and it never takes a click. */
export function showToast(message: string, tone: ToastTone = "plain"): void {
  clearTimeout(hideTimer);
  document.getElementById(HOST_ID)?.remove();

  const host = document.createElement("div");
  host.id = HOST_ID;
  host.style.cssText = HOST_STYLE;
  const note = document.createElement("div");
  note.setAttribute("role", "status");
  note.style.cssText = NOTE_STYLE;
  if (tone === "success") note.append(successIcon());
  note.append(message);
  host.attachShadow({ mode: "open" }).append(note);
  document.documentElement.append(host);

  hideTimer = setTimeout(() => host.remove(), VISIBLE_MS);
}
