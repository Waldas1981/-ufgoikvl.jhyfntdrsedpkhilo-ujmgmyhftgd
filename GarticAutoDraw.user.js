// ==UserScript==
// @name         Gartic AutoDraw — Image Painter + Inspect for Gartic Phone
// @namespace    gartic-autodraw
// @version      1.1.1
// @description  Draws any image onto the Gartic Phone canvas. Glass control panel, live preview, speed control, round timer, prompt→picture search, and an Inspect tab with live WebSocket protocol diagnostics.
// @author       Waldas1981
// @match        https://garticphone.com/*
// @match        https://*.garticphone.com/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @connect      *
// @license      MIT
// ==/UserScript==

/*
 *  Gartic AutoDraw
 *  ───────────────
 *  Gartic Phone ignores synthetic mouse events, so "drawing" is done by injecting
 *  draw packets straight into the game's own WebSocket. Every frame looks like:
 *
 *      42[2,7,{"t":<round>,"d":1,"v":[<tool>,<strokeId>,<colorParams>,...coords]}]
 *
 *      tool 8 = bucket fill  : v = [8, id, ["#RRGGBB",10], x,y,w,h,parent, ...]
 *      tool 1 = brush        : v = [1, id, ["#RRGGBB",size,10], x,y, dx,dy, ...]
 *      d     2 = undo        : v = <strokeId>
 *
 *  The channel prefix ("42[2,7,") and the current round ("t") are sniffed from real
 *  traffic, so the script keeps working if the game changes them.
 *
 *  The pure image/protocol core (makeCore) is also loadable from Node for testing:
 *      node -e "console.log(Object.keys(require('./GarticAutoDraw.user.js')))"
 */

