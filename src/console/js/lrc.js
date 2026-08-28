// LRC 歌词导入：解析 LRC 文本 + 弹窗收集导入选项，然后把歌词行作为字幕
// 素材写入指定时间线的指定轨道。
import { el } from './util.js';
import { formatTime } from './util.js';

// Parse LRC text -> { meta, offset, lines: [{time, text}] } (offset already applied).
export function parseLrc(text) {
  const meta = {};
  let offset = 0;
  const lines = [];
  const timeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const metaRe = /^\[([a-zA-Z]+):(.*)\]$/;

  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const times = [];
    let m;
    timeRe.lastIndex = 0;
    while ((m = timeRe.exec(raw))) {
      const mm = +m[1], ss = +m[2];
      const frac = m[3] ? +('0.' + m[3].padEnd(3, '0')) : 0;
      times.push(mm * 60 + ss + frac);
    }
    if (times.length) {
      const lyric = raw.replace(timeRe, '').trim();
      if (lyric) for (const t of times) lines.push({ time: t, text: lyric });
      continue;
    }
    const mm2 = raw.match(metaRe);
    if (mm2) {
      const key = mm2[1].toLowerCase();
      const val = mm2[2].trim();
      if (key === 'offset') offset = parseInt(val, 10) || 0;
      else meta[key] = val;
    }
  }
  lines.sort((a, b) => a.time - b.time);
  for (const ln of lines) ln.time = Math.max(0, ln.time + offset / 1000);
  return { meta, offset, lines };
}

export function openLrcImport(app) {
  const tl = app.getActiveTimeline();
  if (!tl) { app.toast('请先选择一条时间线'); return; }

  const ta = el('textarea', { rows: '10', placeholder: '在此粘贴 .lrc 歌词内容，或点击下方读取文件…' });
  const fileInput = el('input', { type: 'file', accept: '.lrc,.txt' });

  // timeline / track selects
  const tlSel = el('select', {});
  app.project.timelines.forEach((t) => tlSel.appendChild(el('option', { value: t.id, selected: t.id === app.activeTimelineId }, [t.name])));
  const trackSel = el('select', {});
  const refreshTrackSel = () => {
    const t = app.project.timelines.find((x) => x.id === tlSel.value);
    trackSel.innerHTML = '';
    (t?.tracks || []).forEach((tr, i) => trackSel.appendChild(el('option', { value: tr.id }, [`${i + 1}. ${tr.name}`])));
  };
  refreshTrackSel();
  tlSel.addEventListener('change', refreshTrackSel);

  const autoDur = el('input', { type: 'radio', name: 'lrc-dur', value: 'auto', checked: '' });
  const fixedDur = el('input', { type: 'radio', name: 'lrc-dur', value: 'fixed' });
  const fixedInput = el('input', { type: 'number', value: '4', min: '0.5', step: '0.5' });
  const offsetInput = el('input', { type: 'number', value: '0', step: '0.1' });

  const preview = el('div', { class: 'lrc-preview' }, ['尚未解析']);
  let parsed = null;

  const parseNow = () => {
    parsed = parseLrc(ta.value);
    if (!parsed.lines.length) { preview.textContent = '没有解析到任何歌词'; return; }
    const head = parsed.lines.slice(0, 5).map((l) => `${formatTime(l.time)}  ${l.text}`).join('\n');
    preview.textContent = `共 ${parsed.lines.length} 句歌词${parsed.offset ? `，LRC 自带偏移 ${parsed.offset}ms` : ''}\n${head}` + (parsed.lines.length > 5 ? '\n…' : '');
  };
  ta.addEventListener('input', parseNow);
  fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    const fr = new FileReader();
    fr.onload = () => { ta.value = fr.result; parseNow(); };
    fr.readAsText(f, 'utf-8');
  });

  const modal = el('div', { class: 'modal-backdrop' }, [
    el('div', { class: 'modal' }, [
      el('h3', {}, ['导入 LRC 歌词']),
      ta,
      el('div', { class: 'modal-row' }, [el('label', {}, ['或读取文件']), fileInput]),
      el('div', { class: 'modal-row' }, [el('label', {}, ['目标时间线']), tlSel]),
      el('div', { class: 'modal-row' }, [el('label', {}, ['目标轨道']), trackSel]),
      el('div', { class: 'modal-row' }, [
        el('label', {}, ['时长']),
        el('label', { class: 'inline' }, [autoDur, ' 按下一句间隔']),
        el('label', { class: 'inline' }, [fixedDur, ' 固定']),
        fixedInput, '秒',
      ]),
      el('div', { class: 'modal-row' }, [el('label', {}, ['手动偏移(秒)']), offsetInput]),
      preview,
      el('div', { class: 'modal-actions' }, [
        el('button', { class: 'btn', id: 'lrc-cancel' }, ['取消']),
        el('button', { class: 'btn primary', id: 'lrc-import' }, ['导入']),
      ]),
    ]),
  ]);

  document.body.appendChild(modal);

  modal.querySelector('#lrc-cancel').addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  modal.querySelector('#lrc-import').addEventListener('click', () => {
    if (!parsed || !parsed.lines.length) { app.toast('请先粘贴 LRC 并解析'); return; }
    const durMode = autoDur.checked ? 'auto' : 'fixed';
    app.addLrcClips(parsed.lines, {
      timelineId: tlSel.value,
      trackId: trackSel.value,
      durMode,
      fixedDur: +fixedInput.value || 4,
      extraOffset: +offsetInput.value || 0,
    });
    modal.remove();
  });

  ta.focus();
}
