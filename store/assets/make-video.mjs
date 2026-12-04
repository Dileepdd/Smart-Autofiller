// Records the store demo the way a person uses the extension: a real browser window with its
// toolbar, the extension pinned there, the real mouse clicking its icon and the real keyboard shortcut.
// Windows only. The mouse and keyboard are driven for about a minute: don't touch them meanwhile.
//
//   npm run build && npm run e2e:setup   (once)
//   node store/assets/make-video.mjs --calibrate   saves one frame, to check where the icon is
//   node store/assets/make-video.mjs               -> store/video/demo.webm
//   node store/assets/make-video.mjs --screenshots -> store/screenshots/*.png, 1280x800 at 100% scale
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../e2e/node_modules/playwright/index.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const DIST = join(root, "dist");
const OUT = join(root, "store/video/demo.webm");
const PORT = 4183;
const FPS = 25;
const calibrate = process.argv.includes("--calibrate");
const screenshots = process.argv.includes("--screenshots");
/** The size of the recorded window, in screen pixels. Store screenshots must be exactly 1280x800. */
const [WIDTH, HEIGHT] = screenshots ? [1280, 800] : [1440, 900];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- tools ----------

const work = await mkdtemp(join(tmpdir(), "smart-autofill-video-"));
const recorderExe = join(work, "recorder.exe");
execFileSync("C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe",
  ["-nologo", "-optimize", "-r:System.Drawing.dll", `-out:${recorderExe}`, join(here, "recorder.cs")], { stdio: "inherit" });
const ffmpegDir = join(process.env.LOCALAPPDATA, "ms-playwright");
const ffmpeg = (await readdir(ffmpegDir)).filter((d) => d.startsWith("ffmpeg")).map((d) => join(ffmpegDir, d, "ffmpeg-win64.exe")).find(existsSync);
if (!ffmpeg) throw new Error("Playwright's ffmpeg is missing: run npm run e2e:setup.");

const recorder = spawn(recorderExe, [], { stdio: ["pipe", "pipe", "inherit"] });
let buffered = "";
const waiting = [];
recorder.stdout.on("data", (chunk) => {
  buffered += chunk;
  let i;
  while ((i = buffered.indexOf("\n")) >= 0) {
    const line = buffered.slice(0, i).trim();
    buffered = buffered.slice(i + 1);
    if (line.startsWith("rect ")) waiting.rect = line;
    else waiting.shift()?.(line);
  }
});
const send = (command) => new Promise((done, fail) => {
  waiting.push((reply) => (reply === "ok" ? done(waiting.rect) : fail(new Error(`${command}: ${reply}`))));
  recorder.stdin.write(command + "\n");
});

// ---------- the forms, served under example addresses ----------

const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
const server = createServer(async (req, res) => {
  try {
    let path = new URL(req.url, "http://x").pathname.replace(/\/$/, "") || "/signup";
    if (!extname(path)) path += ".html";
    path = join(here, "forms", path.split("/").pop());
    res.setHeader("content-type", TYPES[extname(path)] ?? "application/octet-stream");
    res.end(await readFile(path));
  } catch { res.statusCode = 404; res.end(); }
}).listen(PORT);

// ---------- browser ----------

const profile = join(work, "profile");
const ARGS = [
  `--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`,
  `--host-resolver-rules=MAP app.example.test 127.0.0.1:${PORT}, MAP crm.example.test 127.0.0.1:${PORT}`,
  "--window-position=60,40", "--no-first-run", "--no-default-browser-check", "--disable-features=Translate,AutofillServerCommunication",
  // Screenshots at 100%, how most desktop browsers look in a store listing.
  ...(screenshots ? ["--force-device-scale-factor=1"] : [])
];
const launch = () => chromium.launchPersistentContext(profile, {
  channel: "chromium", headless: false, viewport: null,
  // Without --enable-automation there is no "controlled by automated software" bar.
  ignoreDefaultArgs: ["--disable-extensions", "--enable-automation"],
  args: ARGS
});