function makeCore() {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  Constants
   * ------------------------------------------------------------------ */

  // The 18 colors of the Gartic Phone palette.
  const GAME_COLORS = [
    '#000000', '#666666', '#0050CD', '#FFFFFF', '#AAAAAA', '#26C9FF',
    '#017420', '#990000', '#964112', '#11B03C', '#FF0013', '#FF7829',
    '#B0701C', '#99004E', '#CB5A57', '#FFC126', '#FF008F', '#FEAFA8'
  ];

  // Canvas pixels per grid cell, per detail preset.
  const DETAIL = { bold: 12, classic: 8, fine: 5, ultra: 3 };

  // A fill packet may hold at most this many rectangles (~300 KB of JSON, well
  // under the game's 700k-char frame limit and the 1 MB socket.io buffer).
  const MAX_RECTS = 8000;
  const MAX_CHARS = 700000;

  /* ------------------------------------------------------------------ *
   *  Small color helpers
   * ------------------------------------------------------------------ */

  const rgb = h => {
    const n = parseInt(h.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  };

  const toHex = ([r, g, b]) =>
    '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1).toUpperCase();

  const colorInt = ([r, g, b]) => (r << 16) | (g << 8) | b;

  // "Redmean" distance — cheap and closer to perceived color than plain RGB.
  function nearest(palette, r, g, b) {
    let best = 0;
    let min = Infinity;
    for (let i = 0; i < palette.length; i++) {
      const [pr, pg, pb] = palette[i];
      const m = (r + pr) / 2;
      const d =
        ((512 + m) * (r - pr) * (r - pr)) / 256 +
        4 * (g - pg) * (g - pg) +
        ((767 - m) * (b - pb) * (b - pb)) / 256;
      if (d < min) {
        min = d;
        best = i;
      }
    }
    return best;
  }

  // Map every pixel of an RGBA buffer onto the nearest palette color.
  function mapColors(px, palette) {
    const n = px.length / 4;
    const grid = new Int32Array(n);
    const cache = new Map();
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const key = (px[o] << 16) | (px[o + 1] << 8) | px[o + 2];
      let c = cache.get(key);
      if (c === undefined) {
        c = nearest(palette, px[o], px[o + 1], px[o + 2]);
        cache.set(key, c);
      }
      grid[i] = c;
    }
    return grid;
  }

  // Median-cut quantization for the True Color options (16/32/64).
  function medianCut(px, n) {
    const total = px.length / 4;
    const stride = Math.max(1, Math.floor(total / 60000)); // sample big images
    const pixels = [];
    for (let i = 0; i < total; i += stride) {
      const o = i * 4;
      pixels.push([px[o], px[o + 1], px[o + 2]]);
    }
    const buckets = [pixels];
    const rangeOf = b => {
      const mn = [255, 255, 255];
      const mx = [0, 0, 0];
      for (const p of b) {
        for (let c = 0; c < 3; c++) {
          if (p[c] < mn[c]) mn[c] = p[c];
          if (p[c] > mx[c]) mx[c] = p[c];
        }
      }
      return [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
    };
    while (buckets.length < n) {
      let bi = -1;
      let bestScore = 0;
      let bestCh = 0;
      for (let i = 0; i < buckets.length; i++) {
        const b = buckets[i];
        if (b.length < 2) continue;
        const r = rangeOf(b);
        const ch = r[0] >= r[1] && r[0] >= r[2] ? 0 : r[1] >= r[2] ? 1 : 2;
        const score = r[0] + r[1] + r[2];
        if (score > bestScore) {
          bestScore = score;
          bi = i;
          bestCh = ch;
        }
      }
      if (bi < 0 || bestScore <= 0) break;
      const b = buckets[bi];
      b.sort((p, q) => p[bestCh] - q[bestCh]);
      const mid = b.length >> 1;
      buckets.splice(bi, 1, b.slice(0, mid), b.slice(mid));
    }
    return buckets.filter(b => b.length).map(b => {
      let r = 0, g = 0, bl = 0;
      for (const p of b) {
        r += p[0];
        g += p[1];
        bl += p[2];
      }
      return [Math.round(r / b.length), Math.round(g / b.length), Math.round(bl / b.length)];
    });
  }

  // Lone cells cost a whole packet each — give them the most common neighbor.
  function despeckle(grid, cols, rows) {
    const out = grid.slice();
    const counts = new Int32Array(1 << 20); // palette indices are small
    const touched = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const c = grid[i];
        let alone = true;
        for (let dy = -1; dy <= 1 && alone; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
            if (grid[ny * cols + nx] === c) {
              alone = false;
              break;
            }
          }
        }
        if (!alone) continue;
        // Collect neighbor colors only when the cell is actually isolated.
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
            const v = grid[ny * cols + nx];
            if (counts[v] === 0) touched.push(v);
            counts[v]++;
            n++;
          }
        }
        if (n) {
          let bestC = c;
          let bestN = -1;
          for (const t of touched) {
            if (counts[t] > bestN) {
              bestN = counts[t];
              bestC = t;
            }
          }
          out[i] = bestC;
        }
        for (const t of touched) counts[t] = 0;
        touched.length = 0;
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   *  Geometry: fit modes, cell → canvas mapping
   * ------------------------------------------------------------------ */

  // Where an image lands inside a cols×rows grid.
  function fitRect(iw, ih, cols, rows, mode) {
    if (!iw || !ih || mode === 'stretch') return { dx: 0, dy: 0, dw: cols, dh: rows };
    const s = mode === 'fill'
      ? Math.max(cols / iw, rows / ih)
      : Math.min(cols / iw, rows / ih);
    const dw = iw * s;
    const dh = ih * s;
    return { dx: (cols - dw) / 2, dy: (rows - dh) / 2, dw, dh };
  }

  /* ------------------------------------------------------------------ *
   *  Fill engine: runs → trees → packets
   * ------------------------------------------------------------------ */

  // Row-based run decomposition. y1 is inclusive. A run merges with the run
  // above it when the x-range matches exactly; `own` marks runs that contain at
  // least one cell of the color currently being painted.
  function runs(grid, cols, rows, inMask, color) {
    const rects = [];
    let prev = new Map();
    for (let y = 0; y < rows; y++) {
      const cur = new Map();
      for (let x = 0; x < cols;) {
        if (!inMask(y * cols + x)) {
          x++;
          continue;
        }
        const x0 = x;
        let own = false;
        for (; x < cols && inMask(y * cols + x); x++) {
          if (grid[y * cols + x] === color) own = true;
        }
        const key = x0 * 65536 + x;
        let r = prev.get(key);
        if (r) {
          r.y1 = y;
          r.own = r.own || own;
        } else {
          r = { x0, x1: x, y0: y, y1: y, own, links: [], piece: -1, parent: null };
          rects.push(r);
        }
        cur.set(key, r);
      }
      prev = cur;
    }
    return rects;
  }

  // Group rects into connected trees. Two rects link when they sit on
  // consecutive rows with a strictly positive x-overlap — exactly the touch
  // rule the game accepts for "parent → child" fill rectangles. BFS assigns
  // parents, so every parent appears before its children in the tree array.
  function components(rects, rows) {
    const ending = Array.from({ length: rows }, () => []);
    const starting = Array.from({ length: rows }, () => []);
    for (const r of rects) {
      ending[r.y1].push(r);
      starting[r.y0].push(r);
    }
    for (let y = 0; y + 1 < rows; y++) {
      const a = ending[y].slice().sort((p, q) => p.x0 - q.x0);
      const b = starting[y + 1]; // built in x order by the row scan
      for (let i = 0, j = 0; i < a.length && j < b.length;) {
        if (a[i].x0 < b[j].x1 && b[j].x0 < a[i].x1) {
          a[i].links.push(b[j]);
          b[j].links.push(a[i]);
        }
        if (a[i].x1 < b[j].x1) i++;
        else j++;
      }
    }
    const trees = [];
    for (const r of rects) {
      if (r.piece >= 0) continue;
      const tree = [r];
      r.piece = trees.length;
      r.parent = null;
      for (let i = 0; i < tree.length; i++) {
        for (const n of tree[i].links) {
          if (n.piece >= 0) continue;
          n.piece = trees.length;
          n.parent = tree[i];
          tree.push(n);
        }
      }
      trees.push(tree);
    }
    return trees;
  }

  // Keep packets a sane size: whole subtrees get cut off so every part stays a
  // connected tree that starts at its own root.
  function splitTree(tree, maxRects) {
    const max = maxRects || MAX_RECTS;
    if (tree.length <= max) return [tree];
    const index = new Map(tree.map((r, i) => [r, i]));
    const kids = tree.map(() => []);
    tree.forEach((r, i) => {
      if (i) kids[index.get(r.parent)].push(i);
    });
    const size = new Int32Array(tree.length);
    const cut = new Uint8Array(tree.length);
    cut[0] = 1;
    for (let i = tree.length - 1; i >= 0; i--) {
      let total = 1;
      for (const k of kids[i]) total += size[k];
      for (const k of kids[i].slice().sort((a, b) => size[b] - size[a])) {
        if (total <= max) break;
        cut[k] = 1;
        total -= size[k];
      }
      size[i] = total;
    }
    const parts = [];
    tree.forEach((r, i) => {
      if (!cut[i]) return;
      const part = [r];
      for (let j = 0; j < part.length; j++) {
        for (const k of kids[index.get(part[j])]) if (!cut[k]) part.push(tree[k]);
      }
      parts.push(part);
    });
    return parts;
  }

  // x, y, w, h in canvas pixels, then where the parent sits in the list (index * 5).
  function flatten(part, X, Y) {
    const at = new Map(part.map((r, i) => [r, i]));
    const out = [];
    for (const r of part) {
      const parent = at.has(r.parent) ? at.get(r.parent) * 5 : 0;
      const x = X(r.x0);
      const y = Y(r.y0);
      out.push(x, y, X(r.x1) - x, Y(r.y1 + 1) - y, parent);
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   *  Paint order: greedily place the color that leaves the fewest islands
   * ------------------------------------------------------------------ */

  function planOrder(grid, cols, rows, n) {
    const cells = cols * rows;
    const counts = new Int32Array(n);
    for (let k = 0; k < cells; k++) counts[grid[k]]++;

    const remaining = new Uint8Array(n);
    let left = 0;
    for (let c = 0; c < n; c++) {
      if (counts[c] > 0) {
        remaining[c] = 1;
        left++;
      }
    }

    const comp = new Int32Array(cells).fill(-1);
    const colorCount = new Int32Array(n);
    const islands = new Int32Array(n);
    const touched = new Int32Array(n);
    const stack = new Int32Array(cells);
    const order = [];

    while (left > 0) {
      comp.fill(-1);
      islands.fill(0);
      let nc = 0;
      for (let s = 0; s < cells; s++) {
        if (comp[s] >= 0 || !remaining[grid[s]]) continue;
        // BFS one component of the current mask.
        let head = 0;
        let tail = 0;
        let tLen = 0;
        stack[tail++] = s;
        comp[s] = nc;
        while (head < tail) {
          const k = stack[head++];
          const c = grid[k];
          if (colorCount[c] === 0) touched[tLen++] = c;
          colorCount[c]++;
          const x = k % cols;
          const y = (k / cols) | 0;
          if (x > 0 && comp[k - 1] < 0 && remaining[grid[k - 1]]) {
            comp[k - 1] = nc;
            stack[tail++] = k - 1;
          }
          if (x + 1 < cols && comp[k + 1] < 0 && remaining[grid[k + 1]]) {
            comp[k + 1] = nc;
            stack[tail++] = k + 1;
          }
          if (y > 0 && comp[k - cols] < 0 && remaining[grid[k - cols]]) {
            comp[k - cols] = nc;
            stack[tail++] = k - cols;
          }
          if (y + 1 < rows && comp[k + cols] < 0 && remaining[grid[k + cols]]) {
            comp[k + cols] = nc;
            stack[tail++] = k + cols;
          }
        }
        for (let t = 0; t < tLen; t++) {
          const c = touched[t];
          islands[c]++;
          colorCount[c] = 0;
        }
        nc++;
      }
      // Next color: fewest islands, then most frequent, then lowest index.
      let pick = -1;
      for (let c = 0; c < n; c++) {
        if (!remaining[c]) continue;
        if (
          pick < 0 ||
          islands[c] < islands[pick] ||
          (islands[c] === islands[pick] && counts[c] > counts[pick])
        ) {
          pick = c;
        }
      }
      order.push(pick);
      remaining[pick] = 0;
      left--;
    }
    return order;
  }

  /* ------------------------------------------------------------------ *
   *  Brush mode (rooms without a bucket): serpentine strokes per rectangle
   * ------------------------------------------------------------------ */

  // Horizontal sweeps down the rectangle, connected along the edges, every
  // vertex duplicated so the game keeps the corners sharp. Returns a flat
  // [x,y, x,y, ...] point list.
  function serpentine(x, y, w, h, t) {
    const pts = [];
    const push = (px, py) => {
      pts.push(px, py, px, py);
    };
    const inset = t / 2;
    const x0 = x + inset;
    const x1 = x + w - inset;
    const y0 = y + inset;
    const y1 = y + h - inset;
    if (w < t || h < t || x1 <= x0 || y1 <= y0) {
      // Too thin for sweeps — one dot in the middle.
      push(x + w / 2, y + h / 2);
      push(x + w / 2, y + h / 2);
      return pts;
    }
    const ys = [];
    for (let cy = y0; cy < y1 - 1e-6; cy += t) ys.push(cy);
    if (ys[ys.length - 1] < y1 - 1e-6) ys.push(y1);
    let flip = false;
    for (const cy of ys) {
      if (!flip) {
        push(x0, cy);
        push(x1, cy);
      } else {
        push(x1, cy);
        push(x0, cy);
      }
      flip = !flip;
    }
    return pts;
  }

  /* ------------------------------------------------------------------ *
   *  Packet builders
   * ------------------------------------------------------------------ */

  // Tool 8 — bucket fill: one color + a tree of rectangles.
  function buildFillV(hex, id, rects) {
    return [8, id, [hex, 10], ...rects];
  }

  // Tool 1 — brush: start point, then deltas from the previous point.
  function buildStrokeV(hex, id, size, pts) {
    const out = [1, id, [hex, size, 10], pts[0], pts[1]];
    for (let i = 2; i < pts.length; i += 2) {
      out.push(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
    }
    return out;
  }

  // The full wire frame: 42[2,7,{...}]
  function makeFrame(prefix, t, d, v) {
    return prefix + JSON.stringify({ t, d, v }) + ']';
  }

  /* ------------------------------------------------------------------ *
   *  Prompt helpers — reading the sentence the game gave you, and the
   *  Openverse image search used to illustrate it (free, CORS-enabled)
   * ------------------------------------------------------------------ */

  // The prompt lives in the game's React state on the canvas:
  //   props(canvas, 'bgMode').previous.data
  const promptOf = s =>
    s && s.previous && typeof s.previous.data === 'string' ? s.previous.data.trim() : '';

  const SEARCH_API = 'https://api.openverse.org/v1/images/';
  const openverseUrl = (q, page) =>
    SEARCH_API +
    '?q=' + encodeURIComponent(q) +
    '&page=' + (page || 1) +
    '&page_size=8&mature=false';

  // Turn an Openverse response into usable {src, title} candidates.
  function searchResults(json) {
    const list = (json && json.results) || [];
    const out = [];
    for (const r of list) {
      const src = (r && (r.thumbnail || r.url)) || '';
      if (/^https?:/i.test(src)) out.push({ src, title: (r && r.title) || '' });
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   *  planFromRGBA — the whole image → packet pipeline
   * ------------------------------------------------------------------ */

  function planFromRGBA(data, cols, rows, opts) {
    const W = opts.W;
    const H = opts.H;
    let palette;
    if (!opts.colors || opts.colors === 'game') {
      palette = GAME_COLORS.map(rgb);
    } else {
      palette = medianCut(data, Number(opts.colors));
    }
    let grid = mapColors(data, palette);
    if (opts.despeckle) grid = despeckle(grid, cols, rows);

    // Cell index → canvas pixel. Monotonic because cell ≥ 3 px.
    const X = c => (c <= 0 ? 0 : c >= cols ? W : Math.round((c * W) / cols));
    const Y = r => (r <= 0 ? 0 : r >= rows ? H : Math.round((r * H) / rows));

    const order = planOrder(grid, cols, rows, palette.length);
    const rank = new Int32Array(palette.length);
    order.forEach((c, i) => {
      rank[c] = i;
    });

    const mode = opts.mode || 'fill';
    const cellPx = Math.max(3, Math.round(W / cols));
    const steps = [];
    let rectTotal = 0;

    order.forEach((c, i) => {
      const inMask = k => rank[grid[k]] >= i;
      const rects = runs(grid, cols, rows, inMask, c);
      if (!rects.length) return;
      const hex = toHex(palette[c]);
      for (const tree of components(rects, rows)) {
        // Components with none of this color would be fully painted over later.
        let own = false;
        for (const r of tree) {
          if (r.own) {
            own = true;
            break;
          }
        }
        if (!own) continue;
        for (const part of splitTree(tree, opts.maxRects)) {
          const flat = flatten(part, X, Y);
          rectTotal += part.length;
          if (mode === 'pen') {
            for (let j = 0; j < flat.length; j += 5) {
              const pts = serpentine(flat[j], flat[j + 1], flat[j + 2], flat[j + 3], cellPx);
              if (pts.length >= 4) steps.push({ hex, size: cellPx, pts });
            }
          } else {
            steps.push({ hex, rects: flat });
          }
        }
      }
    });

    return {
      steps,
      grid,
      palette,
      X,
      Y,
      cols,
      rows,
      W,
      H,
      stats: {
        packets: steps.length,
        rects: rectTotal,
        colorsUsed: new Set(steps.map(s => s.hex)).size
      }
    };
  }

  /* ------------------------------------------------------------------ *
   *  Test helpers (also handy for the Inspect report)
   * ------------------------------------------------------------------ */

  // Paint every step into a W×H buffer of RGB ints (-1 = untouched).
  // Used by the test-suite to prove the plan reproduces the quantized image.
  function simulate(steps, W, H) {
    const buf = new Int32Array(W * H).fill(-1);
    for (const step of steps) {
      if (step.rects) {
        const c = colorInt(rgb(step.hex));
        const r = step.rects;
        for (let j = 0; j < r.length; j += 5) {
          const x = Math.max(0, r[j]);
          const y = Math.max(0, r[j + 1]);
          const w = Math.min(W - x, r[j + 2]);
          const h = Math.min(H - y, r[j + 3]);
          for (let yy = y; yy < y + h; yy++) {
            const row = yy * W;
            for (let xx = x; xx < x + w; xx++) buf[row + xx] = c;
          }
        }
      }
    }
    return buf;
  }

  return {
    GAME_COLORS,
    DETAIL,
    MAX_RECTS,
    MAX_CHARS,
    rgb,
    toHex,
    colorInt,
    nearest,
    mapColors,
    medianCut,
    despeckle,
    fitRect,
    runs,
    components,
    splitTree,
    flatten,
    planOrder,
    serpentine,
    buildFillV,
    buildStrokeV,
    makeFrame,
    promptOf,
    SEARCH_API,
    openverseUrl,
    searchResults,
    planFromRGBA,
    simulate
  };
}

/* ==================================================================== *
 *  Browser side (skipped when required from Node for tests)
 * ==================================================================== */

const isNode =
  typeof process !== 'undefined' &&
  process.versions &&
  process.versions.node &&
  typeof module !== 'undefined' &&
  !!module.exports;

if (isNode) {
  module.exports = makeCore();
} else {
  /* ---------------------------------------------------------------- *
   *  GM bridge — the page can't fetch cross-origin images itself, so it
   *  asks the script sandbox, which may use GM_xmlhttpRequest.
   * ---------------------------------------------------------------- */
  (function bridge() {
    const target = /^https?:$/.test(location.protocol) ? location.origin : '*';
    window.addEventListener('message', e => {
      const d = e.data;
      if (!d || d.gpa !== 'fetch' || typeof d.id !== 'number') return;
      const answer = payload =>
        window.postMessage(Object.assign({ gpa: 'fetched', id: d.id }, payload), target);
      if (typeof GM_xmlhttpRequest !== 'function') return answer({ ok: false });
      GM_xmlhttpRequest({
        method: 'GET',
        url: d.url,
        responseType: 'arraybuffer',
        onload: r =>
          r.status >= 200 && r.status < 300
            ? answer({
                ok: true,
                buf: r.response,
                type: (r.responseHeaders.match(/content-type:\s*([^\r\n;]+)/i) || [])[1] || ''
              })
            : answer({ ok: false }),
        onerror: () => answer({ ok: false }),
        ontimeout: () => answer({ ok: false })
      });
    });
  })();

  /* ---------------------------------------------------------------- *
   *  The whole bot runs in the page itself, where the game's WebSocket
   *  and React fibers live. makeCore is serialized in so the page copy
   *  gets its own copy of the pure algorithms.
   * ---------------------------------------------------------------- */
  function autodraw(makeCore) {
    'use strict';
    const C = makeCore();
    if (window.__gpaLoaded) return;
    window.__gpaLoaded = true;

    /* ------------------------------------------------------------ *
     *  Utilities & settings
     * ------------------------------------------------------------ */
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const log = (...a) => console.log('%c[GPA]', 'color:#8b5cf6;font-weight:700', ...a);
    const $ = id => document.getElementById(id);

    const DEFAULTS = {
      detail: 'classic',
      colors: 'game',
      fit: 'fit',
      gap: 150,
      despeckle: true,
      auto: false,
      promptAuto: false,
      pos: null,
      min: false
    };
    let state = Object.assign({}, DEFAULTS);
    try {
      Object.assign(state, JSON.parse(localStorage.getItem('gpa:v1') || '{}'));
    } catch (e) {}
    const save = () => {
      try {
        localStorage.setItem('gpa:v1', JSON.stringify(state));
      } catch (e) {}
    };

    /* ------------------------------------------------------------ *
     *  WebSocket sniffing — channel prefix, round, frame log
     * ------------------------------------------------------------ */
    let socket = null;
    let prefix = '42[2,7,';
    let turn = 0;
    let seenTurn = false;
    let strokeId = 100000 + Math.floor(Math.random() * 100000);
    const frames = [];
    let sentCount = 0;
    let lastError = '';

    const nativeSend = WebSocket.prototype.send;
    const seen = new WeakSet();

    // The room's socket may have been created BEFORE this script ran (console
    // paste on an already-open room) — identify it by URL and grab it the
    // first time it speaks, even if that's minutes after injection.
    function isGameSocket(ws) {
      try {
        const u = String((ws && ws.url) || '');
        return /gartic/i.test(u) || u.includes(location.host);
      } catch (e) {
        return false;
      }
    }

    WebSocket.prototype.send = function (data) {
      if (!seen.has(this)) {
        seen.add(this);
        this.addEventListener('message', e => watch(this, e.data, 'dn'));
        if (isGameSocket(this)) socket = this;
      }
      watch(this, data, 'up');
      return nativeSend.call(this, data);
    };

    function watch(ws, data, dir) {
      if (typeof data !== 'string') return;
      if (data === '5' || data.startsWith('42[')) {
        if (isGameSocket(ws) || !socket) socket = ws;
      }
      if (!data.startsWith('42[')) return;
      const ev = data.match(/^42\[(\d+),(7|11),/);
      if (ev) prefix = '42[' + ev[1] + ',7,';
      sniff(dir, data);
      const next = data.match(/"turnNum":(\d+)/);
      const own = data.match(/^42\[\d+,7,\{"t":(\d+)/);
      if (next) noteTurn(Number(next[1]));
      else if (own) noteTurn(Number(own[1]));
    }

    function noteTurn(n) {
      const changed = !seenTurn || n !== turn;
      const old = turn;
      turn = n;
      if (changed) {
        seenTurn = true;
        onTurnChange(n, old);
      }
    }

    let autoKey = '';
    function onTurnChange(n, old) {
      log('round →', n + 1, old === n ? '(first seen)' : '');
      // Prompt → image: the sentence for this round may land a beat after the
      // turn changes, so poll briefly before searching.
      if (state.promptAuto && !drawing) setTimeout(() => autoPrompt(n, 6), 600);
      if (state.auto && image && !drawing) {
        const key = n + ':' + picId;
        if (autoKey !== key) {
          autoKey = key;
          setTimeout(() => {
            if (state.auto && !drawing && turn === n && gameCanvas()) start();
          }, 700);
        }
      }
    }

    // Keep a small rolling log of protocol frames for the Inspect tab.
    function sniff(dir, data) {
      try {
        const m = data.match(/^42\[(\d+),(\d+),/);
        if (!m) return;
        const payload = JSON.parse(data.slice(m[0].length, -1));
        frames.push({
          dir,
          ch: m[1],
          type: m[2],
          t: payload && typeof payload.t === 'number' ? payload.t : null,
          d: payload && typeof payload.d === 'number' ? payload.d : null,
          tool: payload && Array.isArray(payload.v) ? payload.v[0] : null,
          n: data.length
        });
        if (frames.length > 40) frames.shift();
      } catch (e) {}
    }

    /* ------------------------------------------------------------ *
     *  Game introspection (canvas, React props, tools, timer)
     * ------------------------------------------------------------ */
    function props(el, name) {
      const key = el && Object.keys(el).find(k => k.startsWith('__reactFiber'));
      for (let f = key && el[key], i = 0; f && i < 40; f = f.return, i++) {
        if (f.memoizedProps && f.memoizedProps[name] !== undefined) return f.memoizedProps;
      }
    }

    function gameCanvas() {
      const c = document.querySelector('.drawingContainer canvas');
      if (c) return c;
      for (const c2 of document.querySelectorAll('canvas')) {
        if (props(c2, 'setData')) return c2;
      }
      return null;
    }

    function doneLocked() {
      const b = document.querySelector('.bottom .content-button button');
      return !!b && b.disabled;
    }

    // Rooms without a bucket (Animation mode) throw fill packets away.
    function penOnly() {
      const tools = document.querySelector('.tools');
      return !!tools && !tools.querySelector('.fil');
    }

    function timeLeft() {
      const p = props(document.querySelector('.time'), 'elapsedTime');
      if (!p || !p.timeStarted || !(p.value > 0)) return 0;
      return Math.max(0, p.value - (performance.now() - p.elapsedTime));
    }

    // The sentence you were handed this round (from the game's React state).
    const bgState = () => props(gameCanvas(), 'bgMode');
    const currentPrompt = () => C.promptOf(bgState());

    /* ------------------------------------------------------------ *
     *  Image → plan
     * ------------------------------------------------------------ */
    let image = null;
    let picId = 0;
    let job = null;

    const mode = () => (penOnly() ? 'pen' : 'fill');
    const canvasSize = () => {
      const c = gameCanvas();
      return c ? { W: c.width, H: c.height } : { W: 1536, H: 896 };
    };

    function planKey(W, H) {
      return [picId, state.detail, state.colors, state.fit, state.despeckle, mode(), W, H].join('|');
    }

    function rasterToGrid(img, cols, rows, fit) {
      const cv = document.createElement('canvas');
      cv.width = cols;
      cv.height = rows;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, cols, rows);
      const r = C.fitRect(img.naturalWidth || img.width, img.naturalHeight || img.height, cols, rows, fit);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, r.dx, r.dy, r.dw, r.dh);
      return ctx.getImageData(0, 0, cols, rows).data; // throws if the image tainted the canvas
    }

    async function buildJob() {
      const { W, H } = canvasSize();
      const key = planKey(W, H);
      if (job && job.key === key) return job;
      if (!image) return null;
      say('Processing…');
      await sleep(0);
      const cell = C.DETAIL[state.detail] || C.DETAIL.classic;
      const cols = Math.max(8, Math.round(W / cell));
      const rows = Math.max(8, Math.round(H / cell));
      let data;
      try {
        data = rasterToGrid(image, cols, rows, state.fit);
      } catch (e) {
        job = null;
        say("Can't read that image — its site blocks cross-origin canvases. Save it and drop the file in.", 'err');
        return null;
      }
      const plan = C.planFromRGBA(data, cols, rows, {
        W,
        H,
        colors: state.colors,
        despeckle: state.despeckle,
        mode: mode()
      });
      job = { key, plan, W, H, cols, rows };
      renderThumb(plan);
      updateStats();
      log('plan', plan.stats, `${cols}×${rows} cells`);
      return job;
    }

    function renderThumb(plan) {
      const t = $('thumb');
      const empty = $('dropempty');
      if (!t) return;
      t.hidden = false;
      if (empty) empty.hidden = true;
      t.width = plan.cols;
      t.height = plan.rows;
      const ctx = t.getContext('2d');
      const img = ctx.createImageData(plan.cols, plan.rows);
      const d = img.data;
      for (let k = 0; k < plan.grid.length; k++) {
        const [r, g, b] = plan.palette[plan.grid[k]];
        d[k * 4] = r;
        d[k * 4 + 1] = g;
        d[k * 4 + 2] = b;
        d[k * 4 + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    }

    function invalidate() {
      job = null;
      updateStats();
    }

    async function setImage(src, name) {
      const img = new Image();
      let url = src;
      if (/^https?:/i.test(src)) {
        say('Loading…');
        // fetch → blob first: CORS-clean, so the canvas never taints.
        url = (await tryFetchBlob(src)) || (await resolveUrl(src));
      }
      const ok = await new Promise(resolve => {
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = url;
      });
      if (!ok || !img.naturalWidth) {
        say("Couldn't load that image", 'err');
        return false;
      }
      image = img;
      picId++;
      invalidate();
      renderPreview();
      say(`Loaded ${name || 'image'} — press ▶ Draw`, 'ok');
      return true;
    }

    // Fetch an image as a blob — same-origin afterwards, no tainted canvas.
    async function tryFetchBlob(url) {
      try {
        const r = await fetch(url);
        if (!r.ok) return null;
        const b = await r.blob();
        if (!b.size) return null;
        if (b.type && !/^image\//.test(b.type)) return null; // it's a page, not a picture
        return URL.createObjectURL(b);
      } catch (e) {
        return null; // no CORS — fall back to the GM bridge / plain <img>
      }
    }

    let fetchingPrompt = false;

    // Find a picture for the sentence the game gave you and draw it.
    async function findPromptImage(andDraw) {
      if (drawing || fetchingPrompt) return;
      const p = currentPrompt();
      if (!p) return say("No prompt seen yet — join a round first", 'warn');
      fetchingPrompt = true;
      const short = p.slice(0, 48) + (p.length > 48 ? '…' : '');
      say(`Searching a picture for “${short}”`);
      try {
        const r = await fetch(C.openverseUrl(p));
        if (r.status === 429) throw new Error('search quota reached (~10/day) — try later or drop an image');
        if (!r.ok) throw new Error('image search is down');
        const cands = C.searchResults(await r.json()).slice(0, 3);
        if (!cands.length) throw new Error('no pictures found for that prompt');
        for (const c of cands) {
          if (drawing) return;
          if (await setImage(c.src, c.title || 'prompt picture')) {
            say(`Found a picture for “${short}” — drawing!`, 'ok');
            if (andDraw) {
              setTimeout(() => {
                if (!drawing) start();
              }, 350);
            }
            return;
          }
        }
        throw new Error("couldn't load any of the top pictures");
      } catch (e) {
        lastError = 'prompt search: ' + ((e && e.message) || e);
        say('Prompt search failed — ' + lastError, 'err');
        log('prompt search error', e);
      } finally {
        fetchingPrompt = false;
      }
    }

    // Auto mode for the prompt: wait until the sentence actually shows up.
    async function autoPrompt(n, tries) {
      if (!state.promptAuto || drawing || turn !== n) return;
      if (!currentPrompt()) {
        if (tries > 0) setTimeout(() => autoPrompt(n, tries - 1), 800);
        return;
      }
      await findPromptImage(true);
    }

    function resolveUrl(url) {
      return new Promise(resolve => {
        const id = ++fetchSeq;
        let done = false;
        const finish = v => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          resolve(v);
        };
        const timer = setTimeout(() => finish(url), 12000);
        const onMsg = e => {
          const d = e.data;
          if (!d || d.gpa !== 'fetched' || d.id !== id) return;
          if (d.ok && d.buf) {
            try {
              return finish(URL.createObjectURL(new Blob([d.buf], { type: d.type || '' })));
            } catch (e) {}
          }
          finish(url); // fall back to a plain <img> load (may taint the canvas)
        };
        window.addEventListener('message', onMsg);
        window.postMessage({ gpa: 'fetch', id, url }, /^https?:$/.test(location.protocol) ? location.origin : '*');
      });
    }
    let fetchSeq = 0;

    function loadFile(file) {
      if (!file || !/^image\//.test(file.type)) {
        say("That's not an image file", 'warn');
        return;
      }
      const fr = new FileReader();
      fr.onload = () => setImage(fr.result, file.name);
      fr.onerror = () => say("Couldn't read that file", 'err');
      fr.readAsDataURL(file);
    }

    async function renderPreview() {
      if (!image) return;
      const wasDrawing = drawing;
      const j = await buildJob();
      if (wasDrawing) return; // job swapped under a running draw — ignore
      if (!j) return;
    }

    /* ------------------------------------------------------------ *
     *  Drawing engine
     * ------------------------------------------------------------ */
    let drawing = false;
    let paused = false;
    let stopFlag = false;
    let sentIds = [];

    function buildV(step) {
      const id = strokeId++;
      return step.rects ? C.buildFillV(step.hex, id, step.rects) : C.buildStrokeV(step.hex, id, step.size, step.pts);
    }

    function paintStep(ctx, step) {
      if (step.rects) {
        ctx.fillStyle = step.hex;
        const r = step.rects;
        for (let j = 0; j < r.length; j += 5) ctx.fillRect(r[j], r[j + 1], r[j + 2], r[j + 3]);
        return;
      }
      const p = step.pts;
      ctx.save();
      ctx.strokeStyle = step.hex;
      ctx.lineWidth = step.size;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
      ctx.stroke();
      ctx.restore();
    }

    async function start() {
      if (drawing) return togglePause();
      if (!image) return say('Drop an image first', 'warn');
      const canvas = gameCanvas();
      if (!canvas) return say('No drawing canvas found — open a Gartic Phone room first', 'warn');
      if (!socket || socket.readyState !== 1)
        return say('Not connected — join a room (🔎 Inspect shows why)', 'warn');
      if (!seenTurn) return say('Round not detected yet — wait a second', 'warn');

      const game = props(canvas, 'setData');
      if (!game && doneLocked()) return say('Click the canvas once, then press Draw', 'warn');

      const j = await buildJob();
      if (!j || !image) return;
      const steps = j.plan.steps;
      if (!steps.length) return say('Nothing to draw for that image', 'warn');

      const tn = turn;
      const ctx = game ? null : canvas.getContext('2d');
      stopFlag = false;
      paused = false;
      drawing = true;
      sentIds = [];
      sentCount = 0;
      lastError = '';
      setBusy('drawing');
      updateStats();
      const t0 = Date.now();
      let msg = '';
      log('start', { round: tn + 1, packets: steps.length, gap: state.gap + 'ms', mode: mode() });

      try {
        for (let i = 0; i < steps.length; i++) {
          if (stopFlag) {
            msg = 'Stopped';
            break;
          }
          while (paused && !stopFlag && turn === tn && canvas.isConnected && socket.readyState === 1) {
            await sleep(100);
          }
          if (stopFlag) {
            msg = 'Stopped';
            break;
          }
          if (turn !== tn || !canvas.isConnected) {
            msg = 'Round over';
            break;
          }
          if (socket.readyState !== 1) {
            msg = 'Lost connection';
            break;
          }
          const v = buildV(steps[i]);
          socket.send(C.makeFrame(prefix, tn, 1, v));
          sentIds.push(v[1]);
          sentCount++;
          if (game) game.setData(d => d.concat([v]));
          else if (ctx) paintStep(ctx, steps[i]);
          setBar(i + 1, steps.length, t0);
          await sleep(state.gap);
        }
      } catch (e) {
        lastError = String(e && e.message || e);
        msg = 'Error: ' + lastError;
        log('error', e);
      }

      drawing = paused = false;
      setBusy('idle');
      const secs = Math.max(1, Math.round((Date.now() - t0) / 1000));
      if (!msg) {
        say(`Done — ${steps.length} packets in ${secs}s`, 'ok');
        log('done', secs + 's');
      } else {
        say(msg, msg === 'Stopped' ? 'warn' : 'err');
        if (msg !== 'Stopped') lastError = msg;
      }
      updateStats();
      updateMeta();
    }

    function togglePause() {
      if (!drawing) return;
      paused = !paused;
      setBusy(paused ? 'paused' : 'drawing');
      say(paused ? 'Paused' : 'Resuming…', paused ? 'warn' : '');
    }

    function stopDraw() {
      if (!drawing) return;
      stopFlag = true;
      paused = false;
    }

    async function undo() {
      if (drawing || !sentIds.length) return;
      const canvas = gameCanvas();
      const game = canvas && props(canvas, 'setData');
      if (!game) return say("Can't undo here", 'warn');
      if (!socket || socket.readyState !== 1) return say('Not connected', 'warn');
      const tn = turn;
      setBusy('undo');
      while (sentIds.length) {
        if (turn !== tn || !canvas.isConnected || socket.readyState !== 1) break;
        const id = sentIds.pop();
        socket.send(C.makeFrame(prefix, tn, 2, id));
        game.setData(d => d.filter(x => x[1] !== id));
        say(`Undoing… ${sentIds.length} left`);
        await sleep(state.gap);
      }
      setBusy('idle');
      sentCount = Math.max(0, sentCount - 1);
      say('Undone', 'ok');
      updateStats();
    }

    /* ------------------------------------------------------------ *
     *  UI
     * ------------------------------------------------------------ */
    const CSS = `
#gpa-root{position:fixed;top:0;left:0;width:0;height:0;z-index:2147483000;font-family:Inter,-apple-system,'Segoe UI',Roboto,system-ui,sans-serif;--ac:#7c5cff;--ac2:#22d3ee}
#gpa-root *{box-sizing:border-box;margin:0;padding:0}
#gpa-root [hidden]{display:none!important}
.gpa-panel{position:fixed;top:64px;right:14px;width:318px;color:#e7eaf3;background:linear-gradient(168deg,rgba(26,28,42,.97),rgba(12,14,22,.97));border:1px solid rgba(255,255,255,.1);border-radius:18px;box-shadow:0 30px 70px -18px rgba(0,0,0,.75),0 0 0 .5px rgba(0,0,0,.4),inset 0 1px 0 rgba(255,255,255,.07);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);overflow:hidden;animation:gpa-in .38s cubic-bezier(.2,.9,.3,1.15)}
#gpa-root.gpa-moved .gpa-panel{right:auto}
@keyframes gpa-in{from{opacity:0;transform:translateY(-10px) scale(.96)}to{opacity:1;transform:none}}
.gpa-head{display:flex;align-items:center;gap:10px;padding:12px 12px 11px;background:linear-gradient(100deg,rgba(124,92,255,.22),rgba(34,211,238,.13) 70%,transparent);border-bottom:1px solid rgba(255,255,255,.08);cursor:move;user-select:none;touch-action:none}
.gpa-logo{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;font-size:16px;background:linear-gradient(135deg,#7c5cff,#22d3ee);box-shadow:0 6px 16px -6px rgba(124,92,255,.8);flex:none}
.gpa-brand{flex:1;min-width:0}
.gpa-name{font-size:13px;font-weight:800;letter-spacing:.2px;display:flex;align-items:center;gap:6px}
.gpa-ver{font-size:9px;font-weight:700;padding:1.5px 6px;border-radius:99px;background:rgba(255,255,255,.12);color:#c9d2ea;letter-spacing:.4px}
.gpa-sub{font-size:10px;color:#8f98b0;margin-top:1px;letter-spacing:.3px}
.gpa-x{width:26px;height:26px;border-radius:8px;border:0;background:rgba(255,255,255,.08);color:#aab3c9;font-size:15px;cursor:pointer;line-height:1;transition:.15s;flex:none}
.gpa-x:hover{background:rgba(255,255,255,.16);color:#fff}
.gpa-tabs{display:flex;gap:6px;padding:9px 12px 0}
.gpa-tab{flex:1;padding:7px 0;border:0;border-radius:10px;background:rgba(255,255,255,.05);color:#8f98b0;font-size:11.5px;font-weight:700;cursor:pointer;transition:.18s;font-family:inherit}
.gpa-tab:hover{color:#dfe5f4;background:rgba(255,255,255,.09)}
.gpa-tab.on{background:linear-gradient(180deg,rgba(124,92,255,.35),rgba(124,92,255,.18));color:#fff;box-shadow:inset 0 0 0 1px rgba(124,92,255,.45)}
.gpa-meta{display:flex;gap:6px;padding:8px 12px 0;font-size:10px;color:#8f98b0;align-items:center;flex-wrap:wrap}
.gpa-meta span{background:rgba(255,255,255,.06);padding:3px 7px;border-radius:99px;white-space:nowrap;font-variant-numeric:tabular-nums}
.gpa-pill{display:inline-flex;align-items:center;gap:5px}
.gpa-pill i{width:6px;height:6px;border-radius:50%;background:#64748b}
.gpa-pill.live i{background:#34d399;animation:gpa-pulse 1.6s infinite}
@keyframes gpa-pulse{0%{box-shadow:0 0 0 0 rgba(52,211,153,.45)}70%{box-shadow:0 0 0 6px rgba(52,211,153,0)}100%{box-shadow:0 0 0 0 rgba(52,211,153,0)}}
.gpa-pane{padding:10px 12px 4px;display:grid;gap:10px;align-content:start}
.gpa-prompt{display:flex;align-items:center;gap:8px;background:linear-gradient(90deg,rgba(255,194,38,.16),rgba(255,120,41,.1));border:1px solid rgba(255,194,38,.4);border-radius:12px;padding:7px 9px}
.gpa-prompt-t{flex:1;min-width:0;font-size:11.5px;font-weight:700;color:#ffd88a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gpa-prompt-t::before{content:'📝 ';font-weight:400}
.gpa-prompt-b{flex:none;border:0;border-radius:8px;background:linear-gradient(135deg,#7c5cff,#22d3ee);color:#fff;font-size:10.5px;font-weight:800;padding:5px 10px;cursor:pointer;font-family:inherit;box-shadow:0 4px 12px -4px rgba(124,92,255,.8);transition:.15s;white-space:nowrap}
.gpa-prompt-b:hover{filter:brightness(1.12);transform:translateY(-1px)}
.gpa-drop{position:relative;border:1.5px dashed rgba(255,255,255,.16);border-radius:14px;background:rgba(255,255,255,.03);padding:14px 12px;text-align:center;cursor:pointer;transition:.2s;overflow:hidden}
.gpa-drop:hover,.gpa-drop.over{border-color:rgba(34,211,238,.7);background:rgba(34,211,238,.07)}
.gpa-dropico{font-size:26px;filter:drop-shadow(0 4px 8px rgba(0,0,0,.4))}
.gpa-droptxt{font-size:11.5px;color:#9aa3ba;margin-top:6px}
.gpa-droptxt b{color:#e7eaf3}
.gpa-urlrow{margin-top:9px}
.gpa-urlrow input{width:100%;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.1);border-radius:9px;color:#e7eaf3;font-size:11px;padding:6px 9px;outline:none;font-family:inherit;transition:.15s}
.gpa-urlrow input:focus{border-color:rgba(124,92,255,.6);box-shadow:0 0 0 3px rgba(124,92,255,.18)}
.gpa-urlrow input::placeholder{color:#6b7490}
.gpa-thumb{width:100%;height:auto;border-radius:10px;image-rendering:pixelated;background:repeating-conic-gradient(#20242f 0 25%,#171a23 0 50%) 0 0/16px 16px;display:block}
.gpa-clear{position:absolute;top:6px;right:6px;width:22px;height:22px;border-radius:7px;border:0;background:rgba(0,0,0,.6);color:#cbd3e6;font-size:11px;cursor:pointer;z-index:2}
.gpa-clear:hover{background:#ef4444;color:#fff}
.gpa-row{display:grid;grid-template-columns:52px 1fr;gap:8px;align-items:center}
.gpa-lbl{font-size:10px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:#7e879e}
.gpa-seg{display:flex;gap:2px;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.06);border-radius:10px;padding:3px}
.gpa-seg button{flex:1;border:0;background:transparent;color:#8f98b0;font-size:11px;font-weight:700;padding:5px 0;border-radius:7px;cursor:pointer;font-family:inherit;transition:.15s}
.gpa-seg button:hover{color:#dfe5f4}
.gpa-seg button.on{background:linear-gradient(180deg,#7c5cff,#5b4ae0);color:#fff;box-shadow:0 4px 10px -4px rgba(124,92,255,.9)}
.gpa-row input[type=range]{width:100%;accent-color:#7c5cff;height:22px;cursor:pointer;background:transparent}
.gpa-val{font-size:10.5px;font-weight:700;color:#a5aec4;text-align:right;min-width:44px;font-variant-numeric:tabular-nums}
.gpa-toggles{display:flex;gap:8px;flex-wrap:wrap}
.gpa-sw{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:#9aa3ba;cursor:pointer;user-select:none;background:rgba(255,255,255,.05);padding:5px 9px;border-radius:99px;border:1px solid rgba(255,255,255,.06);transition:.15s}
.gpa-sw:hover{color:#dfe5f4}
.gpa-sw input{display:none}
.gpa-sw i{width:24px;height:14px;border-radius:99px;background:rgba(255,255,255,.14);position:relative;transition:.18s;flex:none}
.gpa-sw i::after{content:'';position:absolute;top:2px;left:2px;width:10px;height:10px;border-radius:50%;background:#cbd3e6;transition:.18s}
.gpa-sw input:checked+i{background:linear-gradient(90deg,#7c5cff,#22d3ee)}
.gpa-sw input:checked+i::after{left:12px;background:#fff}
.gpa-chips{display:flex;gap:6px;flex-wrap:wrap}
.gpa-chip{font-size:10.5px;font-weight:600;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.05);color:#a9b2c8;padding:4px 8px;border-radius:99px;font-variant-numeric:tabular-nums}
.gpa-chip b{color:#eef1f8;font-weight:800}
.gpa-prog{position:relative;height:17px;border-radius:99px;background:rgba(0,0,0,.45);overflow:hidden;border:1px solid rgba(255,255,255,.06)}
.gpa-prog i{position:absolute;left:0;top:0;bottom:0;width:0%;background:linear-gradient(90deg,#7c5cff,#22d3ee);border-radius:99px;transition:width .25s ease}
.gpa-prog i::after{content:'';position:absolute;inset:0;background:linear-gradient(110deg,transparent 30%,rgba(255,255,255,.35) 50%,transparent 70%);background-size:200% 100%;animation:gpa-shine 1.4s linear infinite}
@keyframes gpa-shine{from{background-position:200% 0}to{background-position:-200% 0}}
.gpa-prog span{position:absolute;inset:0;display:grid;place-items:center;font-size:9.5px;font-weight:800;letter-spacing:.4px;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.6);font-variant-numeric:tabular-nums}
.gpa-actions{display:grid;grid-template-columns:1fr 44px 44px;gap:8px}
.gpa-actions.two{grid-template-columns:1fr 1fr}
.gpa-btn{border:0;border-radius:11px;background:rgba(255,255,255,.08);color:#d6dcef;font-size:12.5px;font-weight:700;padding:9px 6px;cursor:pointer;font-family:inherit;transition:.15s;white-space:nowrap}
.gpa-btn:hover:not(:disabled){background:rgba(255,255,255,.15);transform:translateY(-1px)}
.gpa-btn:active:not(:disabled){transform:translateY(0) scale(.98)}
.gpa-btn:disabled{opacity:.4;cursor:default}
.gpa-btn.pri{background:linear-gradient(135deg,#7c5cff,#4f7cff);color:#fff;box-shadow:0 8px 22px -8px rgba(124,92,255,.95);font-size:13px}
.gpa-btn.pri:hover:not(:disabled){filter:brightness(1.12)}
.gpa-btn.pri.pause{background:linear-gradient(135deg,#f59e0b,#ef4444);box-shadow:0 8px 22px -8px rgba(245,158,11,.9)}
.gpa-status{font-size:11.5px;color:#98a1b6;min-height:15px;text-align:center;line-height:1.45}
.gpa-status.ok{color:#34d399}.gpa-status.err{color:#f87171}.gpa-status.warn{color:#fbbf24}
.gpa-foot{font-size:9.5px;color:#5e677e;text-align:center;padding:8px 0 10px;border-top:1px solid rgba(255,255,255,.05);margin-top:2px;letter-spacing:.2px}
.gpa-props{display:grid;gap:4px;background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.06);border-radius:12px;padding:9px 10px}
.gpa-p{display:flex;justify-content:space-between;gap:10px;font-size:11px;align-items:baseline}
.gpa-p span{color:#7e879e;flex:none}
.gpa-p b{font-family:ui-monospace,'Cascadia Mono',Menlo,monospace;font-weight:600;color:#cbd3e6;text-align:right;word-break:break-all;font-size:10.5px}
.gpa-p b.good{color:#34d399}.gpa-p b.bad{color:#f87171}.gpa-p b.warnv{color:#fbbf24}
.gpa-frames{display:grid;gap:3px;max-height:118px;overflow:auto;background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.06);border-radius:12px;padding:8px 10px;font-family:ui-monospace,Menlo,monospace;font-size:10px;color:#8f98b0}
.gpa-frames div{display:flex;gap:8px;white-space:nowrap}
.gpa-frames .up{color:#7dd3fc}.gpa-frames .dn{color:#c4b5fd}
.gpa-frames .none{color:#5e677e;justify-content:center}
.gpa-fab{position:fixed;right:16px;bottom:16px;display:inline-flex;align-items:center;justify-content:center;width:50px;height:50px;border-radius:50%;border:1px solid rgba(255,255,255,.2);background:linear-gradient(135deg,#7c5cff,#22d3ee);font-size:22px;cursor:pointer;box-shadow:0 14px 34px -10px rgba(124,92,255,.9);animation:gpa-in .3s;transition:.18s;z-index:2147483001}
.gpa-fab:hover{transform:scale(1.08) rotate(8deg)}
#gpa-root.gpa-busy .gpa-drop,#gpa-root.gpa-busy .gpa-row,#gpa-root.gpa-busy .gpa-toggles{pointer-events:none;opacity:.55}
#gpa-root.gpa-hide .gpa-panel{display:none}
`;

    const HTML = `
<div class="gpa-panel" id="gpa-panel">
  <div class="gpa-head" id="gpa-head">
    <div class="gpa-logo">🎨</div>
    <div class="gpa-brand">
      <div class="gpa-name">Gartic AutoDraw <span class="gpa-ver">v1.1</span></div>
      <div class="gpa-sub">image → canvas · prompt → picture · live inspect</div>
    </div>
    <button class="gpa-x" id="gpa-min" title="Hide (Ctrl+Shift+D)">–</button>
  </div>
  <div class="gpa-tabs">
    <button class="gpa-tab on" data-pane="draw">✏️ Draw</button>
    <button class="gpa-tab" data-pane="inspect">🔎 Inspect</button>
  </div>
  <div class="gpa-meta">
    <span id="m-round">Round —</span>
    <span id="m-time">⏱ —</span>
    <span class="gpa-pill" id="m-sock"><i></i>offline</span>
  </div>
  <div class="gpa-pane" data-pane="draw">
    <div class="gpa-prompt" id="gpa-prompt" hidden>
      <span class="gpa-prompt-t" id="gpa-prompttext"></span>
      <button class="gpa-prompt-b" id="gpa-promptfind" title="Find a picture for this prompt and draw it">🔍 Find</button>
    </div>
    <div class="gpa-drop" id="gpa-drop">
      <canvas class="gpa-thumb" id="thumb" hidden></canvas>
      <div id="dropempty">
        <div class="gpa-dropico">🖼️</div>
        <div class="gpa-droptxt"><b>Drop / paste / click</b> an image</div>
        <div class="gpa-urlrow"><input id="gpa-url" placeholder="…or paste a link, press ⏎" /></div>
      </div>
      <button class="gpa-clear" id="gpa-clear" hidden title="Remove image">✕</button>
    </div>
    <input type="file" id="gpa-file" accept="image/*" hidden />
    <div class="gpa-row"><span class="gpa-lbl">Detail</span>
      <div class="gpa-seg" data-opt="detail">
        <button data-v="bold">Bold</button><button data-v="classic">Classic</button><button data-v="fine">Fine</button><button data-v="ultra">Ultra</button>
      </div>
    </div>
    <div class="gpa-row"><span class="gpa-lbl">Colors</span>
      <div class="gpa-seg" data-opt="colors">
        <button data-v="game">Game</button><button data-v="16">16</button><button data-v="32">32</button><button data-v="64">64</button>
      </div>
    </div>
    <div class="gpa-row"><span class="gpa-lbl">Fit</span>
      <div class="gpa-seg" data-opt="fit">
        <button data-v="fit">Fit</button><button data-v="fill">Fill</button><button data-v="stretch">Stretch</button>
      </div>
    </div>
    <div class="gpa-row"><span class="gpa-lbl">Speed</span>
      <input type="range" id="gpa-gap" min="125" max="400" step="25" />
      <span class="gpa-val" id="gpa-gapv">—</span>
    </div>
    <div class="gpa-toggles">
      <label class="gpa-sw"><input type="checkbox" id="gpa-despeckle" /><i></i>Clean pixels</label>
      <label class="gpa-sw"><input type="checkbox" id="gpa-auto" /><i></i>Auto each round</label>
      <label class="gpa-sw"><input type="checkbox" id="gpa-promptauto" /><i></i>Prompt → image</label>
    </div>
    <div class="gpa-chips">
      <span class="gpa-chip" id="c-colors">🎨 —</span>
      <span class="gpa-chip" id="c-packets">📦 —</span>
      <span class="gpa-chip" id="c-eta">ETA —</span>
    </div>
    <div class="gpa-prog"><i id="gpa-bar"></i><span id="gpa-pct"></span></div>
    <div class="gpa-actions">
      <button class="gpa-btn pri" id="gpa-start">▶ Draw</button>
      <button class="gpa-btn" id="gpa-stop" disabled title="Stop">■</button>
      <button class="gpa-btn" id="gpa-undo" disabled title="Undo this turn">↩</button>
    </div>
    <div class="gpa-status" id="gpa-status">Drop an image to begin</div>
  </div>
  <div class="gpa-pane" data-pane="inspect" hidden>
    <div class="gpa-props">
      <div class="gpa-p"><span>Socket</span><b id="p-sock">—</b></div>
      <div class="gpa-p"><span>Channel</span><b id="p-ch">—</b></div>
      <div class="gpa-p"><span>Round</span><b id="p-turn">—</b></div>
      <div class="gpa-p"><span>Strokes</span><b id="p-sent">—</b></div>
      <div class="gpa-p"><span>Canvas</span><b id="p-canvas">—</b></div>
      <div class="gpa-p"><span>React setData</span><b id="p-react">—</b></div>
      <div class="gpa-p"><span>Fill tool</span><b id="p-fill">—</b></div>
      <div class="gpa-p"><span>Time left</span><b id="p-time">—</b></div>
      <div class="gpa-p"><span>Last error</span><b id="p-err">—</b></div>
    </div>
    <div class="gpa-frames" id="gpa-frames"><div class="none">no frames seen yet</div></div>
    <div class="gpa-actions two">
      <button class="gpa-btn" id="gpa-copy">📋 Copy report</button>
      <button class="gpa-btn" id="gpa-rescan">🔍 Re-scan</button>
    </div>
  </div>
  <div class="gpa-foot">Unofficial · not affiliated with Gartic Phone</div>
</div>
<button class="gpa-fab" id="gpa-fab" hidden title="Show panel (Ctrl+Shift+D)">🎨</button>
`;

    let curPane = 'draw';

    function say(msg, kind) {
      const el = $('gpa-status');
      if (!el) return;
      el.textContent = msg;
      el.className = 'gpa-status' + (kind ? ' ' + kind : '');
    }

    function setBar(done, total, t0) {
      const bar = $('gpa-bar');
      const pct = $('gpa-pct');
      if (!bar) return;
      const p = total ? Math.round((done / total) * 100) : 0;
      bar.style.width = p + '%';
      pct.textContent = total ? p + '%' : '';
      if (total) {
        const eta = Math.round(((total - done) * state.gap) / 1000);
        const chip = $('c-eta');
        if (chip) chip.innerHTML = 'ETA <b>~' + eta + 's</b>';
      }
    }

    // states: 'idle' | 'drawing' | 'paused' | 'undo'
    function setBusy(s) {
      const root = $('gpa-root');
      const start = $('gpa-start');
      const stop = $('gpa-stop');
      const undoBtn = $('gpa-undo');
      if (!root) return;
      const active = s === 'drawing' || s === 'paused';
      root.classList.toggle('gpa-busy', active);
      start.classList.toggle('pause', active);
      start.textContent =
        s === 'drawing' ? '⏸ Pause' : s === 'paused' ? '▶ Resume' : s === 'undo' ? '…' : '▶ Draw';
      stop.disabled = !active;
      undoBtn.disabled = !(s === 'idle' && sentIds.length > 0);
    }

    function updateStats() {
      const colors = $('c-colors');
      const packets = $('c-packets');
      const eta = $('c-eta');
      if (!colors) return;
      if (!job) {
        colors.innerHTML = '🎨 —';
        packets.innerHTML = '📦 —';
        eta.innerHTML = 'ETA —';
        return;
      }
      const s = job.plan.stats;
      colors.innerHTML = '🎨 <b>' + s.colorsUsed + '</b> colors';
      packets.innerHTML = '📦 <b>' + s.packets + '</b> pkt';
      eta.innerHTML = 'ETA <b>~' + Math.round((s.packets * state.gap) / 1000) + 's</b>';
    }

    function fmtSecs(ms) {
      const s = Math.ceil(ms / 1000);
      return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's';
    }

    function updateMeta() {
      const round = $('m-round');
      const time = $('m-time');
      const sock = $('m-sock');
      if (!round) return;
      // Turn straight from the game's React state — the round is known even
      // before any WebSocket frame arrives (console paste on a live room).
      const bs = bgState();
      if (bs && typeof bs.turnNum === 'number') noteTurn(bs.turnNum);
      round.textContent = seenTurn ? 'Round ' + (turn + 1) : 'Round —';
      const tl = timeLeft();
      time.textContent = tl > 0 ? '⏱ ' + fmtSecs(tl) : '⏱ —';
      const live = !!socket && socket.readyState === 1;
      sock.className = 'gpa-pill' + (live ? ' live' : '');
      sock.innerHTML = '<i></i>' + (live ? 'live' : 'offline');
      if (drawing) {
        const chip = $('c-eta');
        if (chip && job) {
          const left = Math.max(0, job.plan.stats.packets - sentCount);
          chip.innerHTML = 'ETA <b>~' + Math.round((left * state.gap) / 1000) + 's</b>';
        }
      }
      // The prompt banner: show whatever sentence the game handed us.
      const pbox = $('gpa-prompt');
      if (pbox) {
        const p = currentPrompt();
        const show = !!p;
        if (pbox.hidden === show) pbox.hidden = !show;
        const pt = $('gpa-prompttext');
        if (pt && p && pt.textContent !== p) pt.textContent = p;
      }
      if (curPane === 'inspect') updateInspect();
    }

    function updateInspect() {
      const set = (id, text, cls) => {
        const el = $(id);
        if (!el) return;
        el.textContent = text;
        el.className = cls || '';
      };
      const live = !!socket && socket.readyState === 1;
      set('p-sock', socket ? SOCK_STATES[socket.readyState] : 'not seen', live ? 'good' : 'bad');
      set('p-ch', prefix);
      set('p-turn', seenTurn ? turn + '  (round ' + (turn + 1) + ')' : 'unknown', seenTurn ? '' : 'warnv');
      set('p-sent', sentCount + ' sent · ' + sentIds.length + ' undoable');
      const c = gameCanvas();
      set('p-canvas', c ? c.width + '×' + c.height : 'not found', c ? 'good' : 'bad');
      set('p-react', c && props(c, 'setData') ? 'available' : 'missing', c && props(c, 'setData') ? 'good' : 'warnv');
      const pen = penOnly();
      set('p-fill', pen ? 'no — line mode' : 'yes — tool 8', pen ? 'warnv' : 'good');
      const tl = timeLeft();
      set('p-time', tl > 0 ? fmtSecs(tl) : '—');
      set('p-err', lastError || '—', lastError ? 'bad' : '');

      const box = $('gpa-frames');
      if (box) {
        if (!frames.length) {
          box.innerHTML = '<div class="none">no frames seen yet</div>';
        } else {
          box.innerHTML = frames
            .slice(-7)
            .reverse()
            .map(f => {
              const arrow = f.dir === 'up' ? '↑' : '↓';
              const bits = ['ch' + f.ch, 'ev' + f.type];
              if (f.t !== null) bits.push('t' + f.t);
              if (f.d !== null) bits.push('d' + f.d);
              if (f.tool !== null && f.tool !== undefined) bits.push('tool' + f.tool);
              bits.push((f.n / 1024).toFixed(1) + 'k');
              return '<div class="' + (f.dir === 'up' ? 'up' : 'dn') + '"><span>' + arrow + '</span><span>' +
                bits.join(' · ') + '</span></div>';
            })
            .join('');
        }
      }
    }

    const SOCK_STATES = ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'];

    function report() {
      const c = gameCanvas();
      return {
        when: new Date().toISOString(),
        url: location.href,
        socket: socket ? SOCK_STATES[socket.readyState] : null,
        prefix,
        turn: seenTurn ? turn : null,
        canvas: c ? { w: c.width, h: c.height, css: [c.clientWidth, c.clientHeight] } : null,
        reactSetData: !!(c && props(c, 'setData')),
        fillTool: !penOnly(),
        timeLeftMs: Math.round(timeLeft()),
        sent: sentCount,
        undoable: sentIds.length,
        lastError: lastError || null,
        plan: job ? job.plan.stats : null,
        settings: state,
        frames: frames.slice(-10)
      };
    }

    function clearImage() {
      image = null;
      picId++;
      invalidate();
      const t = $('thumb');
      const empty = $('dropempty');
      const clear = $('gpa-clear');
      if (t) {
        t.hidden = true;
        t.width = t.height = 0;
      }
      if (empty) empty.hidden = false;
      if (clear) clear.hidden = true;
      setBar(0, 0, 0);
      say('Drop an image to begin');
      updateStats();
    }

    function syncControls() {
      document.querySelectorAll('#gpa-root .gpa-seg').forEach(seg => {
        const opt = seg.dataset.opt;
        seg.querySelectorAll('button').forEach(b => {
          b.classList.toggle('on', String(state[opt]) === b.dataset.v);
        });
      });
      const gap = $('gpa-gap');
      if (gap) gap.value = state.gap;
      const gapv = $('gpa-gapv');
      if (gapv) gapv.textContent = (1000 / state.gap).toFixed(1) + '/s';
      const d = $('gpa-despeckle');
      if (d) d.checked = !!state.despeckle;
      const a = $('gpa-auto');
      if (a) a.checked = !!state.auto;
      const pa = $('gpa-promptauto');
      if (pa) pa.checked = !!state.promptAuto;
    }

    let metaTimer = null;
    function mount() {
      if (!$('gpa-style')) {
        const style = document.createElement('style');
        style.id = 'gpa-style';
        style.textContent = CSS;
        document.documentElement.appendChild(style);
      }
      if ($('gpa-root')) return; // panel + wiring intact

      const root = document.createElement('div');
      root.id = 'gpa-root';
      root.innerHTML = HTML;
      document.documentElement.appendChild(root);

      if (state.min) {
        root.classList.add('gpa-hide');
        $('gpa-fab').hidden = false;
      }
      if (state.pos) {
        root.classList.add('gpa-moved');
        const p = $('gpa-panel');
        p.style.left = state.pos.left + 'px';
        p.style.top = state.pos.top + 'px';
      }
      syncControls();
      wire();
      if (metaTimer) clearInterval(metaTimer);
      metaTimer = setInterval(updateMeta, 400);
      if (!image) say('Drop an image to begin');
    }

    function setPane(name) {
      curPane = name;
      document.querySelectorAll('#gpa-root .gpa-tab').forEach(t =>
        t.classList.toggle('on', t.dataset.pane === name)
      );
      document.querySelectorAll('#gpa-root .gpa-pane').forEach(p => {
        p.hidden = p.dataset.pane !== name;
      });
      if (name === 'inspect') updateInspect();
    }

    function togglePanel(force) {
      const root = $('gpa-root');
      if (!root) return;
      const hide = force !== undefined ? force : !root.classList.contains('gpa-hide');
      root.classList.toggle('gpa-hide', hide);
      $('gpa-fab').hidden = !hide;
      state.min = hide;
      save();
    }

    function wire() {
      // Tabs
      document.querySelectorAll('#gpa-root .gpa-tab').forEach(t =>
        t.addEventListener('click', () => setPane(t.dataset.pane))
      );

      // Segmented controls
      document.querySelectorAll('#gpa-root .gpa-seg').forEach(seg => {
        seg.addEventListener('click', e => {
          const b = e.target.closest('button');
          if (!b || drawing) return;
          state[seg.dataset.opt] = b.dataset.v;
          save();
          syncControls();
          invalidate();
          renderPreview();
        });
      });

      // Speed
      const gap = $('gpa-gap');
      gap.addEventListener('input', () => {
        state.gap = Number(gap.value);
        $('gpa-gapv').textContent = (1000 / state.gap).toFixed(1) + '/s';
        save();
        updateStats();
      });

      // Toggles
      $('gpa-despeckle').addEventListener('change', e => {
        state.despeckle = e.target.checked;
        save();
        invalidate();
        renderPreview();
      });
      $('gpa-auto').addEventListener('change', e => {
        state.auto = e.target.checked;
        save();
      });
      $('gpa-promptauto').addEventListener('change', e => {
        state.promptAuto = e.target.checked;
        save();
        if (state.promptAuto) say('Prompt → image on — I’ll fetch a picture each round', 'ok');
      });
      $('gpa-promptfind').addEventListener('click', () => findPromptImage(true));

      // Drop zone
      const drop = $('gpa-drop');
      const file = $('gpa-file');
      drop.addEventListener('click', e => {
        if (e.target.closest('input') || e.target.closest('button')) return;
        file.click();
      });
      file.addEventListener('change', () => {
        loadFile(file.files[0]);
        file.value = '';
      });
      $('gpa-clear').addEventListener('click', e => {
        e.stopPropagation();
        clearImage();
      });
      const url = $('gpa-url');
      url.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Enter' && url.value.trim()) {
          const v = url.value.trim();
          url.value = '';
          setImage(v, v.split('/').pop().slice(0, 24) || 'link');
        }
      });
      url.addEventListener('click', e => e.stopPropagation());

      window.addEventListener('dragover', e => {
        e.preventDefault();
        drop.classList.add('over');
      });
      window.addEventListener('dragleave', e => {
        if (!e.relatedTarget) drop.classList.remove('over');
      });
      window.addEventListener('drop', e => {
        e.preventDefault();
        drop.classList.remove('over');
        const dt = e.dataTransfer;
        if (!dt) return;
        const f = dt.files && dt.files[0];
        if (f) return loadFile(f);
        const t = dt.getData('text/uri-list') || dt.getData('text/plain');
        if (t && /^https?:\/\/\S+$/i.test(t.trim())) setImage(t.trim(), 'link');
      });
      document.addEventListener('paste', e => {
        const items = e.clipboardData && e.clipboardData.items;
        if (!items) return;
        for (const it of items) {
          if (it.type && it.type.startsWith('image/')) {
            const f = it.getAsFile();
            if (f) loadFile(f);
            return;
          }
        }
      });

      // Buttons
      $('gpa-start').addEventListener('click', () => (drawing ? togglePause() : start()));
      $('gpa-stop').addEventListener('click', stopDraw);
      $('gpa-undo').addEventListener('click', undo);
      $('gpa-copy').addEventListener('click', async () => {
        const text = JSON.stringify(report(), null, 2);
        try {
          await navigator.clipboard.writeText(text);
          say('Report copied to clipboard', 'ok');
        } catch (e) {
          console.log('[GPA] report', text);
          say('Clipboard blocked — report printed to console', 'warn');
        }
      });
      $('gpa-rescan').addEventListener('click', () => {
        invalidate();
        renderPreview();
        updateInspect();
        say('Re-scanned the page', 'ok');
      });

      // Minimize / FAB / hotkey
      $('gpa-min').addEventListener('click', () => togglePanel(true));
      $('gpa-fab').addEventListener('click', () => togglePanel(false));
      window.addEventListener('keydown', e => {
        if (e.ctrlKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
          e.preventDefault();
          togglePanel();
        }
      });

      // Drag by header
      const head = $('gpa-head');
      const panel = $('gpa-panel');
      let drag = null;
      head.addEventListener('pointerdown', e => {
        if (e.target.closest('button')) return;
        const r = panel.getBoundingClientRect();
        drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
        root0().classList.add('gpa-moved');
        panel.style.left = r.left + 'px';
        panel.style.top = r.top + 'px';
        head.setPointerCapture(e.pointerId);
      });
      head.addEventListener('pointermove', e => {
        if (!drag) return;
        const w = panel.offsetWidth;
        const x = Math.min(Math.max(0, e.clientX - drag.dx), window.innerWidth - w);
        const y = Math.min(Math.max(0, e.clientY - drag.dy), window.innerHeight - 40);
        panel.style.left = x + 'px';
        panel.style.top = y + 'px';
      });
      head.addEventListener('pointerup', e => {
        if (!drag) return;
        drag = null;
        state.pos = { left: parseInt(panel.style.left, 10), top: parseInt(panel.style.top, 10) };
        save();
      });
      function root0() {
        return $('gpa-root');
      }
    }

    /* ------------------------------------------------------------ *
     *  Boot
     * ------------------------------------------------------------ */
    mount();
    log('ready — panel mounted (Ctrl+Shift+D to toggle)');
    // If the game's own rerenders ever wipe our DOM, put the panel straight back.
    setInterval(() => {
      if (!$('gpa-root') || !$('gpa-style')) {
        mount();
        setBusy(drawing ? (paused ? 'paused' : 'drawing') : 'idle');
        log('panel re-mounted after DOM wipe');
      }
    }, 3000);
  }

  /* ---------------------------------------------------------------- *
   *  Inject into the page before the game builds its socket.
   * ---------------------------------------------------------------- */
  const src = '(' + autodraw.toString() + ')(' + makeCore.toString() + ')';
  function inject() {
    const el = document.createElement('script');
    el.textContent = src;
    (document.documentElement || document).appendChild(el);
    el.remove();
  }
  if (document.documentElement) {
    inject();
  } else {
    new MutationObserver((_, obs) => {
      if (document.documentElement) {
        obs.disconnect();
        inject();
      }
    }).observe(document, { childList: true });
  }
}
