/* Test-suite for the pure core of GarticAutoDraw.user.js — run with: node tests/core.test.js */
'use strict';
const path = require('path');
const C = require(path.join(__dirname, '..', 'GarticAutoDraw.user.js'));

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (e) {
    failed++;
    console.error('FAIL  ' + name);
    console.error('      ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n      ') : e));
  }
}
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg || 'assertion failed');
};

/* ------------------------------------------------------------------ */
console.log('\n— palette & colors —');

test('game palette has 18 valid hex colors', () => {
  assert(C.GAME_COLORS.length === 18);
  for (const h of C.GAME_COLORS) assert(/^#[0-9A-F]{6}$/.test(h), h);
});

test('rgb/toHex round-trip', () => {
  for (const h of C.GAME_COLORS) assert(C.toHex(C.rgb(h)) === h);
});

test('nearest() picks the exact color on a perfect match', () => {
  const pal = C.GAME_COLORS.map(C.rgb);
  for (let i = 0; i < pal.length; i++) {
    assert(C.nearest(pal, pal[i][0], pal[i][1], pal[i][2]) === i, 'color ' + i);
  }
});

test('nearest() maps plain white to the white palette entry', () => {
  const pal = C.GAME_COLORS.map(C.rgb);
  const i = C.nearest(pal, 255, 255, 255);
  assert(C.GAME_COLORS[i] === '#FFFFFF');
});

test('medianCut returns ≤ n in-range colors', () => {
  const w = 64, h = 64;
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    px[i * 4] = (i * 7) % 256;
    px[i * 4 + 1] = (i * 13) % 256;
    px[i * 4 + 2] = (i * 29) % 256;
    px[i * 4 + 3] = 255;
  }
  const colors = C.medianCut(px, 16);
  assert(colors.length >= 2 && colors.length <= 16, 'got ' + colors.length);
  for (const c of colors) {
    assert(c.length === 3);
    for (const v of c) assert(Number.isInteger(v) && v >= 0 && v <= 255);
  }
});

test('medianCut on a flat image terminates', () => {
  const px = new Uint8ClampedArray(100 * 4).fill(200);
  for (let i = 3; i < px.length; i += 4) px[i] = 255;
  const colors = C.medianCut(px, 32);
  assert(colors.length >= 1 && colors.length <= 32);
});

test('despeckle recolors an isolated pixel', () => {
  const cols = 5, rows = 5;
  const grid = new Int32Array(cols * rows); // all 0
  grid[2 * cols + 2] = 1; // lone 1 in the middle
  const out = C.despeckle(grid, cols, rows);
  assert(out[2 * cols + 2] === 0, 'center should become 0');
  assert(out[0] === 0);
});

/* ------------------------------------------------------------------ */
console.log('\n— geometry —');

test('fitRect: fit contains the image, fill covers it, stretch fills the box', () => {
  const fit = C.fitRect(200, 100, 100, 100, 'fit');
  assert(fit.dw === 100 && fit.dh === 50 && fit.dx === 0 && fit.dy === 25, JSON.stringify(fit));
  const fill = C.fitRect(200, 100, 100, 100, 'fill');
  assert(fill.dw === 200 && fill.dh === 100 && fill.dx === -50 && fill.dy === 0, JSON.stringify(fill));
  const st = C.fitRect(200, 100, 100, 100, 'stretch');
  assert(st.dw === 100 && st.dh === 100 && st.dx === 0 && st.dy === 0);
});

/* ------------------------------------------------------------------ */
console.log('\n— packets —');

test('buildFillV shape', () => {
  const v = C.buildFillV('#FF0013', 123456, [0, 0, 10, 10, 0]);
  assert(v[0] === 8 && v[1] === 123456 && v[2][0] === '#FF0013' && v[2][1] === 10);
  assert(v.length === 3 + 5);
});

test('buildStrokeV encodes deltas from the previous point', () => {
  const v = C.buildStrokeV('#0050CD', 42, 8, [10, 10, 20, 10, 20, 30]);
  assert(v[0] === 1 && v[1] === 42);
  assert(v[3] === 10 && v[4] === 10, 'start point stays absolute');
  assert(v[5] === 10 && v[6] === 0, 'delta to (20,10)');
  assert(v[7] === 0 && v[8] === 20, 'delta to (20,30)');
});

