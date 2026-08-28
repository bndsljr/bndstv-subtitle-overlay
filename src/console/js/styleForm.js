// Reusable style form (fonts / color / bg / stroke / shadow / position / fade).
// Parameterized by:
//   read()         -> effective style snapshot used to populate the controls
//   set(path,val)  -> write a value into the source (partial clip override OR track master)
//   onChange()     -> called after each write
//   onApplyAll()   -> optional; adds a "套用到轨道全部素材" button (track master only)
//   extra          -> optional DOM node inserted at the top (e.g. clip text field)
import { el } from './util.js';

// CSS-safe single-family value: quote names that contain a space.
function fontValue(name) {
  return /[^A-Za-z0-9-]/.test(name) ? `"${name}"` : name;
}

// A curated list of commonly-installed cross-platform + CJK fonts.
const COMMON_FONTS = [
  'system-ui', 'sans-serif', 'serif', 'monospace', 'cursive', 'fantasy',
  'Arial', 'Arial Black', 'Helvetica', 'Helvetica Neue', 'Verdana', 'Tahoma',
  'Trebuchet MS', 'Georgia', 'Impact', 'Times New Roman', 'Courier New',
  'Calibri', 'Cambria', 'Consolas', 'Segoe UI', 'Lucida Grande', 'Menlo', 'Monaco',
  'Comic Sans MS', 'Snell Roundhand', 'Futura', 'Gill Sans',
  'PingFang SC', 'Kaiti SC', 'Kaiti', 'STKaiti', 'Kai', 'Songti SC', 'STSong', 'STSongti',
  'Heiti SC', 'STHeiti', 'Hiragino Sans GB', 'Microsoft YaHei', 'SimSun', 'SimHei', 'KaiTi',
  'SimKai', 'FangSong', 'Noto Sans SC', 'Noto Serif SC', 'Source Han Sans SC', 'Source Han Serif SC',
].map((name) => ({ label: name, value: fontValue(name) }));

// System fonts loaded from the Local Font Access API (cached across renders).
let SYSTEM_FONTS = []; // array of { label, value }

