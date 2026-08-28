// Shared subtitle styling helpers used by both the output renderer and the
// console live preview, guaranteeing WYSIWYG parity between the two.
import { defaultStyle } from './defaults.js';

// Deep-merge `override` onto `base` (override wins). Nested objects are merged
// recursively; arrays/scalars are replaced.
export function deepMerge(base = {}, override = {}) {
  const out = { ...base };
  for (const [k, v] of Object.entries(override || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)
      && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

// Effective style for a clip = full defaults <- track master <- clip override.
// Starting from full defaults guarantees every field is always defined (no
// "undefined" leaking into the editor or the renderer).
export function effectiveStyle(clip, track) {
  const base = deepMerge(defaultStyle(), (track && track.style) || {});
  const override = (clip && clip.style) || {};
  return deepMerge(base, override);
}

export function hexWithAlpha(hex, alpha) {
  let h = String(hex || '#000').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length !== 6) return `rgba(0,0,0,${alpha})`;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

// Signature of a style object, used to detect style changes for re-rendering.
export function styleSig(style) {
  return JSON.stringify(style);
}

// Horizontal translate dictated by alignment (单行“顶出去”的锚点方向).
function horizontalTx(style) {
  if (style.wrap === true) return '-50%';
  const align = style.align || 'center';
  if (align === 'left') return '0%';
  if (align === 'right') return '-100%';
  return '-50%';
}

// Apply an effective style object to a DOM element, scaled by `scale`
// (= stageHeight / 1080). Static positioning/typography only; the dynamic
// entry-transform/opacity/typewriter state is handled by applyClipVisual().
export function applySubtitleStyle(el, styleObj, scale) {
  const s = styleObj || {};
  const p = s.position || { x: 50, y: 88 };
  const wrap = s.wrap === true;

  el.style.left = `${p.x}%`;
  el.style.top = `${p.y}%`;
  const tx = horizontalTx(s);
  el.__baseTx = tx;
  el.style.transform = `translate(${tx}, -50%)`;

  el.style.fontFamily = s.fontFamily || 'sans-serif';
  el.style.fontSize = `${(s.fontSize || 72) * scale}px`;
  el.style.color = s.color || '#fff';
  el.style.whiteSpace = wrap ? 'pre-line' : 'nowrap';
  el.style.maxWidth = wrap ? `${s.maxWidthPercent || 90}%` : 'none';

  el.style.setProperty('--fw', String(s.fontWeight || 700));
  el.style.setProperty('--lh', String(s.lineHeight || 1.25));
  el.style.setProperty('--ls', `${(s.letterSpacing || 0) * scale}px`);
  el.style.setProperty('--maxw', `${s.maxWidthPercent || 90}%`);
  el.style.setProperty('--align', s.align || 'center');
  el.style.textTransform = s.uppercase ? 'uppercase' : 'none';

  // 描边 stroke (behind the fill) + 阴影 shadow
  const stroke = s.stroke || {};
  const shadow = s.shadow || {};
  if (stroke.enabled) {
    el.style.webkitTextStroke = `${(stroke.width || 0) * scale}px ${stroke.color || '#000'}`;
    el.style.paintOrder = 'stroke fill';
  } else {
    el.style.webkitTextStroke = '0px transparent';
    el.style.paintOrder = '';
  }
  if (shadow.enabled) {
    el.style.textShadow = `${(shadow.offsetX || 0) * scale}px ${(shadow.offsetY || 0) * scale}px ${(shadow.blur || 0) * scale}px ${shadow.color || '#000'}`;
  } else {
    el.style.textShadow = 'none';
  }

  // 背景
  const bg = s.background || {};
  if (bg.enabled) {
    el.style.backgroundColor = hexWithAlpha(bg.color || '#000', bg.opacity ?? 0.6);
    el.style.borderRadius = `${(bg.radius || 0) * scale}px`;
    const pad = (bg.padding || 0) * scale;
    el.style.padding = `${pad * 0.5}px ${pad}px`;
  } else {
    el.style.backgroundColor = 'transparent';
    el.style.padding = '0px';
  }
}

// Per-frame dynamic visual state for a clip at playhead `p`: opacity,
// entry transition transform/slide/zoom, and typewriter text reveal.
// `full` forces the final appearance (used by the console "selected" preview).
export function applyClipVisual(el, clip, style, p, scale, full = false) {
  const s = style || {};
  const start = clip.start;
  const end = start + (clip.duration || 0);
  const entry = s.entry || 'fade';
  const fadeIn = s.fadeIn ?? 0.4;
  const fadeOut = s.fadeOut ?? 0;
  const tx = el.__baseTx || horizontalTx(s);
  const text = clip.text || '';

  if (full) {
    el.style.opacity = '1';
    el.style.transform = `translate(${tx}, -50%)`;
    if (el.__text !== text) { el.textContent = text; el.__text = text; }
    return;
  }

  const prog = clamp01((p - start) / (fadeIn > 0 ? fadeIn : 0.0001));
  const inWindow = p >= start && p < end;

  // opacity
  let opacity = inWindow ? 1 : 0;
  if (inWindow) {
    if (entry === 'fade') opacity = prog;
    else if (entry === 'none' || entry === 'typewriter') opacity = 1;
    else opacity = prog;
    if (fadeOut > 0 && p > end - fadeOut) opacity = Math.min(opacity, clamp01((end - p) / fadeOut));
  }
  el.style.opacity = String(opacity);

  // entry transform
  let eff = '';
  if (inWindow && prog < 1) {
    const k = 1 - prog;
    if (entry === 'slide-up') eff = ` translateY(${(k * 60 * scale).toFixed(1)}px)`;
    else if (entry === 'slide-down') eff = ` translateY(${(-k * 60 * scale).toFixed(1)}px)`;
    else if (entry === 'slide-left') eff = ` translateX(${(k * 80 * scale).toFixed(1)}px)`;
    else if (entry === 'slide-right') eff = ` translateX(${(-k * 80 * scale).toFixed(1)}px)`;
    else if (entry === 'zoom') eff = ` scale(${(1 + k * 0.25).toFixed(3)})`;
  }
  el.style.transform = `translate(${tx}, -50%)${eff}`;

  // text reveal (typewriter reveals over the fadeIn window)
  if (entry === 'typewriter') {
    const show = Math.min(text.length, Math.round(text.length * prog));
    const revealed = text.slice(0, show);
    if (el.__text !== revealed) { el.textContent = revealed; el.__text = revealed; }
  } else {
    if (el.__text !== text) { el.textContent = text; el.__text = text; }
  }
}

// Opacity for a clip at playhead `p`, using the clip's timing and the
// effective style's fade values.
export function clipOpacity(clip, styleObj, p) {
  const s = styleObj || {};
  const start = clip.start;
  const end = start + (clip.duration || 0);
  const fadeIn = s.fadeIn || 0;
  const fadeOut = s.fadeOut || 0;
  if (p < start) return 0;
  if (fadeIn > 0 && p < start + fadeIn) return (p - start) / fadeIn;
  if (fadeOut > 0 && p > end - fadeOut) return (end - p) / fadeOut;
  return 1;
}
