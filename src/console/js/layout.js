// Resizable split layout for the console: left panel width, right panel width,
// and the preview/timeline vertical split. Sizes persist in localStorage.
export function setupSplitters(onChange) {
  const KEY = 'bndstv.layout';
  const store = { left: 240, right: 360, previewH: 46 };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (saved.left) store.left = saved.left;
    if (saved.right) store.right = saved.right;
    if (saved.previewH) store.previewH = saved.previewH;
  } catch {}

  const leftEl = document.getElementById('panel-left');
  const rightEl = document.getElementById('panel-right');
  const previewEl = document.getElementById('preview-band');
  const centerEl = document.getElementById('center');

  function apply() {
    leftEl.style.flexBasis = store.left + 'px';
    rightEl.style.flexBasis = store.right + 'px';
    previewEl.style.flexBasis = store.previewH + '%';
    try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {}
    if (onChange) onChange();
  }

  function divider(handleId, onDrag) {
    const handle = document.getElementById(handleId);
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handle.classList.add('dragging');
      document.body.classList.add('resizing');
      const onMove = (ev) => onDrag(ev);
      const onUp = () => {
        handle.classList.remove('dragging');
        document.body.classList.remove('resizing');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  divider('splitter-left', (ev) => {
    store.left = Math.max(160, Math.min(600, ev.clientX - leftEl.getBoundingClientRect().left));
    apply();
  });
  divider('splitter-right', (ev) => {
    store.right = Math.max(260, Math.min(700, rightEl.getBoundingClientRect().right - ev.clientX));
    apply();
  });
  divider('splitter-center', (ev) => {
    const r = centerEl.getBoundingClientRect();
    store.previewH = Math.max(15, Math.min(85, ((ev.clientY - r.top) / r.height) * 100));
    apply();
  });

  apply();
}
