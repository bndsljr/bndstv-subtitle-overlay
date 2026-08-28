// Detect which candidate font-family names actually resolve (are installed) on
// this machine, using the browser's document.fonts.check().
import WebSocket from 'ws';
import { spawn } from 'child_process';
import { setTimeout as sleep } from 'timers/promises';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://localhost:8091';
const PORT = 9351;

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

const names = ['KaiTi', 'SimKai', 'Kaiti SC', 'STKaiti', 'Kai', 'Songti SC', 'STSong', 'STSongti', 'Heiti SC', 'STHeiti', 'SimHei', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', 'Arial', 'Courier New', 'Alibaba PuHuiTi 3.0'];
const res = await con.eval(`(() => {
  const out = {};
  for (const n of ${JSON.stringify(names)}) {
    try { out[n] = document.fonts.check('16px "' + n + '"'); } catch (e) { out[n] = 'err:' + e.message; }
  }
  return out;
})()`);
for (const [n, ok] of Object.entries(res)) console.log((ok ? 'YES  ' : 'no   ') + n);
console.log('---');
console.log('queryLocalFonts available:', await con.eval(`typeof window.queryLocalFonts`));

con.close(); chrome.kill();
process.exit(0);
