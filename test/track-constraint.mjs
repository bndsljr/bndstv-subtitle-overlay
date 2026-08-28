// Verify same-track non-overlap clamp, resize clamp, and snap logic.
import WebSocket from 'ws';
import { spawn } from 'child_process';
import { setTimeout as sleep } from 'timers/promises';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://localhost:8091';
const PORT = 9358;

class Cdp {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.nextId = 1; this.pending = new Map(); this.events = []; this.ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.id) { const p = this.pending.get(m.id); if (p) { p.resolve(m); this.pending.delete(m.id); } } else this.events.push(m); }); }
  ready() { return new Promise((r) => this.ws.on('open', r)); }
  async send(method, params = {}) { const id = this.nextId++; return new Promise((resolve) => { this.pending.set(id, { resolve }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  async eval(e) { const r = await this.send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result?.result?.value; }
  close() { try { this.ws.close(); } catch {} }
}
async function tab(url) { const r = await fetch(`http://localhost:${PORT}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' }); const info = await r.json(); const c = new Cdp(info.webSocketDebuggerUrl); await c.ready(); await c.send('Runtime.enable'); await c.send('Page.enable'); return c; }

const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${PORT}`, 'about:blank']);
let ready = false;
for (let i = 0; i < 50; i++) { try { const v = await (await fetch(`http://localhost:${PORT}/json/version`)).json(); if (v.webSocketDebuggerUrl) { ready = true; break; } } catch {} await sleep(100); }
if (!ready) { console.log('chrome not ready'); process.exit(1); }

const con = await tab(`${BASE}/console`);
await sleep(1600);
const results = [];
const ok = (n, c) => results.push([c ? 'PASS' : 'FAIL', n]);

await con.eval(`window.app.addTimeline();`);
await sleep(300);
const tid = await con.eval(`window.app.getActiveTimeline().id`);
const trackId = await con.eval(`window.app.getActiveTimeline().tracks[0].id`);
// A at 0 dur 4, B at 6 dur 4 (non-overlapping gap [4,6])
await con.eval(`(() => { const app=window.app; const id=app.getActiveTimeline().tracks[0].id; app.editor.createClipAt(id,0); })()`);
await con.eval(`(() => { const app=window.app; const id=app.getActiveTimeline().tracks[0].id; app.editor.createClipAt(id,6); })()`);

const res = await con.eval(`(() => {
  const app = window.app; const tl = app.getActiveTimeline(); const clips = tl.tracks[0].clips;
  const A = clips.find(c=>Math.abs(c.start)<0.01); const B = clips.find(c=>Math.abs(c.start-6)<0.01);
  const ed = app.editor;
  // simulate dragging B left by 4s (would overlap A) -> clamped to >= A.end=4
  const drag = { type:'move', group:[B.id], clip:B, elClip:null, startX:0, origStarts:new Map([[B.id, 6]]), moved:true };
  const delta = ed.clampMoveDelta(drag, -4);
  const bStartAfter = 6 + delta;
  // snap: drag B so its start is 0.05s before A.end -> snaps to exactly A.end
  ed.px = 60; // set px for threshold; snapAdjust uses this.px
  const snapDelta = ed.snapAdjust({ type:'move', group:[B.id], clip:B, origStarts:new Map([[B.id, 6]]), moved:true }, -2.05);
  const snappedStart = 6 + snapDelta;
  // resize A (dur) to overlap B -> clamped to B.start - A.start = 6
  const resizeDrag = { clip:A, origDur:A.duration };
  const resizedDur = ed.clampResize(resizeDrag, 10);
  return {
    clampDelta: delta, bStartAfter,
    snapStart: snappedStart,
    resizedDur,
    Aend: A.start + A.duration, Bstart: B.start,
  };
})()`);
ok('same-track move cannot overlap (B.start >= A.end)', res.bStartAfter >= res.Aend - 0.01 && res.bStartAfter <= res.Aend + 0.01);
ok('snap pulls B.start to A.end (within threshold)', Math.abs(res.snapStart - res.Aend) < 0.01);
ok('resize cannot overlap next clip (A.dur <= B.start-A.start)', res.resizedDur <= (res.Bstart - 0) + 0.01);

// cleanup
await con.eval(`(() => { const app=window.app; app.project.timelines=app.project.timelines.filter(t=>t.id!=='${tid}'); if(app.activeTimelineId==='${tid}') app.activeTimelineId=app.project.timelines[0]?.id||null; app.selectedClipIds=new Set(); app.refresh(); app.syncProject(); })()`);
await sleep(400);

con.close(); chrome.kill();
console.log('\n--- track constraint ---');
for (const [s, n] of results) console.log(`  ${s}  ${n}`);
process.exit(results.every(([s]) => s === 'PASS') ? 0 : 1);
