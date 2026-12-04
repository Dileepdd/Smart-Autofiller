// Screen recorder and input driver for the store demo video (Windows only).
// Captures a screen rectangle with the real mouse cursor, and moves and clicks the real mouse,
// so the video shows exactly what a person sees in the browser. Commands arrive on stdin, one per line:
//   front <title>                brings the browser window whose title contains <title> to the front
//   rect                         prints the foreground window's bounds in screen pixels, then its title
//   start <dir> <x> <y> <w> <h> <fps>    starts saving JPEG frames (and times.txt) to <dir>
//   stop                         stops recording
//   shot <file.png> <x> <y> <w> <h>      saves one still, with the caption but without the cursor
//   caption <text>               shows a caption over the bottom of the frames ("caption" alone hides it)
//   move <x> <y> <ms>            glides the mouse to x,y
//   click | rclick               presses the left or right button where the mouse is
//   keys <alt+shift+m>           presses a shortcut
//   pin | unpin                  keeps the foreground window on top while recording, and remembers it:
//                                clicks and keys are refused once any other window is in front
// Built by make-assets.mjs with the C# compiler that ships with Windows.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

static class Recorder {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out RECT rect, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CURSORINFO info);
  [DllImport("user32.dll")] static extern bool DrawIconEx(IntPtr hdc, int x, int y, IntPtr icon, int w, int h, int step, IntPtr brush, int flags);
  [DllImport("user32.dll")] static extern bool GetIconInfo(IntPtr icon, out ICONINFO info);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);

  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
  delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, System.Text.StringBuilder text, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, IntPtr pid);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);

  static IntPtr pinned = IntPtr.Zero;

  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);

  /** True only for a window of the browser Playwright installed, never the person's own apps. */
  static bool IsRecordingBrowser(IntPtr hwnd) {
    try {
      uint pid; GetWindowThreadProcessId(hwnd, out pid);
      return Process.GetProcessById((int)pid).MainModule.FileName.Contains("ms-playwright");
    } catch { return false; }
  }

  static string Title(IntPtr hwnd) { var sb = new System.Text.StringBuilder(512); GetWindowText(hwnd, sb, 512); return sb.ToString(); }

  /** Only a Chromium browser window whose title contains the text: never any other application. */
  static void Front(string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      var cls = new System.Text.StringBuilder(64); GetClassName(h, cls, 64);
      if (IsWindowVisible(h) && cls.ToString() == "Chrome_WidgetWin_1" && Title(h).Contains(title) && IsRecordingBrowser(h)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    if (found == IntPtr.Zero) throw new Exception("no Chromium window titled " + title);
    uint mine = GetCurrentThreadId(), theirs = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero);
    AttachThreadInput(mine, theirs, true);
    ShowWindow(found, 9);
    BringWindowToTop(found);
    SetForegroundWindow(found);
    AttachThreadInput(mine, theirs, false);
    Thread.Sleep(300);
    if (GetForegroundWindow() != found) throw new Exception("could not bring the browser to the front");
  }

  /** Stops the run rather than click or type into whatever window took over. */
  static void RequirePinned() {
    // The extension's popup is a window of the same browser, so it counts as the browser.
    if (pinned != IntPtr.Zero && GetForegroundWindow() != pinned && !IsRecordingBrowser(GetForegroundWindow())) throw new Exception("another window is in front");
  }

  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct CURSORINFO { public int cbSize, flags; public IntPtr hCursor; public POINT pt; }
  [StructLayout(LayoutKind.Sequential)] struct ICONINFO { public bool fIcon; public int xHotspot, yHotspot; public IntPtr hbmMask, hbmColor; }

  static volatile bool recording;
  static volatile string caption = "";
  static Thread worker;

  static void Main() {
    SetProcessDpiAwarenessContext(new IntPtr(-4)); // per-monitor v2: real pixels everywhere
    string line;
    while ((line = Console.ReadLine()) != null) {
      try { Run(line.Trim()); Console.WriteLine("ok"); }
      catch (Exception e) { Console.WriteLine("error " + e.Message.Replace('\n', ' ')); }
      Console.Out.Flush();
    }
    recording = false;
    if (worker != null) worker.Join();
  }

  static void Run(string line) {
    var parts = line.Split(' ');
    switch (parts[0]) {
      case "rect": {
        RECT r; DwmGetWindowAttribute(GetForegroundWindow(), 9, out r, Marshal.SizeOf(typeof(RECT)));
        Console.WriteLine("rect " + r.Left + " " + r.Top + " " + (r.Right - r.Left) + " " + (r.Bottom - r.Top) + " " + (IsRecordingBrowser(GetForegroundWindow()) ? "browser" : "other"));
        break;
      }
      case "start": {
        string dir = parts[1];
        int x = int.Parse(parts[2]), y = int.Parse(parts[3]), w = int.Parse(parts[4]), h = int.Parse(parts[5]), fps = int.Parse(parts[6]);
        Directory.CreateDirectory(dir);
        recording = true;
        worker = new Thread(() => Capture(dir, x, y, w, h, fps));
        worker.Start();
        break;
      }
      case "front": Front(line.Substring(6)); break;
      case "shot": RequirePinned(); Shot(parts[1], int.Parse(parts[2]), int.Parse(parts[3]), int.Parse(parts[4]), int.Parse(parts[5])); break;
      case "stop": recording = false; if (worker != null) worker.Join(); worker = null; break;
      case "caption": caption = line.Length > 8 ? line.Substring(8) : ""; break;
      case "move": Glide(int.Parse(parts[1]), int.Parse(parts[2]), int.Parse(parts[3])); break;
      case "pin": pinned = GetForegroundWindow(); if (!IsRecordingBrowser(pinned)) { pinned = IntPtr.Zero; throw new Exception("the front window is not the browser"); } SetWindowPos(pinned, new IntPtr(-1), 0, 0, 0, 0, 0x0013); break;
      case "unpin": if (pinned != IntPtr.Zero) SetWindowPos(pinned, new IntPtr(-2), 0, 0, 0, 0, 0x0013); pinned = IntPtr.Zero; break;
      case "click": RequirePinned(); mouse_event(0x02, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(70); mouse_event(0x04, 0, 0, 0, UIntPtr.Zero); break;
      case "rclick": RequirePinned(); mouse_event(0x08, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(70); mouse_event(0x10, 0, 0, 0, UIntPtr.Zero); break;
      case "keys": RequirePinned(); Press(parts[1]); break;
      default: throw new Exception("unknown command " + parts[0]);
    }
  }

  /** Eased movement, so the cursor travels the way a hand moves it. */
  static void Glide(int x, int y, int ms) {
    POINT from; GetCursorPos(out from);
    int steps = Math.Max(1, ms / 10);
    for (int i = 1; i <= steps; i++) {
      double t = (double)i / steps, e = t < 0.5 ? 4 * t * t * t : 1 - Math.Pow(-2 * t + 2, 3) / 2;
      SetCursorPos((int)Math.Round(from.X + (x - from.X) * e), (int)Math.Round(from.Y + (y - from.Y) * e));
      Thread.Sleep(10);
    }
  }

  static void Press(string combo) {
    var names = new Dictionary<string, byte> { { "alt", 0x12 }, { "shift", 0x10 }, { "ctrl", 0x11 }, { "down", 0x28 }, { "up", 0x26 }, { "right", 0x27 }, { "left", 0x25 }, { "enter", 0x0D }, { "esc", 0x1B } };
    var keys = combo.ToLower().Split('+').Select(k => names.ContainsKey(k) ? names[k] : (byte)char.ToUpper(k[0])).ToList();
    foreach (var k in keys) { keybd_event(k, 0, 0, UIntPtr.Zero); Thread.Sleep(40); }
    for (int i = keys.Count - 1; i >= 0; i--) { keybd_event(keys[i], 0, 2, UIntPtr.Zero); Thread.Sleep(40); }
  }

  static void Shot(string file, int x, int y, int w, int h) {
    using (var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb))
    using (var g = Graphics.FromImage(bmp)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
      g.CopyFromScreen(x, y, 0, 0, new Size(w, h));
      DrawCaption(g, w, h);
      bmp.Save(file, ImageFormat.Png);
    }
  }

  static void Capture(string dir, int x, int y, int w, int h, int fps) {
    var codec = ImageCodecInfo.GetImageEncoders().First(c => c.MimeType == "image/jpeg");
    var quality = new EncoderParameters(1);
    quality.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 92L);
    var clock = Stopwatch.StartNew();
    var times = new List<string>();
    int n = 0;
    double frameMs = 1000.0 / fps;
    using (var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb))
    using (var g = Graphics.FromImage(bmp)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
      while (recording) {
        long at = clock.ElapsedMilliseconds;
        if (pinned != IntPtr.Zero && GetForegroundWindow() != pinned && !IsRecordingBrowser(GetForegroundWindow())) { File.WriteAllText(Path.Combine(dir, "interrupted"), "another window came to the front"); break; }
        g.CopyFromScreen(x, y, 0, 0, new Size(w, h));
        DrawCursor(g, x, y);
        DrawCaption(g, w, h);
        bmp.Save(Path.Combine(dir, n.ToString("D5") + ".jpg"), codec, quality);
        times.Add(at.ToString());
        n++;
        long wait = (long)(n * frameMs) - clock.ElapsedMilliseconds;
        if (wait > 0) Thread.Sleep((int)wait);
      }
    }
    File.WriteAllLines(Path.Combine(dir, "times.txt"), times);
  }

  static void DrawCursor(Graphics g, int ox, int oy) {
    var info = new CURSORINFO { cbSize = Marshal.SizeOf(typeof(CURSORINFO)) };
    if (!GetCursorInfo(ref info) || info.flags != 1) return;
    ICONINFO icon;
    int hx = 0, hy = 0;
    if (GetIconInfo(info.hCursor, out icon)) {
      hx = icon.xHotspot; hy = icon.yHotspot;
      if (icon.hbmMask != IntPtr.Zero) DeleteObject(icon.hbmMask);
      if (icon.hbmColor != IntPtr.Zero) DeleteObject(icon.hbmColor);
    }
    IntPtr hdc = g.GetHdc();
    DrawIconEx(hdc, info.pt.X - ox - hx, info.pt.Y - oy - hy, info.hCursor, 0, 0, 0, IntPtr.Zero, 3);
    g.ReleaseHdc(hdc);
  }

  /** Plain caption: white text on a dark, slightly see-through bar, centred near the bottom. */
  static void DrawCaption(Graphics g, int w, int h) {
    string text = caption;
    if (string.IsNullOrEmpty(text)) return;
    float size = Math.Max(14f, w / 58f);
    using (var font = new Font("Segoe UI Semibold", size, GraphicsUnit.Pixel)) {
      var measured = g.MeasureString(text, font);
      float padX = size * 0.9f, padY = size * 0.5f;
      float bw = measured.Width + padX * 2, bh = measured.Height + padY * 2;
      float bx = (w - bw) / 2, by = h - bh - size * 1.6f;
      using (var path = Rounded(bx, by, bw, bh, size * 0.45f))
      using (var fill = new SolidBrush(Color.FromArgb(225, 32, 33, 36))) g.FillPath(fill, path);
      using (var ink = new SolidBrush(Color.White)) g.DrawString(text, font, ink, bx + padX, by + padY);
    }
  }

  static GraphicsPath Rounded(float x, float y, float w, float h, float r) {
    var p = new GraphicsPath();
    p.AddArc(x, y, r * 2, r * 2, 180, 90);
    p.AddArc(x + w - r * 2, y, r * 2, r * 2, 270, 90);
    p.AddArc(x + w - r * 2, y + h - r * 2, r * 2, r * 2, 0, 90);
    p.AddArc(x, y + h - r * 2, r * 2, r * 2, 90, 90);
    p.CloseFigure();
    return p;
  }
}
