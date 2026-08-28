// Verify the config menu: opens, and export produces a valid downloadable JSON.
// Also verify import rejects a malformed file without touching the project.
import WebSocket from 'ws';
import { spawn } from 'child_process';
import { setTimeout as sleep } from 'timers/promises';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://localhost:8091';
const PORT = 9359;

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
await sleep(1700);
const results = [];
const ok = (n, c) => results.push([c ? 'PASS' : 'FAIL', n]);

// menu present + opens
const menu = await con.eval(`(() => {
  const btn = document.querySelector('#btn-menu');
  const drop = document.querySelector('#menu-dropdown');
  btn.click();
  const opened = drop.classList.contains('open');
  document.body.click();
  const closed = !drop.classList.contains('open');
  return { opened, closed };
})()`);
ok('menu button exists and dropdown opens/closes', menu.opened && menu.closed);

// export produces a valid downloadable JSON (capture the blob text)
const exportRes = await con.eval(`(async () => {
  let captured = null;
  const origCreate = URL.createObjectURL;
  URL.createObjectURL = (blob) => { captured = blob; return 'blob:x'; };
  const origRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = () => {};
  window.app.exportConfig();
  await new Promise(r => setTimeout(r, 200));
  URL.createObjectURL = origCreate; URL.revokeObjectURL = origRevoke;
  if (!captured) return { ok:false };
  const text = await captured.text();
  const parsed = JSON.parse(text);
  return { ok: true, hasApp: parsed.app === 'bndstv-subtitle-overlay', tlCount: (parsed.project && parsed.project.timelines.length) || 0 };
})()`);
ok('export produces a valid config JSON (project)', exportRes.ok && exportRes.hasApp && exportRes.tlCount >= 1);

// import rejects a malformed file without changing the project
const importRes = await con.eval(`(async () => {
  const before = window.app.project.timelines.length;
  const beforeTl = window.app.project.timelines[0].name;
  window.confirm = () => true;
  const file = new File(['{"not":"a project"}'], 'bad.json', { type: 'application/json' });
  window.app.importConfigFile(file);
  await new Promise(r => setTimeout(r, 300));
  return { before, after: window.app.project.timelines.length, name: window.app.project.timelines[0].name, beforeTl, toast: document.querySelector('#toast').textContent };
})()`);
ok('import rejects malformed file (project unchanged)', importRes.before === importRes.after && importRes.name === importRes.beforeTl && /导入失败/.test(importRes.toast));

con.close(); chrome.kill();
console.log('\n--- config menu ---');
for (const [s, n] of results) console.log(`  ${s}  ${n}`);
process.exit(results.every(([s]) => s === 'PASS') ? 0 : 1);
