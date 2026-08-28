// LRC parser unit test (pure logic, runs in Node).
import { parseLrc } from '../src/console/js/lrc.js';

const results = [];
const ok = (n, c) => { results.push([c ? 'PASS' : 'FAIL', n]); };

const sample = `[ti:示例歌曲]
[ar:某歌手]
[offset:+500]
[00:10.00]第一句歌词
[00:13.50]第二句歌词
[00:12.00]提前出现的重复词
[00:18.2][00:40.5]重复出现两次的一句
[02:00.00]最后一句`;

const r = parseLrc(sample);
ok('meta title parsed', r.meta.ti === '示例歌曲');
ok('meta artist parsed', r.meta.ar === '某歌手');
ok('offset parsed', r.offset === 500);
// entries: 1 + 1 + 1 + 2 + 1 = 6
ok('line count (incl duplicates)', r.lines.length === 6);
// offset 500ms applied: 00:10.00 -> 10.5
ok('offset applied', Math.abs(r.lines[0].time - 10.5) < 0.001);
ok('lyric text kept', r.lines[0].text === '第一句歌词');
const dup = r.lines.filter((l) => l.text === '重复出现两次的一句');
ok('multiple timestamps expanded', dup.length === 2);
const second = r.lines.find((l) => l.text === '第二句歌词');
ok('fractional hundredths parsed', second && Math.abs(second.time - 14.0) < 0.001);
ok('sorted by time', r.lines.every((l, i) => i === 0 || l.time >= r.lines[i - 1].time));

console.log('\n--- lrc parser ---');
for (const [s, n] of results) console.log(`  ${s}  ${n}`);
process.exit(results.every(([s]) => s === 'PASS') ? 0 : 1);
