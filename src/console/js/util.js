// Small shared helpers for the console app.

export function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function formatTime(sec) {
  sec = Math.max(0, Math.floor(sec * 100) / 100);
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

let __uid = 0;
export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}${(++__uid).toString(36)}`;
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'html') node.innerHTML = v;
    else node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) {
    if (c == null) continue;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

export function debounce(fn, ms = 150) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

// Convert a px size for a given output height relative to the 1080 reference.
export function pxForHeight(px, refH) {
  return (px / 1080) * refH;
}
