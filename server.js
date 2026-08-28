// Entry point: HTTP server + REST + WebSocket hub.
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Store } from './src/server/store.js';
import { Hub } from './src/server/hub.js';
import { defaultTimeline } from './src/shared/defaults.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;

const PORT = process.env.PORT || 8091;

const app = express();
app.use(express.json({ limit: '10mb' }));

// ---- REST API (for initial load / debugging; console edits flow over WS) ----
app.get('/api/project', (req, res) => {
  res.json(store.project);
});
app.get('/api/timelines', (req, res) => {
  res.json(store.listTimelines());
});
app.post('/api/timelines', (req, res) => {
  const tl = defaultTimeline(req.body?.name);
  store.project.timelines.push(tl);
  store.scheduleSave();
  res.json(tl);
});
app.get('/api/timelines/:id', (req, res) => {
  const tl = store.getTimeline(req.params.id);
  if (!tl) return res.status(404).json({ error: 'not found' });
  res.json(tl);
});
app.delete('/api/timelines/:id', (req, res) => {
  const ok = store.deleteTimeline(req.params.id);
  res.json({ ok });
});

// ---- Static web apps ----
const consoleDir = path.join(ROOT, 'src', 'console');
const outputDir = path.join(ROOT, 'src', 'output');
const sharedDir = path.join(ROOT, 'src', 'shared');

app.use('/shared', express.static(sharedDir));
app.use('/console', express.static(consoleDir));
app.use('/output', express.static(outputDir));

app.get('/', (req, res) => res.redirect('/console'));
app.get('/console', (req, res) => res.sendFile(path.join(consoleDir, 'index.html')));
app.get('/output', (req, res) => res.sendFile(path.join(outputDir, 'index.html')));

const server = http.createServer(app);

const store = new Store(ROOT);
await store.init();

const hub = new Hub(store);
hub.attach(server);

server.listen(PORT, () => {
  console.log(`\n  BNDSTV 字幕叠加工具已启动`);
  console.log(`  控制台:  http://localhost:${PORT}/console`);
  console.log(`  输出画面: http://localhost:${PORT}/output`);
  console.log(`  (可用环境变量 PORT 更改端口)\n`);
});

// Graceful shutdown
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await store.save();
    server.close(() => process.exit(0));
  });
}