async function loadSystemFonts() {
  if (SYSTEM_FONTS.length) return { fonts: SYSTEM_FONTS, source: 'cache' };
  if (typeof window !== 'undefined' && typeof window.queryLocalFonts === 'function') {
    const list = await window.queryLocalFonts();
    const fams = [...new Set(list.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
    SYSTEM_FONTS = fams.map((name) => ({ label: name, value: fontValue(name) }));
    return { fonts: SYSTEM_FONTS, source: 'local' };
  }
  return { fonts: [], source: 'unsupported' };
}

function buildFontPicker(g, row, v, set, change) {
  const sel = el('select', { class: 'font-select' });
  const customInput = el('input', { type: 'text', placeholder: '输入字体名，如 Arial 或 思源黑体' });
  const customWrap = el('div', { class: 'f', style: 'display:none' }, [el('label', {}, ['自定义']), customInput]);
  const loadBtn = el('button', { class: 'btn mini' }, ['读取本机字体']);
  const hint = el('span', { class: 'hint font-hint' }, ['']);

  g.appendChild(row('字体', sel));
  g.appendChild(customWrap);
  g.appendChild(el('div', { class: 'f font-actions' }, [el('label', {}, [' ']), loadBtn, hint]));

  function allOptions() { return [...COMMON_FONTS, ...SYSTEM_FONTS]; }

  function repopulate(preferred) {
    const opts = allOptions();
    const prefIsKnown = !!preferred && opts.some((o) => o.value === preferred);
    // ensure the current value is selectable (e.g. a preset stack)
    const entries = prefIsKnown ? opts : [...opts, { label: preferred || '默认', value: preferred }];
    sel.innerHTML = '';
    for (const o of entries) sel.appendChild(el('option', { value: o.value }, [o.label]));
    sel.appendChild(el('option', { value: '__custom__' }, ['自定义字体…']));
    sel.value = preferred || '__custom__';
    customInput.value = preferred || '';
    toggleCustom(!prefIsKnown || sel.value === '__custom__');
  }

  function toggleCustom(show) {
    customWrap.style.display = show ? '' : 'none';
    if (show) customInput.focus();
  }

  sel.addEventListener('change', () => {
    const val = sel.value;
    if (val === '__custom__') { toggleCustom(true); return; }
    toggleCustom(false);
    deepSet(v, ['fontFamily'], val); set(['fontFamily'], val); change();
  });
  customInput.addEventListener('input', () => {
    deepSet(v, ['fontFamily'], customInput.value); set(['fontFamily'], customInput.value); change();
  });

  if (typeof window !== 'undefined' && typeof window.queryLocalFonts === 'function') {
    loadBtn.style.display = '';
  } else {
    loadBtn.style.display = 'none';
    hint.textContent = '当前浏览器不支持枚举本机字体';
  }
  loadBtn.addEventListener('click', async () => {
    loadBtn.disabled = true;
    try {
      const { fonts, source } = await loadSystemFonts();
      if (source === 'unsupported' || !fonts.length) {
        hint.textContent = '需 Chrome 并授权后才能读取本机字体';
      } else {
        hint.textContent = `已载入 ${fonts.length} 个本机字体`;
        repopulate(v.fontFamily);
      }
    } catch (e) {
      hint.textContent = '读取失败（未授权）';
    } finally {
      loadBtn.disabled = false;
    }
  });

  repopulate(v.fontFamily);
}

function deepSet(obj, path, value) {
  let cur = obj;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i];
    if (cur[k] == null || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  cur[path[path.length - 1]] = value;
}

export function buildStyleForm(container, { read, set, onChange, onApplyAll, extra }) {
  container.innerHTML = '';
  const v = read();

  const change = () => onChange();

  const grp = (title) => {
    const det = el('details', { class: 'editor-grp', open: '' }, [el('summary', {}, [title])]);
    container.appendChild(det);
    return det;
  };
  const row = (label, input, attrs = []) => {
    const f = el('div', { class: 'f' });
    f.appendChild(el('label', {}, [label]));
    for (const k of attrs) f.appendChild(k);
    f.appendChild(input);
    return f;
  };

  if (extra) container.appendChild(extra);

  // ---- 字体外观 ----
  const g2 = grp('字体外观');
  buildFontPicker(g2, row, v, set, change);

  const sizeNum = el('input', { type: 'number', min: '8', max: '400', step: '1' });
  const sizeRange = el('input', { type: 'range', min: '8', max: '300', step: '1' });
  sizeNum.value = v.fontSize; sizeRange.value = v.fontSize;
  const syncSize = () => { deepSet(v, ['fontSize'], +sizeNum.value); sizeRange.value = sizeNum.value; set(['fontSize'], +sizeNum.value); change(); };
  sizeNum.addEventListener('input', syncSize);
  sizeRange.addEventListener('input', () => { deepSet(v, ['fontSize'], +sizeRange.value); sizeNum.value = sizeRange.value; set(['fontSize'], +sizeRange.value); change(); });
  g2.appendChild(row('字号', sizeNum));
  g2.appendChild(el('div', { class: 'range-row' }, [sizeRange]));

  const wSel = el('select', {}, [100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => el('option', { value: String(w), selected: v.fontWeight === w }, [String(w)])));
  wSel.value = String(v.fontWeight);
  wSel.addEventListener('change', () => { deepSet(v, ['fontWeight'], +wSel.value); set(['fontWeight'], +wSel.value); change(); });
  g2.appendChild(row('字重', wSel));

  const color = el('input', { type: 'color' });
  color.value = v.color;
  color.addEventListener('input', () => { deepSet(v, ['color'], color.value); set(['color'], color.value); change(); });
  g2.appendChild(row('颜色', color));

  const upper = el('input', { type: 'checkbox' });
  upper.checked = v.uppercase;
  upper.addEventListener('change', () => { deepSet(v, ['uppercase'], upper.checked); set(['uppercase'], upper.checked); change(); });
  g2.appendChild(row('大写', upper));

  const wrap = el('input', { type: 'checkbox' });
  wrap.checked = v.wrap === true;
  wrap.addEventListener('change', () => { deepSet(v, ['wrap'], wrap.checked); set(['wrap'], wrap.checked); change(); });
  g2.appendChild(row('自动换行', wrap));
  const wrapHint = el('div', { class: 'f hint-row' }, [el('label', {}, [' ']), el('span', { class: 'hint' }, ['关闭＝单行不换行，长字幕直接顶出去'])]);
  g2.appendChild(wrapHint);

  const alignWrap = el('div', { class: 'f' });
  alignWrap.appendChild(el('label', {}, ['对齐']));
  const alignBox = el('div', { class: 'preview-modes' });
  [['left', '左'], ['center', '中'], ['right', '右']].forEach(([val, label]) => {
    const b = el('button', { class: 'btn mini mode' + (v.align === val ? ' active' : '') }, [label]);
    b.addEventListener('click', () => { deepSet(v, ['align'], val); set(['align'], val); alignBox.querySelectorAll('.mode').forEach((n) => n.classList.remove('active')); b.classList.add('active'); change(); });
    alignBox.appendChild(b);
  });
  alignWrap.appendChild(alignBox);
  g2.appendChild(alignWrap);

  const lh = el('input', { type: 'number', min: '0.8', max: '2.5', step: '0.05' });
  lh.value = v.lineHeight;
  lh.addEventListener('input', () => { deepSet(v, ['lineHeight'], +lh.value); set(['lineHeight'], +lh.value); change(); });
  g2.appendChild(row('行高', lh));

  const ls = el('input', { type: 'number', min: '0', max: '200', step: '1' });
  ls.value = v.letterSpacing;
  ls.addEventListener('input', () => { deepSet(v, ['letterSpacing'], +ls.value); set(['letterSpacing'], +ls.value); change(); });
  g2.appendChild(row('字距', ls));

  const mw = el('input', { type: 'number', min: '10', max: '100', step: '1' });
  mw.value = v.maxWidthPercent;
  mw.addEventListener('input', () => { deepSet(v, ['maxWidthPercent'], +mw.value); set(['maxWidthPercent'], +mw.value); change(); });
  g2.appendChild(row('最大宽%', mw));

  // ---- 位置 ----
  const g3 = grp('位置');
  const mkPos = (axis, label) => {
    const num = el('input', { type: 'number', min: '0', max: '100', step: '0.5' });
    const rng = el('input', { type: 'range', min: '0', max: '100', step: '0.5' });
    num.value = v.position[axis]; rng.value = v.position[axis];
    const sync = () => { deepSet(v, ['position', axis], +num.value); rng.value = num.value; set(['position', axis], +num.value); change(); };
    num.addEventListener('input', sync);
    rng.addEventListener('input', () => { deepSet(v, ['position', axis], +rng.value); num.value = rng.value; set(['position', axis], +rng.value); change(); });
    g3.appendChild(row(label, num));
    g3.appendChild(el('div', { class: 'range-row' }, [rng]));
  };
  mkPos('x', '水平 %');
  mkPos('y', '垂直 %');

  // ---- 背景 ----
  const g4 = grp('背景');
  const bgEn = el('input', { type: 'checkbox' });
  bgEn.checked = v.background.enabled;
  bgEn.addEventListener('change', () => { deepSet(v, ['background', 'enabled'], bgEn.checked); set(['background', 'enabled'], bgEn.checked); change(); });
  g4.appendChild(row('启用', bgEn));
  const bgColor = el('input', { type: 'color' });
  bgColor.value = v.background.color;
  bgColor.addEventListener('input', () => { deepSet(v, ['background', 'color'], bgColor.value); set(['background', 'color'], bgColor.value); change(); });
  g4.appendChild(row('颜色', bgColor));
  const bgOp = el('input', { type: 'range', min: '0', max: '1', step: '0.05' });
  bgOp.value = v.background.opacity;
  const bgOpNum = el('input', { type: 'number', min: '0', max: '1', step: '0.05' });
  bgOpNum.value = v.background.opacity;
  const syncBgOp = () => { deepSet(v, ['background', 'opacity'], +bgOpNum.value); bgOp.value = bgOpNum.value; set(['background', 'opacity'], +bgOpNum.value); change(); };
  bgOpNum.addEventListener('input', syncBgOp);
  bgOp.addEventListener('input', () => { deepSet(v, ['background', 'opacity'], +bgOp.value); bgOpNum.value = bgOp.value; set(['background', 'opacity'], +bgOp.value); change(); });
  g4.appendChild(row('不透明度', bgOpNum));
  g4.appendChild(el('div', { class: 'range-row' }, [bgOp]));
  const bgPad = el('input', { type: 'number', min: '0', max: '200', step: '1' });
  bgPad.value = v.background.padding;
  bgPad.addEventListener('input', () => { deepSet(v, ['background', 'padding'], +bgPad.value); set(['background', 'padding'], +bgPad.value); change(); });
  g4.appendChild(row('内边距', bgPad));
  const bgRad = el('input', { type: 'number', min: '0', max: '200', step: '1' });
  bgRad.value = v.background.radius;
  bgRad.addEventListener('input', () => { deepSet(v, ['background', 'radius'], +bgRad.value); set(['background', 'radius'], +bgRad.value); change(); });
  g4.appendChild(row('圆角', bgRad));

  // ---- 描边 ----
  const g5 = grp('描边');
  const stEn = el('input', { type: 'checkbox' });
  stEn.checked = v.stroke.enabled;
  stEn.addEventListener('change', () => { deepSet(v, ['stroke', 'enabled'], stEn.checked); set(['stroke', 'enabled'], stEn.checked); change(); });
  g5.appendChild(row('启用', stEn));
  const stColor = el('input', { type: 'color' });
  stColor.value = v.stroke.color;
  stColor.addEventListener('input', () => { deepSet(v, ['stroke', 'color'], stColor.value); set(['stroke', 'color'], stColor.value); change(); });
  g5.appendChild(row('颜色', stColor));
  const stW = el('input', { type: 'number', min: '0', max: '80', step: '1' });
  stW.value = v.stroke.width;
  stW.addEventListener('input', () => { deepSet(v, ['stroke', 'width'], +stW.value); set(['stroke', 'width'], +stW.value); change(); });
  g5.appendChild(row('宽度', stW));

  // ---- 阴影 ----
  const g6 = grp('阴影');
  const shEn = el('input', { type: 'checkbox' });
  shEn.checked = v.shadow.enabled;
  shEn.addEventListener('change', () => { deepSet(v, ['shadow', 'enabled'], shEn.checked); set(['shadow', 'enabled'], shEn.checked); change(); });
  g6.appendChild(row('启用', shEn));
  const shColor = el('input', { type: 'color' });
  shColor.value = v.shadow.color;
  shColor.addEventListener('input', () => { deepSet(v, ['shadow', 'color'], shColor.value); set(['shadow', 'color'], shColor.value); change(); });
  g6.appendChild(row('颜色', shColor));
  const shBlur = el('input', { type: 'number', min: '0', max: '80', step: '1' });
  shBlur.value = v.shadow.blur;
  shBlur.addEventListener('input', () => { deepSet(v, ['shadow', 'blur'], +shBlur.value); set(['shadow', 'blur'], +shBlur.value); change(); });
  g6.appendChild(row('模糊', shBlur));
  const shOx = el('input', { type: 'number', min: '-80', max: '80', step: '1' });
  shOx.value = v.shadow.offsetX;
  shOx.addEventListener('input', () => { deepSet(v, ['shadow', 'offsetX'], +shOx.value); set(['shadow', 'offsetX'], +shOx.value); change(); });
  g6.appendChild(row('水平偏移', shOx));
  const shOy = el('input', { type: 'number', min: '-80', max: '80', step: '1' });
  shOy.value = v.shadow.offsetY;
  shOy.addEventListener('input', () => { deepSet(v, ['shadow', 'offsetY'], +shOy.value); set(['shadow', 'offsetY'], +shOy.value); change(); });
  g6.appendChild(row('垂直偏移', shOy));

  // ---- 出现效果 ----
  const g7 = grp('出现效果');
  const ENTRY_OPTS = [
    ['fade', '淡入淡出（默认）'],
    ['typewriter', '逐字出现'],
    ['none', '直接出现'],
    ['slide-up', '上滑进入'],
    ['slide-down', '下滑进入'],
    ['slide-left', '左滑进入'],
    ['slide-right', '右滑进入'],
    ['zoom', '放大进入'],
  ];
  const entrySel = el('select', {}, ENTRY_OPTS.map(([val, label]) => el('option', { value: val, selected: v.entry === val }, [label])));
  entrySel.value = v.entry || 'fade';
  entrySel.addEventListener('change', () => { deepSet(v, ['entry'], entrySel.value); set(['entry'], entrySel.value); change(); });
  g7.appendChild(row('效果', entrySel));

  const fIn = el('input', { type: 'number', min: '0', max: '10', step: '0.1' });
  fIn.value = v.fadeIn;
  fIn.addEventListener('input', () => { deepSet(v, ['fadeIn'], +fIn.value); set(['fadeIn'], +fIn.value); change(); });
  g7.appendChild(row('进场时长 (秒)', fIn));
  const fOut = el('input', { type: 'number', min: '0', max: '10', step: '0.1' });
  fOut.value = v.fadeOut;
  fOut.addEventListener('input', () => { deepSet(v, ['fadeOut'], +fOut.value); set(['fadeOut'], +fOut.value); change(); });
  g7.appendChild(row('退场时长 (秒)', fOut));
  g7.appendChild(el('div', { class: 'f hint-row' }, [el('label', {}, [' ']), el('span', { class: 'hint' }, ['逐字等效果以「进场时长」为出现过程'])]));

  if (onApplyAll) {
    const applyBtn = el('button', { class: 'btn primary apply-all' }, ['套用到该轨道全部素材']);
    applyBtn.addEventListener('click', () => { onApplyAll(); change(); });
    container.appendChild(el('div', { class: 'editor-apply' }, [applyBtn]));
  }
}