test('makeFrame produces a parseable 42[...] frame', () => {
  const v = C.buildFillV('#FFFFFF', 7, [1, 2, 3, 4, 0]);
  const frame = C.makeFrame('42[2,7,', 3, 1, v);
  assert(frame.startsWith('42[2,7,{') && frame.endsWith(']'));
  const obj = JSON.parse(frame.slice('42[2,7,'.length, -1));
  assert(obj.t === 3 && obj.d === 1 && Array.isArray(obj.v) && obj.v[1] === 7);
});

/* ------------------------------------------------------------------ */
console.log('\n— prompt & image search —');

test('promptOf trims the sentence from bgMode state', () => {
  assert(C.promptOf({ previous: { data: '  a cat wearing a hat  ' } }) === 'a cat wearing a hat');
});

test('promptOf tolerates missing or odd state', () => {
  assert(C.promptOf(null) === '');
  assert(C.promptOf({}) === '');
  assert(C.promptOf({ previous: {} }) === '');
  assert(C.promptOf({ previous: { data: 42 } }) === '');
  assert(C.promptOf({ previous: { data: '   ' } }) === '');
});

test('openverseUrl builds the documented search URL', () => {
  const u = C.openverseUrl('red fox?');
  assert(
    u === 'https://api.openverse.org/v1/images/?q=red%20fox%3F&page=1&page_size=8&mature=false',
    u
  );
  assert(C.openverseUrl('cat', 3).includes('&page=3'));
});

test('searchResults picks thumbnail or url and skips junk', () => {
  const json = {
    results: [
      { thumbnail: 'https://x/t.jpg', url: 'https://x/f.jpg', title: 'A' },
      { url: 'https://y/f.jpg' },
      { thumbnail: 'not-a-url' },
      { title: 'no image at all' },
      null
    ]
  };
  const out = C.searchResults(json);
  assert(out.length === 2, 'got ' + out.length);
  assert(out[0].src === 'https://x/t.jpg' && out[0].title === 'A');
  assert(out[1].src === 'https://y/f.jpg');
  assert(C.searchResults({}).length === 0);
  assert(C.searchResults(null).length === 0);
});

/* ------------------------------------------------------------------ */
console.log('\n— fill engine —');

function syntheticImage(cols, rows, paint) {
  const px = new Uint8ClampedArray(cols * rows * 4);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const [r, g, b] = paint(x, y);
      const o = (y * cols + x) * 4;
      px[o] = r;
      px[o + 1] = g;
      px[o + 2] = b;
      px[o + 3] = 255;
    }
  }
  return px;
}

function checkSteps(plan) {
  const { steps, palette, grid, X, Y, W, H, cols, rows } = plan;
  assert(steps.length > 0, 'plan produced no steps');
  const paletteInts = new Set(palette.map(C.colorInt));
  for (const s of steps) {
    assert(/^#[0-9A-F]{6}$/.test(s.hex), 'bad hex ' + s.hex);
    assert(paletteInts.has(C.colorInt(C.rgb(s.hex))), hexNotInPalette(s.hex));
    const r = s.rects;
    assert(r.length >= 5 && r.length % 5 === 0, 'rect list length ' + r.length);
    // parent indices: root points at itself (0), every other parent is an earlier rect
    for (let i = 0; i < r.length / 5; i++) {
      const p = r[i * 5 + 4];
      assert(Number.isInteger(p) && p % 5 === 0, 'parent not a multiple of 5: ' + p);
      const pi = p / 5;
      assert(pi >= 0 && pi < r.length / 5, 'parent out of range');
      if (i > 0) assert(pi < i, 'parent must come before child (i=' + i + ', parent=' + pi + ')');
      if (i === 0) assert(p === 0, 'root parent must be 0');
      // geometry: child touches parent along an edge with a positive overlap
      if (i > 0) {
        const [cx, cy, cw, ch] = [r[i * 5], r[i * 5 + 1], r[i * 5 + 2], r[i * 5 + 3]];
        const [px_, py_, pw, ph] = [r[pi * 5], r[pi * 5 + 1], r[pi * 5 + 2], r[pi * 5 + 3]];
        const touchV = (cy === py_ + ph || py_ === cy + ch) && cx < px_ + pw && px_ < cx + cw;
        const touchH = (cx === px_ + pw || px_ === cx + cw) && cy < py_ + ph && py_ < cy + ch;
        assert(touchV || touchH, `child ${JSON.stringify([cx, cy, cw, ch])} does not touch parent ${JSON.stringify([px_, py_, pw, ph])}`);
      }
      // inside the canvas
      assert(r[i * 5] >= 0 && r[i * 5 + 1] >= 0, 'rect outside canvas');
      assert(r[i * 5] + r[i * 5 + 2] <= W && r[i * 5 + 1] + r[i * 5 + 3] <= H, 'rect overflows canvas');
    }
  }
  // the simulated painting must reproduce the quantized image exactly
  const buf = C.simulate(steps, W, H);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const expect = C.colorInt(palette[grid[y * cols + x]]);
      const got = buf[Y(y) * W + X(x)];
      assert(got === expect, `pixel (${x},${y}) painted ${got}, expected ${expect}`);
    }
  }
  const chars = JSON.stringify(steps).length;
  assert(chars < C.MAX_CHARS, 'plan too large: ' + chars + ' chars');
  function hexNotInPalette(h) {
    return h + ' not in palette';
  }
}