async function extensionId(context) {
  const isOurs = (w) => w.url().startsWith("chrome-extension://") && w.url().endsWith("/background.js");
  const worker = context.serviceWorkers().find(isOurs) ?? await context.waitForEvent("serviceworker", isOurs);
  return { id: new URL(worker.url()).host, worker };
}

// First run: learn the extension's id, then pin it to the toolbar the way a person would.
let context = await launch();
const { id } = await extensionId(context);
await context.close();
const prefsFile = join(profile, "Default", "Preferences");
const prefs = JSON.parse(await readFile(prefsFile, "utf8"));
prefs.extensions = { ...prefs.extensions, pinned_extensions: [id], toolbar: [id] };
prefs.browser = { ...prefs.browser, has_seen_welcome_page: true };
await writeFile(prefsFile, JSON.stringify(prefs));

context = await launch();
const { worker } = await extensionId(context);
const page = context.pages()[0] ?? await context.newPage();
for (const other of context.pages()) if (other !== page) await other.close();

// Size the window so it is exactly WIDTH x HEIGHT screen pixels at any display scaling.
const cdp = await context.newCDPSession(page);
const { windowId } = await cdp.send("Browser.getWindowForTarget");
const dpr = await page.evaluate(() => devicePixelRatio);
await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal", width: Math.round(WIDTH / dpr), height: Math.round(HEIGHT / dpr) } });

const DATASET = {
  name: "leads.csv",
  headers: ["First name", "Last name", "Email", "Company", "Plan", "City"],
  rows: [
    ["Ananya", "Rao", "ananya.rao@northwind.test", "Northwind Traders", "Enterprise", "Bengaluru"],
    ["Marcus", "Webb", "marcus.webb@contoso.test", "Contoso Ltd", "Team", "Austin"]
  ],
  importedAt: new Date().toISOString()
};
const useSettings = async (settings, dataset) => {
  await worker.evaluate(async ([settings, dataset]) => {
    await chrome.storage.local.set({ smartAutofillSettings: settings });
    if (dataset) await chrome.storage.local.set({ smartAutofillDataset: dataset, smartAutofillDatasetCursor: { next: 0, last: null } });
    else await chrome.storage.local.remove(["smartAutofillDataset", "smartAutofillDatasetCursor"]);
  }, [settings, dataset]);
  await sleep(400);
};

await useSettings({ country: "IN" });
await page.goto("http://app.example.test/signup");
await page.bringToFront();
await sleep(800);
const readRect = async () => {
  await send("front Create your account");
  const [, ...rest] = (await send("rect")).split(" ");
  if (rest[4] !== "browser") throw new Error("the front window is not the recording browser");
  return rest.slice(0, 4).map(Number);
};
let rect = await readRect();
if (rect[2] !== WIDTH || rect[3] !== HEIGHT) {
  // The window's invisible resize border is part of its size: grow it until the visible part fits exactly.
  const { bounds } = await cdp.send("Browser.getWindowBounds", { windowId });
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: { width: bounds.width + Math.round((WIDTH - rect[2]) / dpr), height: bounds.height + Math.round((HEIGHT - rect[3]) / dpr) } });
  await sleep(500);
  rect = await readRect();
}
const [wx, wy, ww, wh] = rect;
console.log("window", rect.join(" "), "dpr", dpr);

/** Where the extension's icon is: from the right edge of the toolbar, in CSS pixels, found with --calibrate. */
const ICON_FROM_RIGHT = 150, ICON_FROM_TOP = 63;
const icon = { x: wx + ww - Math.round(ICON_FROM_RIGHT * dpr), y: wy + Math.round(ICON_FROM_TOP * dpr) };
/** A resting spot over the page, away from the form. */
const rest = (fx, fy) => ({ x: wx + Math.round(ww * fx), y: wy + Math.round(wh * fy) });

