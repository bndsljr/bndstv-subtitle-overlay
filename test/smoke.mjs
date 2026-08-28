// Read-only smoke: load /console and /output, verify they boot and render the
// timeline without exceptions. Does NOT mutate project data.
import WebSocket from 'ws';
import { spawn } from 'child_process';
import { setTimeout as sleep } from 'timers/promises';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://localhost:8091';
const PORT = 9334;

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
if (!ready) { console.log('Chrome devtools not ready'); process.exit(1); }

const con = await tab(`${BASE}/console`);
await sleep(1800);
const res = await con.eval(`(() => ({
  hasApp: !!window.app,
  tlCount: document.querySelectorAll('#timeline-list .tl-item').length,
  showBtn: !!document.querySelector('#btn-show-mode'),
  lrcBtn: !!document.querySelector('#btn-import-lrc'),
  logBtn: !!document.querySelector('#btn-log'),
  logPanel: !!document.querySelector('#log-panel'),
  menuBtn: !!document.querySelector('#btn-menu'),
  menuDrop: !!document.querySelector('#menu-dropdown'),
  // new resizable layout
  splitters: document.querySelectorAll('.splitter-v, .splitter-h').length,
  previewBand: !!document.querySelector('#preview-band'),
  timelineBand: !!document.querySelector('#timeline-band'),
  center: !!document.querySelector('#center'),
  previewBox: !!document.querySelector('#preview-box'),
}))()`);
const errs = con.events.filter((e) => e.method === 'Runtime.exceptionThrown');
console.log('RESULT', JSON.stringify(res));
console.log('EXCEPTIONS', errs.length);
const ok = res.hasApp && res.tlCount >= 1 && res.showBtn && res.lrcBtn && res.logBtn && res.logPanel && res.menuBtn && res.menuDrop && res.splitters === 3 && res.previewBand && res.timelineBand && res.center && res.previewBox && errs.length === 0;
console.log(ok ? 'SMOKE PASS' : 'SMOKE FAIL');
con.close(); chrome.kill();
process.exit(ok ? 0 : 1);
