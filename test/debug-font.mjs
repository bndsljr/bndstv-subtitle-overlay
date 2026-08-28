// Reproduce the "changed track master font but a clip with its own font didn't change"
// scenario, and check whether track-master changes reach override clips.
import WebSocket from 'ws';
import { spawn } from 'child_process';
import { setTimeout as sleep } from 'timers/promises';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://localhost:8091';
const PORT = 9352;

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

await con.eval(`window.app.addTimeline();`);
await sleep(300);
const tid = await con.eval(`window.app.getActiveTimeline().id`);
const trackId = await con.eval(`window.app.getActiveTimeline().tracks[0].id`);

// one clip WITH own font, one inheriting
await con.eval(`(() => { const app=window.app; const id=app.getActiveTimeline().tracks[0].id; app.editor.createClipAt(id,0); let c=app.getSingleSelectedClip(); c.text='独立字体素材'; c.style=c.style||{}; c.style.fontFamily='Alibaba PuHuiTi 3.0'; app.clipStyleChanged(); })()`);
await con.eval(`(() => { const app=window.app; const id=app.getActiveTimeline().tracks[0].id; app.editor.createClipAt(id,5); let c=app.getSingleSelectedClip(); c.text='继承素材'; app.clipStyleChanged(); })()`);

const both = `(function(){const tl=window.app.getActiveTimeline();return tl.tracks[0].clips.map(c=>({text:c.text, clipFont:c.style?.fontFamily||null}));})()`;
const before = await con.eval(both);
console.log('BEFORE master change :', JSON.stringify(before));

// change the TRACK MASTER font to KaiTi
await con.eval(`(() => { const app=window.app; const tl=app.getActiveTimeline(); app.selectTrack(tl.tracks[0].id); tl.tracks[0].style.fontFamily='KaiTi'; app.trackStyleChanged(); })()`);
await sleep(400);
const after = await con.eval(both);
console.log('AFTER master change  :', JSON.stringify(after));
console.log('--- note: clip with own font stays unless auto-bake ---');

// cleanup
await con.eval(`(() => { const app=window.app; app.project.timelines=app.project.timelines.filter(t=>t.id!=='${tid}'); if(app.activeTimelineId==='${tid}') app.activeTimelineId=app.project.timelines[0]?.id||null; app.selectedClipIds=new Set(); app.refresh(); app.syncProject(); })()`);
await sleep(400);
con.close(); chrome.kill();
process.exit(0);
