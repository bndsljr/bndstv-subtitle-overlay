// Live browser verification via Chrome DevTools Protocol. Creates its OWN
// timeline so it never touches the user's data, and deletes it when done.
// Covers: clip create/edit, TRACK MASTER inheritance, single-line no-wrap,
// font dropdown, LRC import, multi-select + delete, track deselect, show-mode
// playhead follow, and right-click cue.
import WebSocket from 'ws';
import { spawn } from 'child_process';
import { setTimeout as sleep } from 'timers/promises';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://localhost:8091';
const PORT = 9333;

const results = [];
const ok = (name, cond) => { results.push([cond ? 'PASS' : 'FAIL', name]); };

class Cdp {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.nextId = 1; this.pending = new Map(); this.events = []; this.ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.id) { const p = this.pending.get(m.id); if (p) { p.resolve(m); this.pending.delete(m.id); } } else this.events.push(m); }); }
  ready() { return new Promise((r) => this.ws.on('open', r)); }
  async send(method, params = {}) { const id = this.nextId++; return new Promise((resolve) => { this.pending.set(id, { resolve }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  async eval(expression) { const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result?.result?.value; }
  close() { try { this.ws.close(); } catch {} }
}

async function tab(url) { const r = await fetch(`http://localhost:${PORT}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' }); const info = await r.json(); const c = new Cdp(info.webSocketDebuggerUrl); await c.ready(); await c.send('Runtime.enable'); await c.send('Page.enable'); return c; }

const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${PORT}`, 'about:blank']);
let ready = false;
for (let i = 0; i < 50; i++) { try { const v = await (await fetch(`http://localhost:${PORT}/json/version`)).json(); if (v.webSocketDebuggerUrl) { ready = true; break; } } catch {} await sleep(100); }
if (!ready) { console.log('Chrome devtools not ready'); process.exit(1); }

const con = await tab(`${BASE}/console`);
await sleep(1600);
const out = await tab(`${BASE}/output`);
await sleep(1000);

// ---- make an isolated timeline for testing (never the user's own work) ----
const tlId = await con.eval(`(() => { window.app.addTimeline(); return window.app.getActiveTimeline().id; })()`);
await sleep(300);

const base = await con.eval(`(() => ({
  hasApp: !!window.app,
  tlCount: document.querySelectorAll('#timeline-list .tl-item').length,
  trackEls: document.querySelectorAll('#tracks .track').length,
}))()`);
ok('console loaded', base.hasApp);
ok('isolated timeline has 2 tracks', base.trackEls >= 2);

// ---- create a fresh clip (empty style → inherits track master) ----
const created = await con.eval(`(() => {
  const app = window.app; const tl = app.getActiveTimeline();
  app.editor.createClipAt(tl.tracks[0].id, 0);
  const c = app.getSingleSelectedClip();
  c.text = 'CDP总控测试';
  app.clipStyleChanged();
  return { id: c.id, styleIsEmpty: Object.keys(c.style).length === 0, clipEls: document.querySelectorAll('#tracks .clip').length };
})()`);
ok('created clip has empty style (inherits)', created.styleIsEmpty);
ok('created clip drawn in timeline', created.clipEls >= 1);

// ---- select the track and set master font size ----
await con.eval(`(() => {
  const app = window.app; const tl = app.getActiveTimeline();
  app.selectTrack(tl.tracks[0].id);
  tl.tracks[0].style.fontSize = 100;
  app.trackStyleChanged();
})()`);
const masterUi = await con.eval(`(() => ({
  trackActive: !!document.querySelector('#track-list .tk-item.active'),
  trackEditorRendered: !!document.querySelector('#track-master-form details'),
}))()`);
ok('track master editor shown for selected track', masterUi.trackActive && masterUi.trackEditorRendered);

// font must be a real dropdown and never "undefined"
const fontCheck = await con.eval(`(() => {
  const mSel = document.querySelector('#track-master-form select.font-select');
  const cSel = document.querySelector('#clip-editor select.font-select');
  const mCustom = document.querySelector('#track-master-form input[type="text"]');
  return {
    masterIsSelect: !!mSel && mSel.tagName === 'SELECT' && mSel.options.length > 3,
    clipIsSelect: !!cSel && cSel.tagName === 'SELECT' && cSel.options.length > 3,
    masterHasValue: !!mSel && !!mSel.value && mSel.value !== 'undefined',
    masterCustom: mCustom ? mCustom.value : null,
  };
})()`);
ok('track master font is a dropdown', fontCheck.masterIsSelect);
ok('clip editor font is a dropdown', fontCheck.clipIsSelect);
ok('font dropdown has a real value', fontCheck.masterHasValue);
ok('font custom input not "undefined"', !!fontCheck.masterCustom && fontCheck.masterCustom !== 'undefined' && fontCheck.masterCustom.length > 0);

const fontPick = await con.eval(`(() => {
  const s = document.querySelector('#track-master-form select.font-select');
  const target = [...s.options].find((o) => o.label === 'Noto Sans SC') || [...s.options][1];
  if (!target) return { ok: false };
  s.value = target.value; s.dispatchEvent(new Event('change', { bubbles: true }));
  const tl = window.app.getActiveTimeline();
  return { ok: tl.tracks[0].style.fontFamily === target.value };
})()`);
ok('picking a font in the dropdown updates master style', fontPick.ok);

// ---- play and verify output: inherited style + single-line no-wrap ----
await con.eval(`window.app.seek(0.5); window.app.play();`);
await sleep(500);
const outClip = await out.eval(`(() => { const c = document.querySelector('#stage .clip'); return { text: c?.textContent, fontSize: c?.style.fontSize, ws: c?.style.whiteSpace, mw: c?.style.maxWidth }; })()`);
ok('output shows inherited clip text', outClip.text === 'CDP总控测试');
ok('output uses track master font size (inherit)', outClip.fontSize === '100px');
ok('long subtitles do not wrap (single line)', outClip.ws === 'nowrap' && outClip.mw === 'none');
await con.eval(`document.querySelector('#stage') && window.app.pause()`);

// ---- LRC import ----
const lrcRes = await con.eval(`(() => {
  const app = window.app; const tl = app.getActiveTimeline();
  const before = tl.tracks[0].clips.length;
  app.addLrcClips([{ time: 20, text: 'LRC甲' }, { time: 22, text: 'LRC乙' }, { time: 24, text: 'LRC丙' }],
    { timelineId: tl.id, trackId: tl.tracks[0].id, durMode: 'fixed', fixedDur: 2, extraOffset: 0 });
  const after = tl.tracks[0].clips.length;
  const lrc = tl.tracks[0].clips.filter((c) => c.text.startsWith('LRC'));
  return { before, after, lrcCount: lrc.length, firstText: lrc[0]?.text, firstStart: lrc[0]?.start, styleEmpty: lrc.every((c) => Object.keys(c.style).length === 0) };
})()`);
ok('LRC import added 3 clips', lrcRes.after === lrcRes.before + 3);
ok('LRC clip text correct', lrcRes.firstText === 'LRC甲');
ok('LRC clip start respected', Math.abs(lrcRes.firstStart - 20) < 0.001);
ok('LRC clips inherit track style', lrcRes.styleEmpty);

// ---- multi-select + delete ----
const multi = await con.eval(`(() => {
  const app = window.app; const tl = app.getActiveTimeline();
  const ids = tl.tracks[0].clips.slice(-3).map((c) => c.id);
  app.setClipSelection(ids);
  return { count: app.selectedClipIds.size, selBar: document.querySelector('#sel-info').textContent, delShown: document.querySelector('#btn-sel-delete').style.display !== 'none' };
})()`);
ok('multi-select keeps 3 clips selected', multi.count === 3);
ok('selection bar shows count', /已选中 3 个素材/.test(multi.selBar));
ok('delete button visible for selection', multi.delShown);
await con.eval(`window.app.deleteSelectedClips();`);
const afterDel = await con.eval(`(() => ({ selCount: window.app.selectedClipIds.size, selBar: document.querySelector('#sel-info').textContent }))()`);
ok('delete removed 3 clips', afterDel.selBar.includes('未选中') && afterDel.selCount === 0);

// ---- track can be deselected ----
const deselect = await con.eval(`(() => {
  const app = window.app; const id = app.selectedTrackId;
  if (!id) return { ok: false };
  app.selectTrack(id); const off = app.selectedTrackId === null;
  app.selectTrack(id); const on = app.selectedTrackId === id;
  app.clearTrackSelection();
  const cleared = app.selectedTrackId === null && !document.querySelector('#track-list .tk-item.active') && !document.querySelector('#track-master-form details');
  return { ok: off && on && cleared };
})()`);
ok('track can be deselected / toggled / cleared', deselect.ok);

// ---- show mode (playhead follow) + right-click cue ----
const showOn = await con.eval(`(() => { window.app.toggleShowMode(); return {
  on: window.app.showMode,
  active: document.querySelector('#btn-show-mode').classList.contains('active'),
  mode: window.app.previewMode,
  selDisabled: !!document.querySelector('.preview-modes .mode[data-mode="selected"]').disabled,
}; })()`);
ok('show mode toggles on', showOn.on && showOn.active);
ok('show mode forces playback preview (locks selected mode)', showOn.mode === 'playhead' && showOn.selDisabled === true);
await con.eval(`window.app.seek(30); window.app.followPlayhead();`);
const scrolled = await con.eval(`document.querySelector('#timeline-scroll').scrollLeft`);
ok('show mode follows the playhead (auto-scroll)', scrolled > 0);
await con.eval(`window.app.toggleShowMode();`);

const cue = await con.eval(`(() => { const app = window.app; const c = app.getActiveTimeline().tracks[0].clips[0]; const start = c.start; app.cueClip(c); return { start }; })()`);
await sleep(400);
const cueState = await con.eval(`(() => ({ playing: window.app.session.playing, ph: window.app.playhead }))()`);
ok('right-click cue seeks to clip start and plays', cueState.playing === true && Math.abs(cueState.ph - cue.start) < 0.7);

// ---- auto-stop at end of timeline ----
await con.eval(`window.app.seek(59.9); window.app.play();`);
await sleep(1600);
const ended = await con.eval(`(() => ({ playing: window.app.session.playing, ph: window.app.playhead }))()`);
ok('playback stops at end of timeline', ended.playing === false && ended.ph >= 59.9);

// ---- shortcuts: global space, ctrl+z undo, ctrl+wheel zoom ----
await con.eval(`window.app.pause();`);
await sleep(200);
const spaceBefore = await con.eval(`window.app.session.playing`);
await con.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));`);
await sleep(300);
const spaceAfter = await con.eval(`window.app.session.playing`);
ok('space toggles play globally', spaceBefore === false && spaceAfter === true);

const undoTest = await con.eval(`(() => {
  const app = window.app;
  const before = app.getActiveTimeline().tracks[0].clips.length;
  app.editor.createClipAt(app.getActiveTimeline().tracks[0].id, 40);
  const after = app.getActiveTimeline().tracks[0].clips.length;
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z', ctrlKey: true, bubbles: true }));
  const now = app.getActiveTimeline().tracks[0].clips.length;
  return { before, after, now };
})()`);
ok('ctrl+z undo reverts a clip creation', undoTest.after === undoTest.before + 1 && undoTest.now === undoTest.before);

const zoomTest = await con.eval(`(() => {
  const slider = document.querySelector('#zoom-slider');
  const before = +slider.value;
  const el = document.querySelector('#timeline-scroll');
  el.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -120, bubbles: true, cancelable: true }));
  return { before, after: +slider.value };
})()`);
ok('ctrl+wheel zooms the timeline', zoomTest.after !== zoomTest.before);

const snapToggle = await con.eval(`(() => { const b=document.querySelector('#btn-snap'); const before=window.app.snapEnabled && window.app.editor.snapEnabled; b.click(); const after=window.app.snapEnabled && window.app.editor.snapEnabled; b.click(); return { before, after }; })()`);
ok('snap toggle flips snapping', snapToggle.before !== snapToggle.after);

// ---- no uncaught exceptions ----
const errs = con.events.filter((e) => e.method === 'Runtime.exceptionThrown').length + out.events.filter((e) => e.method === 'Runtime.exceptionThrown').length;
ok('no uncaught exceptions', errs === 0);

// ---- cleanup: delete the isolated test timeline (leave user data intact) ----
await con.eval(`(() => {
  const app = window.app;
  app.project.timelines = app.project.timelines.filter((t) => t.id !== '${tlId}');
  if (app.activeTimelineId === '${tlId}') app.activeTimelineId = app.project.timelines[0]?.id || null;
  app.selectedClipIds = new Set(); app.selectedTrackId = null;
  app.refresh(); app.syncProject();
})()`);
await sleep(400); // let the server's debounced save flush to disk

con.close(); out.close(); chrome.kill();

console.log('\n--- results ---');
for (const [s, n] of results) console.log(`  ${s}  ${n}`);
console.log('\n' + (results.every(([s]) => s === 'PASS') ? 'ALL PASS' : 'SOME ISSUES'));
process.exit(results.every(([s]) => s === 'PASS') ? 0 : 2);
