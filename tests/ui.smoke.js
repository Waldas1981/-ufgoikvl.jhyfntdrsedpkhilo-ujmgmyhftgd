/* UI smoke test: boots index.html + the real userscript in jsdom and exercises
   the panel wiring. Run with: node tests/ui.smoke.js */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs
  .readFileSync(path.join(root, 'index.html'), 'utf8')
  .replace('<script src="GarticAutoDraw.user.js"></script>', ''); // injected manually below

const vc = new VirtualConsole();
const errors = [];
vc.on('jsdomError', e => errors.push(String(e)));
vc.on('error', (...a) => errors.push(a.join(' ')));

const dom = new JSDOM(html, {
  url: 'https://garticphone.com/en/0105C2FE',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc
});
const { window } = dom;
const { document } = window;

// Boot the userscript exactly as the demo page would.
window.eval(fs.readFileSync(path.join(root, 'GarticAutoDraw.user.js'), 'utf8'));

let passed = 0;
let failed = 0;
function t(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (e) {
    failed++;
    console.error('FAIL  ' + name + ' — ' + e.message);
  }
}
const $ = id => document.getElementById(id);

setTimeout(() => {
  console.log('\n— panel boot —');

  t('userscript executed in page', () => {
    if (!window.__gpaLoaded) throw new Error('window.__gpaLoaded not set');
  });

  t('panel mounted', () => {
    if (!$('gpa-root')) throw new Error('#gpa-root missing');
    if (!$('gpa-style')) throw new Error('#gpa-style missing');
  });

  t('initial status line', () => {
    const s = $('gpa-status').textContent;
    if (s !== 'Drop an image to begin') throw new Error(JSON.stringify(s));
  });

  t('default controls in sync', () => {
    const on = document.querySelector('.gpa-seg[data-opt=detail] button.on');
    if (!on || on.dataset.v !== 'classic') throw new Error('detail default wrong');
    if ($('gpa-gap').value !== '150') throw new Error('gap=' + $('gpa-gap').value);
    if ($('gpa-gapv').textContent !== '6.7/s') throw new Error($('gpa-gapv').textContent);
    if (!$('gpa-despeckle').checked) throw new Error('despeckle should default on');
    if ($('gpa-promptauto').checked) throw new Error('prompt auto should default off');
    if (!$('gpa-prompt').hidden) throw new Error('prompt banner should start hidden');
  });

  console.log('\n— interactions —');

  t('tabs switch panes', () => {
    document.querySelector('.gpa-tab[data-pane=inspect]').click();
    if (document.querySelector('.gpa-pane[data-pane=inspect]').hidden) throw new Error('inspect hidden');
    if (!document.querySelector('.gpa-pane[data-pane=draw]').hidden) throw new Error('draw visible');
    document.querySelector('.gpa-tab[data-pane=draw]').click();
    if (!document.querySelector('.gpa-pane[data-pane=inspect]').hidden) throw new Error('inspect still visible');
  });

  t('colors segmented control persists', () => {
    document.querySelector('.gpa-seg[data-opt=colors] button[data-v="32"]').click();
    const s = JSON.parse(window.localStorage.getItem('gpa:v1'));
    if (s.colors !== '32') throw new Error(JSON.stringify(s));
    const btn = document.querySelector('.gpa-seg[data-opt=colors] button[data-v="32"]');
    if (!btn.classList.contains('on')) throw new Error('button not marked active');
    if (document.querySelector('.gpa-seg[data-opt=colors] button.on') !== btn) throw new Error('another button still active');
  });

  t('speed slider persists and formats', () => {
    const r = $('gpa-gap');
    r.value = '250';
    r.dispatchEvent(new window.Event('input', { bubbles: true }));
    const s = JSON.parse(window.localStorage.getItem('gpa:v1'));
    if (s.gap !== 250) throw new Error('gap=' + s.gap);
    if ($('gpa-gapv').textContent !== '4.0/s') throw new Error($('gpa-gapv').textContent);
  });

  t('toggles persist', () => {
    const a = $('gpa-auto');
    a.checked = true;
    a.dispatchEvent(new window.Event('change', { bubbles: true }));
    const s = JSON.parse(window.localStorage.getItem('gpa:v1'));
    if (s.auto !== true) throw new Error('auto not saved');
    const pa = $('gpa-promptauto');
    pa.checked = true;
    pa.dispatchEvent(new window.Event('change', { bubbles: true }));
    const s2 = JSON.parse(window.localStorage.getItem('gpa:v1'));
    if (s2.promptAuto !== true) throw new Error('promptAuto not saved');
  });

  t('Ctrl+Shift+D hides and shows the panel', () => {
    const fire = () =>
      window.dispatchEvent(
        new window.KeyboardEvent('keydown', { key: 'd', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })
      );
    fire();
    if (!$('gpa-root').classList.contains('gpa-hide')) throw new Error('not hidden');
    if ($('gpa-fab').hidden) throw new Error('FAB should be visible');
    fire();
    if ($('gpa-root').classList.contains('gpa-hide')) throw new Error('not shown again');
  });

  t('panel is viewport-anchored — never off-screen', () => {
    // regression guard: absolute inside the 0×0 root computed to left:-332px
    const pos = window.getComputedStyle($('gpa-panel')).position;
    if (pos !== 'fixed') throw new Error('panel position: ' + pos);
  });

  t('minimize hides the panel, FAB (outside the panel) restores it', () => {
    if ($('gpa-fab').closest('.gpa-panel')) throw new Error('FAB must live outside the panel');
    $('gpa-min').click();
    if (!$('gpa-root').classList.contains('gpa-hide')) throw new Error('panel not hidden');
    if ($('gpa-fab').hidden) throw new Error('FAB should be visible while hidden');
    $('gpa-fab').click();
    if ($('gpa-root').classList.contains('gpa-hide')) throw new Error('panel not restored');
    if (!$('gpa-fab').hidden) throw new Error('FAB should hide again');
  });

  t('Draw without an image is refused', () => {
    $('gpa-start').click();
    const s = $('gpa-status').textContent;
    if (s !== 'Drop an image first') throw new Error(JSON.stringify(s));
  });

  t('drop zone click opens the file dialog', () => {
    let opened = false;
    const file = $('gpa-file');
    const orig = file.click.bind(file);
    file.click = () => {
      opened = true;
    };
    $('gpa-drop').click();
    file.click = orig;
    if (!opened) throw new Error('file input not triggered');
  });

  console.log('\n— inspect tab —');

  t('inspect pane reports the live page', () => {
    document.querySelector('.gpa-tab[data-pane=inspect]').click();
    // the demo room announces its fake socket on load — it must be live now
    const s = $('p-sock').textContent;
    if (s !== 'OPEN') throw new Error('socket: ' + s);
    const cv = $('p-canvas').textContent;
    if (cv === 'not found') throw new Error('demo canvas not detected');
    if (!/880×500/.test(cv)) throw new Error(cv);
    if ($('p-ch').textContent !== '42[2,7,') throw new Error($('p-ch').textContent);
    if ($('p-fill').textContent !== 'yes — tool 8') throw new Error($('p-fill').textContent);
    // the demo's round announcement (ch2, ev11) must be in the frame log
    if (!$('gpa-frames').textContent.includes('ch2')) throw new Error($('gpa-frames').textContent);
  });

  t('re-scan button runs', () => {
    $('gpa-rescan').click();
    if (!$('gpa-status').textContent.includes('Re-scanned')) throw new Error($('gpa-status').textContent);
  });

  console.log('\n— environment —');

  t('no unexpected runtime errors', () => {
    const bad = errors.filter(e => !/Not implemented/.test(e));
    if (bad.length) throw new Error(bad.slice(0, 3).join(' | '));
  });

  console.log(`\n${passed} passed, ${failed} failed\n`);
  window.close();
  process.exit(failed ? 1 : 0);
}, 400);