test('simple image: white bg + red block + blue stripe → exact round-trip', () => {
  const cols = 48, rows = 36;
  const cell = 4;
  const W = cols * cell, H = rows * cell;
  const px = syntheticImage(cols, rows, (x, y) => {
    if (x >= 8 && x < 24 && y >= 6 && y < 20) return [255, 0, 0];
    if (y >= 24 && y < 30) return [0, 80, 205];
    return [255, 255, 255];
  });
  const plan = C.planFromRGBA(px, cols, rows, { W, H, colors: 'game', despeckle: false });
  checkSteps(plan);
  assert(plan.stats.colorsUsed === 3, 'used ' + plan.stats.colorsUsed + ' colors');
});

test('odd canvas size (non-integer cell mapping) still round-trips', () => {
  const cols = 53, rows = 41;
  const W = 1517, H = 847; // deliberately not a multiple of cols/rows
  const px = syntheticImage(cols, rows, (x, y) => {
    const d = Math.hypot(x - 26, y - 20);
    if (d < 10) return [255, 120, 41];
    if (d < 14) return [0, 0, 0];
    return [255, 255, 255];
  });
  const plan = C.planFromRGBA(px, cols, rows, { W, H, colors: 'game', despeckle: false });
  checkSteps(plan);
});

test('noisy image with despeckle stays exact and under the char budget', () => {
  const cols = 96, rows = 72;
  const cell = 4;
  const W = cols * cell, H = rows * cell;
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pal = C.GAME_COLORS.map(C.rgb);
  const px = syntheticImage(cols, rows, () => {
    const c = pal[Math.floor(rnd() * pal.length)];
    return c;
  });
  const plan = C.planFromRGBA(px, cols, rows, { W, H, colors: 'game', despeckle: true });
  checkSteps(plan);
});

test('true-color mode uses the median-cut palette', () => {
  const cols = 40, rows = 30;
  const W = cols * 4, H = rows * 4;
  const px = syntheticImage(cols, rows, (x, y) => [x * 6 % 256, y * 8 % 256, 128]);
  const plan = C.planFromRGBA(px, cols, rows, { W, H, colors: 16, despeckle: false });
  checkSteps(plan);
  assert(plan.palette.length <= 16);
  assert(plan.stats.colorsUsed > 3, 'gradient should keep several colors');
});

test('greedy order puts the dominant background first', () => {
  const cols = 16, rows = 16;
  const px = syntheticImage(cols, rows, (x, y) =>
    x >= 10 && x < 14 && y >= 10 && y < 14 ? [255, 0, 0] : [255, 255, 255]
  );
  const plan = C.planFromRGBA(px, cols, rows, { W: cols * 4, H: rows * 4, colors: 'game', despeckle: false });
  assert(plan.steps[0].hex === '#FFFFFF', 'first step should be the background, got ' + plan.steps[0].hex);
});

