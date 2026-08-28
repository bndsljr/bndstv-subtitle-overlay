// Protocol integration test: simulate a console + output over WS and verify
// handshake, project broadcast, and playback sync.
import WebSocket from 'ws';

const URL = 'ws://localhost:8091/ws';
const results = [];
const ok = (name, cond) => { results.push([cond ? 'PASS' : 'FAIL', name]); if (!cond) process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const output = new WebSocket(URL);
const consoleW = new WebSocket(URL);
let project = null;
let timelineId = null;

// ---- output ----
const outMsgs = [];
output.on('open', () => output.send(JSON.stringify({ type: 'hello', role: 'output', clientId: 'out_test' })));
output.on('message', (d) => {
  const m = JSON.parse(d.toString());
  outMsgs.push(m);
});
outTest: output.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.type === 'hello-ack') project = m.project;
});

// ---- console ----
let conAck = null;
let gotProjectUpdate = null;
consoleW.on('open', () => consoleW.send(JSON.stringify({ type: 'hello', role: 'console', clientId: 'con_test' })));
consoleW.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.type === 'hello-ack') conAck = m;
});

await wait(200);

ok('console got hello-ack', !!conAck && Array.isArray(conAck.project.timelines));
ok('output got hello-ack', !!project);
timelineId = (conAck && conAck.project.timelines[0] && conAck.project.timelines[0].id) || null;
output.send(JSON.stringify({ type: 'hello', role: 'output', clientId: 'out_test2' }));
await wait(100);

// console sends play
outMsgs.length = 0;
consoleW.send(JSON.stringify({ type: 'play', timelineId, playhead: 0 }));
await wait(400);
const playbackMsg = outMsgs.find((m) => m.type === 'playback');
ok('output received playback(play)', !!(playbackMsg && playbackMsg.playing === true));

// console sends pause
outMsgs.length = 0;
consoleW.send(JSON.stringify({ type: 'pause', timelineId, playhead: 3 }));
await wait(200);
const pauseMsg = outMsgs.find((m) => m.type === 'playback');
ok('output received playback(pause)', !!(pauseMsg && pauseMsg.playing === false && Math.round(pauseMsg.playhead) === 3));

// console sends project-update -> output broadcast (using an ISOLATED timeline
// so the user's real project is never mutated)
outMsgs.length = 0;
const orig = JSON.parse(JSON.stringify(conAck.project));
const patched = JSON.parse(JSON.stringify(orig));
const testTl = JSON.parse(JSON.stringify(orig.timelines[0]));
testTl.id = 'tl_test_protocol';
testTl.name = '改名测试';
patched.timelines.push(testTl);
consoleW.send(JSON.stringify({ type: 'project-update', project: patched, sourceId: 'con_test' }));
await wait(200);
const pu = outMsgs.find((m) => m.type === 'project-update');
const gotTest = pu && pu.project && pu.project.timelines.find((t) => t.id === 'tl_test_protocol');
ok('output received project-update', !!(gotTest && gotTest.name === '改名测试'));

// verify server persisted the isolated timeline
const http = await fetch('http://localhost:8091/api/project').then((r) => r.json());
ok('server persisted project-update', !!http.timelines.find((t) => t.id === 'tl_test_protocol' && t.name === '改名测试'));

// restore the original project so the user's data is untouched
consoleW.send(JSON.stringify({ type: 'project-update', project: orig, sourceId: 'con_test' }));
await wait(200);
const http2 = await fetch('http://localhost:8091/api/project').then((r) => r.json());
ok('original project restored', http2.timelines.length === orig.timelines.length && !http2.timelines.some((t) => t.id === 'tl_test_protocol'));

for (const [st, name] of results) console.log(`  ${st}  ${name}`);
console.log(results.every(([s]) => s === 'PASS') ? '\nALL PASS' : '\nSOME FAILED');
output.close(); consoleW.close();