const frames = join(work, "frames");
if (calibrate) {
  await send(`move ${icon.x} ${icon.y} 300`);
  await send(`start ${frames} ${wx} ${wy} ${ww} ${wh} 5`);
  await sleep(700);
  await send("stop");
  const shot = join(root, "store/video/calibrate.jpg");
  await mkdir(dirname(shot), { recursive: true });
  await writeFile(shot, await readFile(join(frames, "00001.jpg")));
  console.log("saved", shot, "- the cursor should sit on the extension's icon");
} else if (screenshots) {
  await send("pin");
  try { await takeScreenshots(); } finally { await send("unpin").catch(() => {}); }
} else {
  await send("pin");
  try {
    await recordDemo();
  } catch (error) {
    // Never keep frames of whatever else was on screen.
    await send("stop").catch(() => {});
    await send("unpin").catch(() => {});
    await context.close();
    recorder.stdin.end();
    server.close();
    await rm(work, { recursive: true, force: true }).catch(() => {});
    console.error("Stopped:", error.message, "- nothing was saved. Leave the mouse and keyboard alone and run it again.");
    process.exit(1);
  }
  await send("unpin");
  await encode();
}

await context.close();
recorder.stdin.end();
server.close();
await rm(work, { recursive: true, force: true }).catch(() => {});

// ---------- store screenshots ----------

async function takeScreenshots() {
  const dir = join(root, "store/screenshots");
  await mkdir(dir, { recursive: true });
  for (const name of await readdir(dir)) if (name.endsWith(".png")) await rm(join(dir, name));
  /** Off to the side of the window, so the cursor is not in the picture. */
  const hide = () => send(`move ${wx + ww + 40} ${wy + wh - 40} 300`);
  const blur = () => page.evaluate(() => document.querySelectorAll("input").forEach((i) => i.dispatchEvent(new Event("blur"))));
  const shot = async (name, text) => {
    await hide();
    await send(`caption ${text}`);
    await sleep(150);
    await send(`shot ${join(dir, name)} ${wx} ${wy} ${ww} ${wh}`);
    await send("caption");
    console.log("wrote", name);
  };

  await useSettings({ country: "IN" });
  await page.goto("http://app.example.test/signup");
  await sleep(600);
  await clickIcon();
  await sleep(500);
  await shot("1-fill-form.png", "Click the icon. Every field is filled with realistic test data.");

  await page.evaluate(() => window.__reset());
  await send("keys alt+shift+m");
  await sleep(900);
  await clickIcon();
  await sleep(300);
  await blur();
  await sleep(300);
  await shot("2-test-modes.png", "Alt+Shift+M switches to invalid data, to test your validation.");

  await useSettings({ country: "IN" });
  await page.goto("http://app.example.test/kyc");
  await sleep(600);
  await clickIcon();
  await sleep(300);
  await blur();
  await sleep(300);
  await shot("3-indian-ids.png", "PAN, Aadhaar, GSTIN, IFSC and UPI values in the right format.");

  await useSettings({ country: "IN", datasetEnabled: true }, DATASET);
  await page.goto("http://crm.example.test/lead");
  await sleep(600);
  await clickIcon();
  await sleep(500);
  await shot("4-datasets.png", "Load a CSV or Excel file, and each click fills the next row.");

  // The popup, for people who turn off filling on click.
  await useSettings({ country: "IN", fillOnOpen: false });
  await page.goto("http://app.example.test/signup");
  await sleep(600);
  await send(`move ${icon.x} ${icon.y} 500`);
  await send("click");
  await sleep(1200);
  // "Fill Entire Page" sits under the icon, at this offset in CSS pixels (found by calibration).
  await send(`move ${icon.x - Math.round(145 * dpr)} ${icon.y + Math.round(87 * dpr)} 500`);
  await sleep(200);
  await send("click");
  await sleep(1500);
  await page.evaluate(() => document.querySelectorAll("input").forEach((i) => i.dispatchEvent(new Event("blur"))));
  await shot("5-popup.png", "Or use the popup: see what was filled, undo, or copy a test script.");
}

