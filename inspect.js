/*
 *  Gartic Phone — protocol inspector (DevTools snippet)
 *  ────────────────────────────────────────────────────
 *  Open garticphone.com, press F12 → Console, paste this file and hit Enter.
 *
 *  It will:
 *    • list every canvas on the page and whether the game's React stroke
 *      store (setData) is reachable on it — the hook the auto-draw panel uses
 *    • report which tools the toolbar exposes (fill / pen)
 *    • tap the game's WebSocket and print every 42[...] frame in both
 *      directions: channel, event type, round (t), action (d), tool
 *
 *  Type  __gpaInspect.stop()  to detach,  __gpaInspect.log  for the frames.
 */
(() => {
  if (window.__gpaInspect) {
    console.log('%c[GPA] already attached — __gpaInspect.stop() to detach, .log for frames',
      'color:#fbbf24;font-weight:700');
    return;
  }

  const SOCK = ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'];
  const log = [];
  const sockets = new Set();

  /* ---- WebSocket tap ---- */
  const nativeSend = WebSocket.prototype.send;
  const wrapped = new WeakSet();

  function onFrame(dir, data) {
    if (typeof data !== 'string' || !(data.startsWith('42[') || data === '5')) return;
    if (data === '5') {
      log.push({ dir, kind: 'ping/pong' });
      return;
    }
    const m = data.match(/^42\[(\d+),(\d+),/);
    if (!m) return;
    let payload = {};
    try {
      payload = JSON.parse(data.slice(m[0].length, -1)) || {};
    } catch (e) {
      payload = { parseError: true };
    }
    const row = {
      dir,
      channel: m[1],
      event: m[2],
      turn: typeof payload.t === 'number' ? payload.t : undefined,
      action: typeof payload.d === 'number' ? payload.d : undefined,
      tool: Array.isArray(payload.v) ? payload.v[0] : undefined,
      bytes: data.length
    };
    log.push(row);
    if (log.length > 1000) log.shift();
    console.log(
      `%c[GPA ${dir === 'up' ? '↑ sent' : '↓ recv'}]`,
      dir === 'up' ? 'color:#7dd3fc;font-weight:700' : 'color:#c4b5fd;font-weight:700',
      `channel ${row.channel} · event ${row.event}` +
        (row.turn !== undefined ? ` · turn t=${row.turn}` : '') +
        (row.action !== undefined ? ` · d=${row.action}` : '') +
        (row.tool !== undefined ? ` · tool ${row.tool}` : '') +
        ` · ${row.bytes}B`
    );
  }

  WebSocket.prototype.send = function (data) {
    if (!wrapped.has(this)) {
      wrapped.add(this);
      sockets.add(this);
      this.addEventListener('message', e => onFrame('dn', e.data));
    }
    onFrame('up', data);
    return nativeSend.call(this, data);
  };

  /* ---- page scan ---- */
  function fiberProps(el) {
    const key = el && Object.keys(el).find(k => k.startsWith('__reactFiber'));
    for (let f = key && el[key], i = 0; f && i < 40; f = f.return, i++) {
      if (f.memoizedProps && Object.keys(f.memoizedProps).length) return f.memoizedProps;
    }
    return null;
  }

  const canvases = [...document.querySelectorAll('canvas')].map(c => {
    let p = null;
    const key = Object.keys(c).find(k => k.startsWith('__reactFiber'));
    for (let f = key && c[key], i = 0; f && i < 40; f = f.return, i++) {
      if (f.memoizedProps && f.memoizedProps.setData !== undefined) {
        p = f.memoizedProps;
        break;
      }
    }
    return {
      node: c,
      size: `${c.width}×${c.height}`,
      css: `${c.clientWidth}×${c.clientHeight}`,
      container: !!c.closest('.drawingContainer'),
      reactSetData: !!p,
      propKeys: p ? Object.keys(p).slice(0, 12).join(', ') : null
    };
  });

  const toolsEl = document.querySelector('.tools');
  const tools = toolsEl
    ? [...toolsEl.children].map(t => t.className || t.tagName.toLowerCase())
    : null;

  const timeP = fiberProps(document.querySelector('.time'));
  const timeLeft =
    timeP && timeP.timeStarted && timeP.value > 0
      ? Math.max(0, timeP.value - (performance.now() - timeP.elapsedTime))
      : null;

  const summary = {
    url: location.href,
    canvases: canvases.map(({ node, ...rest }) => rest),
    gameCanvas: canvases.find(c => c.container || c.reactSetData) || null,
    tools,
    hasFillTool: tools ? tools.some(t => /\bfil\b/.test(t)) : null,
    timeLeftMs: timeLeft === null ? null : Math.round(timeLeft),
    socketsSeen: sockets.size,
    frames: log.length,
    note: 'draw packets look like 42[2,7,{"t":round,"d":1,"v":[tool,strokeId,...]}] — d:1 draw, d:2 undo'
  };

  console.log('%c[GPA] page scan', 'color:#34d399;font-weight:700', summary);
  if (log.length) console.table(log.slice(-20));

  window.__gpaInspect = {
    log,
    summary,
    stop() {
      WebSocket.prototype.send = nativeSend;
      delete window.__gpaInspect;
      console.log('%c[GPA] detached', 'color:#fbbf24;font-weight:700');
    }
  };
})();
