// Lightweight client-side logger. Buffers lines in memory (for the console log
// panel and for the assistant to read via DevTools) and mirrors to console.log.
let logs = [];
export function log(tag, ...args) {
  const parts = args.map((a) => (a && typeof a === 'object' ? JSON.stringify(a) : a));
  const line = `[${tag}] ${parts.join(' ')}`;
  try { logs.push(`${new Date().toLocaleTimeString()} ${line}`); if (logs.length > 1000) logs.shift(); } catch {}
  try { console.log(line); } catch {}
}
export function getLogs() { return logs; }
export function clearLogs() { logs = []; }
