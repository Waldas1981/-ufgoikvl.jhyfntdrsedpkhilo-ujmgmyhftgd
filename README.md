# 🎨 Gartic AutoDraw — Image Painter + Inspect for Gartic Phone

> Drop any image onto the Gartic Phone canvas — with a glass control panel, live
> preview, speed dial, round timer, and a built-in **Inspect** tab that watches the
> game's WebSocket protocol live.

**[🖥 Live demo of the panel](index.html)** · **[Install](#-install)** · **[How it works](#-how-it-works)**

---

## ✨ Features

- 🖼 **Any image source** — drag & drop, `Ctrl+V` paste, file picker, or a direct link
- 📝 **Prompt → picture** — the panel **reads the sentence the game gives you** (from its React
  state) and shows it in a banner; one click — or the *Prompt → image* toggle — searches
  [Openverse](https://openverse.org) for a matching picture and draws it
- 👁 **Live preview** — see the exact quantized pixels that will be drawn, *before* you commit
- 🎨 **Color modes** — the game's 18-color palette, or True Color 16 / 32 / 64 (median cut)
- 🧹 **Clean pixels** — one-click despeckle removes noise so lone dots don't burn packets
- 📐 **Fit / Fill / Stretch** — contain, cover-crop, or distort into the canvas
- 🎚 **Speed dial** — 8 packets/s down to 2.5 packets/s (the server drops past ~8/s)
- ▶️ **Draw · Pause · Resume · Stop · Undo** — full control mid-round, with a progress bar and ETA
- 🔁 **Auto each round** — starts by itself when a new round begins
- ⏱ **Round timer & room info** — time left, round number, connection state in the header
- 🔎 **Inspect tab** — socket state, channel prefix, round counter, React store availability,
  fill-tool detection, and a live feed of decoded `42[…]` frames (both directions)
- 🖥 **DevTools inspector** — [`inspect.js`](inspect.js) for console-level protocol snooping
- 💾 **Settings persist** — detail, colors, fit, speed and panel position are remembered
- ⌨️ **`Ctrl+Shift+D`** — hide/show the panel instantly

## 📦 Install

### 1 · Install a userscript manager

[**Tampermonkey**](https://www.tampermonkey.net/) (Chrome, Edge, Firefox, Opera…) or any
compatible manager (Violentmonkey, Greasemonkey).

### 2 · Allow user scripts (Manifest V3 browsers)

Open `chrome://extensions` → enable **Developer mode** → Tampermonkey →
**Details** → turn **Allow user scripts** **ON**.

### 3 · Install Gartic AutoDraw

**One-click** (Tampermonkey opens the script, press *Install*):

```
https://raw.githubusercontent.com/Waldas1981/-ufgoikvl.jhyfntdrsedpkhilo-ujmgmyhftgd/arena/aa449155-ufgoikvl-jhyfntdrsedpkhilo-ujm/GarticAutoDraw.user.js
```

…or create a new script in the Tampermonkey dashboard and paste the contents of
[`GarticAutoDraw.user.js`](GarticAutoDraw.user.js).

### 🚀 All-in-one: one line, does everything

Open garticphone.com → **F12 → Console**, paste this **single line** and press Enter:

```js
fetch('https://api.github.com/repos/Waldas1981/-ufgoikvl.jhyfntdrsedpkhilo-ujmgmyhftgd/contents/console.js?ref='+encodeURIComponent('arena/aa449155-ufgoikvl-jhyfntdrsedpkhilo-ujm'),{headers:{Accept:'application/vnd.github.raw+json'}}).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.text()}).then(eval).catch(e=>console.error('❌ AutoDraw failed:',e))
```

That one line fetches the whole tool (`console.js`) and boots it — **panel + image drawing +
📝 prompt→picture + 🔎 inspect**, everything in one paste. Refresh the page to remove it.

> Tested from the repo: HTTP 200, byte-identical to `console.js`, syntax-checked.
> The `?ref=` + `Accept: …raw+json` pattern handles the slash in the branch name that broke
> the old `raw.githubusercontent.com` link.

## 🕹 Usage

1. Join a Gartic Phone room — the panel appears top-right.
2. **Drop / paste / click** an image (or paste a link and press `⏎`) — *or* let the
   📝 prompt banner do it for you (see below).
3. Pick **Detail**, **Colors**, **Fit** and **Speed** — the preview re-renders instantly.
4. Press **▶ Draw**. Watch the progress bar; pause/stop/undo any time.
5. Open the **🔎 Inspect** tab anytime to see what's actually going over the wire.

> **Tip:** enable *Auto each round* once you trust the settings — it will paint each
> new round by itself.

## 📝 Prompt → picture

Every round the game hands you a sentence in its React state:

```js
props(canvas, 'bgMode').previous.data   // → "a cat wearing a top hat"
```

The panel reads that automatically and shows it in a golden **📝 banner**:

- **🔍 Find** — searches Openverse (free, no key, CORS-enabled) for the sentence,
  takes the top results, loads the first picture that works — *as a blob, so the canvas
  never taints* — and starts drawing it.
- **Prompt → image** toggle — the same thing automatically: on every new round it waits
  for the sentence to appear, searches, loads and draws. One sentence in, one picture out.

Searches go straight from the page to `api.openverse.org` — no keys, no proxies.
Openverse allows roughly **10 anonymous searches per day per IP**; if you hit the quota
the status bar will say so — just drop an image directly instead.

## ⚙️ Options

| Control | What it does |
|---|---|
| **Detail** | Grid cell size: Bold 12px → Classic 8px → Fine 5px → Ultra 3px (canvas pixels). Finer = smoother, more packets. |
| **Colors** | `Game` = the official 18-color palette. `16/32/64` = True Color via median-cut quantization. |
| **Fit** | `Fit` letterboxes (white bars), `Fill` cover-crops, `Stretch` distorts. |
| **Speed** | Milliseconds between packets. 125 ms ≈ 8/s (server max), 400 ms = careful & stealthy. |
| **Clean pixels** | Despeckle: lone pixels adopt their most common neighbor — fewer packets, cleaner art. |
| **Auto each round** | Starts drawing ~0.7 s after a new round is detected. |
| **Prompt → image** | Each round: read your sentence → search Openverse → load → draw. Off by default. |

## 🔎 Inspect

**In the panel** — the *Inspect* tab shows live diagnostics:

```
Socket        OPEN                    Channel   42[2,7,
Round         2  (round 3)            Strokes   128 sent · 128 undoable
Canvas        1516×848                React     setData available
Fill tool     yes — tool 8            Time left 41s
```

…plus the last frames seen on the wire (`↑` = sent, `↓` = received) and two buttons:
**📋 Copy report** (JSON to clipboard) and **🔍 Re-scan**.

**In DevTools** — paste [`inspect.js`](inspect.js) into the console to tap the game's
WebSocket from outside the panel and print every frame.

## 🧠 How it works

Gartic Phone **ignores synthetic mouse events**, so faking pointer input does nothing.
The working approach is to talk to the game's own Socket.IO WebSocket:

```
42[2,7,{"t":<round>,"d":1,"v":[<tool>,<strokeId>,<color params>,…coordinates]}]
```

| Piece | Meaning |
|---|---|
| `42[2,7,` | channel prefix — **sniffed from real traffic**, not hardcoded |
| `t` | round number — tracked from `turnNum` / your own frames |
| `d:1` | draw · `d:2` | undo (v = stroke id) |
| `v[0] = 8` | **bucket fill**: `["#RRGGBB",10]` + flat rect list `x,y,w,h,parentIdx×5…` |
| `v[0] = 1` | **brush** (rooms without a bucket): `["#RRGGBB",size,10]` + point deltas |
| `strokeId` | random base ≥ 100 000, monotonic — never collides with the game's own strokes |

**The pipeline** (`makeCore`, fully unit-tested):

1. Rasterize the image onto a grid (cell = 12/8/5/3 px), letterboxed per *Fit*.
2. Quantize — redmean nearest-color against the game palette, or median cut for True Color.
3. Optional despeckle pass.
4. Greedy paint order: each round places the color that currently leaves the
   **fewest islands**, so big regions become base layers and details land on top.
5. Row-run decomposition → connected rectangle trees (the game only accepts a fill
   packet whose rects form one parent-linked tree) → oversized trees are split at
   subtree boundaries.
6. Send ≤ 8000 rects per packet, one packet every 125–400 ms, mirroring each stroke
   into the game's React store (`setData`) so the canvas renders it and *Done* unlocks.

Everything runs **in the page** (injected at `document-start`, before the game creates
its socket). The pure algorithms live in `makeCore()` and are testable from Node:

```bash
node tests/core.test.js     # 20 tests: quantization, trees, packets, round-trips
```

## 🖥 Demo

[`index.html`](index.html) is a self-contained mock of the game screen that boots the
*real* userscript — try the panel UI, image preview and Inspect tab without touching
the game:

```bash
python3 -m http.server 8080    # then open http://localhost:8080/
```

## ⚠️ Fair play

This is an **unofficial, open-source tool** — not affiliated with, endorsed by, or
connected to Gartic Phone. Auto-drawing can spoil the game for other players and may
be against the game's terms. Use it responsibly: in private rooms with friends, for
testing, or when everyone's okay with it. Don't be a menace in public lobbies. 🙂

## 🙏 Credits

The WebSocket draw protocol was reverse-engineered by the community — big thanks to
[BillyBobMcgee/gartic-phone-auto-draw](https://github.com/BillyBobMcgee/gartic-phone-auto-draw)
and [notlun1x/Gartic-Phone-Auto-Draw](https://github.com/notlun1x/Gartic-Phone-Auto-Draw)
for documenting it publicly. This repository is an independent implementation with its
own UI, planner and test suite.

## 📄 License

MIT
