// Verify the new resizable layout: big preview on top, timeline below,
// draggable splitters render. Captures a screenshot too.
import WebSocket from 'ws';
import { spawn } from 'child_process';
import { setTimeout as sleep } from 'timers/promises';
import { writeFileSync } from 'fs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://localhost:8091';
const PORT = 9355;

class Cdp {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.nextId = 1; this.pending = new Map(); this.events = []; this.ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.id) { const p = this.pending.get(m.id); if (p) { p.resolve(m); this.pending.delete(m.id); } } else this.events.push(m); }); }
  ready() { return new Promise((r) => this.ws.on('open', r)); }
  async send(method, params = {}) { const id = this.nextId++; return new Promise((resolve) => { this.pending.set(id, { resolve }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  async eval(e) { const r = await this.send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; }
  close() { try { this.ws.close(); } catch {} }
}
async function tab(url) { const r = await fetch(`http://localhost:${PORT}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' }); const info = await r.json(); const c = new Cdp(info.webSocketDebuggerUrl); await c.ready(); await c.send('Runtime.enable'); await c.send('Page.enable'); return c; }

const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${PORT}`, 'about:blank']);
let ready = false;
for (let i = 0; i < 50; i++) { try { const v = await (await fetch(`http://localhost:${PORT}/json/version`)).json(); if (v.webSocketDebuggerUrl) { ready = true; break; } } catch {} await sleep(100); }
if (!ready) { console.log('chrome not ready'); process.exit(1); }

const con = await tab(`${BASE}/console`);
await sleep(1600);
await con.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await sleep(300);

const layout = await con.eval(`(() => {
  const r = (s) => { const e=document.querySelector(s); if(!e) return null; const b=e.getBoundingClientRect(); return {top:Math.round(b.top),left:Math.round(b.left),w:Math.round(b.width),h:Math.round(b.height)}; };
  return { preview: r('#preview-band'), timeline: r('#timeline-band'), left: r('#panel-left'), right: r('#panel-right'), center: r('#center'), splV: r('#splitter-left'), splH: r('#splitter-center') };
})()`);
console.log('LAYOUT:', JSON.stringify(layout, null, 2));
const previewAboveTimeline = layout.preview && layout.timeline && layout.preview.top < layout.timeline.top && Math.abs(layout.timeline.top - (layout.preview.top + layout.preview.h)) < 10;
console.log('check preview-on-top/timeline-below:', previewAboveTimeline ? 'PASS' : 'FAIL');

// capture screenshot
const shot = await con.send('Page.captureScreenshot', { format: 'png' });
writeFileSync('test/shot-layout.png', Buffer.from(shot.result.data, 'base64'));
console.log('screenshot saved: test/shot-layout.png');

con.close(); chrome.kill();
process.exit(0);
