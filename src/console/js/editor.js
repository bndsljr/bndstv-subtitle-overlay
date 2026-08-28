// Clip property / style editor (right panel). The clip renders with an
// EFFECTIVE style = track master (base) + clip partial override. This editor
// shows the effective style but writes overrides into the clip's own style.
import { buildStyleForm } from './styleForm.js';
import { effectiveStyle } from '/shared/subtitle.js';
import { el } from './util.js';

export class Editor {
  constructor(container, opt = {}) {
    this.container = container;
    this.onChange = opt.onChange || (() => {});
    this.clip = null;
    this.track = null;
  }

  setClip(clip, track) {
    this.clip = clip;
    this.track = track;
    this.render();
  }

  clear() {
    this.clip = null;
    this.track = null;
    this.container.innerHTML = '';
    this.container.appendChild(el('div', { class: 'editor-empty' }, [
      '选中一个字幕素材，可在此编辑它的文字与样式',
    ]));
  }

  render() {
    this.container.innerHTML = '';
    if (!this.clip) { this.clear(); return; }

    // ---- 文字 (clip-specific) ----
    const ta = el('textarea', { rows: '2', placeholder: '字幕文字内容' });
    ta.value = this.clip.text;
    ta.addEventListener('input', () => { this.clip.text = ta.value; this.onChange(); });
    const textGroup = el('details', { class: 'editor-grp', open: '' }, [
      el('summary', {}, ['文字']),
      el('div', { class: 'f' }, [el('label', {}, ['内容']), ta]),
    ]);

    buildStyleForm(this.container, {
      extra: textGroup,
      read: () => effectiveStyle(this.clip, this.track),
      set: (path, value) => this.setOverride(path, value),
      onChange: () => this.onChange(),
    });
  }

  // Write a partial override into the clip's own style.
  setOverride(path, value) {
    if (!this.clip.style) this.clip.style = {};
    let cur = this.clip.style;
    for (let i = 0; i < path.length - 1; i++) {
      const k = path[i];
      if (cur[k] == null || typeof cur[k] !== 'object') cur[k] = {};
      cur = cur[k];
    }
    cur[path[path.length - 1]] = value;
  }
}