test('splitTree keeps every part small, connected and parent-ordered', () => {
  // Build a deep chain of 60 rects (a vertical stack of row-bands).
  const tree = [];
  for (let i = 0; i < 60; i++) {
    tree.push({ x0: 0, x1: 10, y0: i, y1: i, own: true, links: [], piece: 0, parent: i ? tree[i - 1] : null });
  }
  const parts = C.splitTree(tree, 10);
  assert(parts.length > 1, 'tree should be split');
  let total = 0;
  for (const part of parts) {
    assert(part.length <= 10, 'part too big: ' + part.length);
    total += part.length;
    const at = new Map(part.map((r, i) => [r, i]));
    for (let i = 0; i < part.length; i++) {
      const p = at.has(part[i].parent) ? at.get(part[i].parent) * 5 : 0;
      if (i === 0) assert(p === 0, 'part root parent must be 0');
      else assert(p / 5 < i, 'parent before child');
    }
  }
  assert(total === 60, 'every rect must survive: ' + total);
});

/* ------------------------------------------------------------------ */
console.log('\n— pen mode —');

test('serpentine stays inside the rectangle and covers it', () => {
  const x = 10, y = 10, w = 80, h = 60, t = 8;
  const pts = C.serpentine(x, y, w, h, t);
  assert(pts.length >= 4 && pts.length % 4 === 0, 'point list length ' + pts.length);
  for (let i = 0; i < pts.length; i += 2) {
    assert(pts[i] >= x && pts[i] <= x + w && pts[i + 1] >= y && pts[i + 1] <= y + h, 'point outside rect');
  }
  // Sample coverage: every pixel centre inside the rect must be within t/2 of
  // some segment (round caps included), and nothing outside may be painted.
  const segs = [];
  for (let i = 2; i < pts.length; i += 2) {
    segs.push([pts[i - 2], pts[i - 1], pts[i], pts[i + 1]]);
  }
  const dist = (px_, py_, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let tt = len2 ? ((px_ - ax) * dx + (py_ - ay) * dy) / len2 : 0;
    tt = Math.max(0, Math.min(1, tt));
    return Math.hypot(px_ - (ax + tt * dx), py_ - (ay + tt * dy));
  };
  const nearestDist = (px_, py_) => {
    let m = Infinity;
    for (const s of segs) m = Math.min(m, dist(px_, py_, s[0], s[1], s[2], s[3]));
    return m;
  };
  let inside = 0;
  let covered = 0;
  for (let py_ = y + 0.5; py_ < y + h; py_++) {
    for (let px_ = x + 0.5; px_ < x + w; px_++) {
      inside++;
      if (nearestDist(px_, py_) <= t / 2 + 0.01) covered++;
    }
  }
  assert(covered / inside >= 0.9, 'coverage only ' + (covered / inside).toFixed(3));
  // bleed check: pixel centres strictly outside the rect must be untouched.
  // The polyline is inset by exactly t/2 from every edge, so round caps are
  // tangent to the border — anything strictly beyond it stays clean.
  for (let py_ = y - 3.5; py_ < y + h + 3.5; py_ += 1) {
    for (let px_ = x - 3.5; px_ < x + w + 3.5; px_ += 1) {
      const outside = px_ < x || px_ >= x + w || py_ < y || py_ >= y + h;
      if (!outside) continue;
      assert(nearestDist(px_, py_) > t / 2 - 1e-6, `bleed at (${px_},${py_})`);
    }
  }
});

test('tiny rectangles become a single dot', () => {
  const pts = C.serpentine(0, 0, 3, 3, 8);
  assert(pts.length === 8, 'expected one duplicated point, got ' + pts.length / 2 + ' points');
});

test('pen-mode plan emits stroke steps', () => {
  const cols = 32, rows = 24;
  const W = cols * 4, H = rows * 4;
  const px = syntheticImage(cols, rows, (x, y) => (x < 16 ? [0, 0, 0] : [255, 255, 255]));
  const plan = C.planFromRGBA(px, cols, rows, { W, H, colors: 'game', despeckle: false, mode: 'pen' });
  assert(plan.steps.length > 0);
  for (const s of plan.steps) {
    assert(s.pts && s.pts.length >= 4, 'stroke needs points');
    assert(s.size >= 3, 'stroke width');
    assert(/^#[0-9A-F]{6}$/.test(s.hex));
    assert(!s.rects, 'pen steps carry points, not rects');
  }
});

/* ------------------------------------------------------------------ */

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