// ---------- the demo ----------

async function clickIcon() {
  await send(`move ${icon.x} ${icon.y} 700`);
  await sleep(250);
  await send("click");
  await sleep(350);
  const away = rest(0.62, 0.55);
  await send(`move ${away.x} ${away.y} 600`);
}

async function recordDemo() {
  const caption = (text) => send(`caption ${text}`);
  const p = rest(0.62, 0.55);
  await send(`move ${p.x} ${p.y} 10`);
  await send(`start ${frames} ${wx} ${wy} ${ww} ${wh} ${FPS}`);

  await caption("A signup form that needs test data");
  await sleep(2200);
  await caption("Click the Smart Autofill icon");
  await clickIcon();
  await sleep(600);
  await caption("Every field is filled in one click");
  await sleep(2600);

  await caption("Alt+Shift+M switches to invalid data");
  await send(`move ${p.x} ${p.y} 600`);
  await page.evaluate(() => window.__reset());
  await sleep(500);
  await send("keys alt+shift+m");
  await sleep(1100);
  await caption("Fill again to check your validation");
  await clickIcon();
  await sleep(500);
  await page.evaluate(() => document.querySelectorAll("input").forEach((i) => i.dispatchEvent(new Event("blur"))));
  await sleep(2800);

  await caption("Indian IDs in the right format: PAN, Aadhaar, GSTIN, IFSC, UPI");
  await useSettings({ country: "IN" });
  await send(`move ${p.x} ${p.y} 400`);
  await page.goto("http://app.example.test/kyc");
  await sleep(1300);
  await clickIcon();
  await sleep(500);
  await page.evaluate(() => document.querySelectorAll("input").forEach((i) => i.dispatchEvent(new Event("blur"))));
  await sleep(2800);

  await caption("With a CSV loaded, each click fills the next row");
  await useSettings({ country: "IN", datasetEnabled: true }, DATASET);
  await send(`move ${p.x} ${p.y} 400`);
  await page.goto("http://crm.example.test/lead");
  await sleep(1300);
  await clickIcon();
  await sleep(2200);
  await page.evaluate(() => window.__reset());
  await clickIcon();
  await sleep(2400);

  await caption("Runs in your browser. Nothing is sent anywhere.");
  await send(`move ${p.x} ${p.y} 600`);
  await sleep(2600);
  await caption("");
  await send("stop");
}

/** Lays the frames on a steady clock by their capture times, then encodes VP9 WebM. */
async function encode() {
  if (existsSync(join(frames, "interrupted"))) throw new Error("another window came to the front during recording: nothing was saved. Run it again.");
  const times = (await readFile(join(frames, "times.txt"), "utf8")).trim().split(/\r?\n/).map(Number);
  const total = times[times.length - 1];
  const ff = spawn(ffmpeg, ["-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "pipe:0",
    "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "30", "-row-mt", "1", "-deadline", "good", "-cpu-used", "4", "-pix_fmt", "yuv420p", OUT],
    { stdio: ["pipe", "inherit", "inherit"] });
  await mkdir(dirname(OUT), { recursive: true });
  let frame = 0;
  for (let t = 0; t <= total; t += 1000 / FPS) {
    while (frame + 1 < times.length && times[frame + 1] <= t) frame++;
    const data = await readFile(join(frames, String(frame).padStart(5, "0") + ".jpg"));
    if (!ff.stdin.write(data)) await new Promise((r) => ff.stdin.once("drain", r));
  }
  ff.stdin.end();
  await new Promise((r) => ff.on("close", r));
  console.log(`wrote store/video/demo.webm (${(total / 1000).toFixed(1)} s)`);
}
