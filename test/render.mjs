// Headless Chrome render verification of the output renderer via the harness.
// (The live console/WS behavior is covered separately by test/cdp.mjs.)
import { spawn } from 'child_process';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://localhost:8091';

function chromeDump(url, budget = 5000) {
  return new Promise((resolve) => {
    const args = [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
      `--virtual-time-budget=${budget}`, '--dump-dom', url,
    ];
    const p = spawn(CHROME, args);
    let stdout = '', stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    p.on('close', () => resolve({ stdout, stderr }));
  });
}

const results = [];
const ok = (name, cond) => { results.push([cond ? 'PASS' : 'FAIL', name]); };

// ---- render harness (WS-independent, deterministic) ----
{
  const { stdout, stderr } = await chromeDump(`${BASE}/console/test-harness.html`);
  const m = stdout.match(/data-result="([^"]*)"/);
  const dataResult = m ? m[1] : null;
  if (dataResult) {
    for (const part of dataResult.split(';')) ok(`renderer: ${part.split('|')[1]}`, part.startsWith('PASS'));
  } else {
    ok('renderer: harness produced a result', false);
  }
  ok('renderer: no JS errors', !/(Uncaught|:CONSOLE.*error|TypeError|ReferenceError)/i.test(stderr));
  if (/(Uncaught|:CONSOLE.*error)/i.test(stderr)) console.log('CONSOLE ERR:\n' + stderr.split('\n').filter((l) => /Uncaught|CONSOLE|error/i.test(l)).join('\n'));
}

console.log('\n--- results ---');
for (const [s, n] of results) console.log(`  ${s}  ${n}`);
console.log('\n' + (results.every(([s]) => s === 'PASS') ? 'ALL PASS' : 'SOME ISSUES'));
process.exit(results.every(([s]) => s === 'PASS') ? 0 : 1);
