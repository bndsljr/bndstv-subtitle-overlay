// Track master style editor: the "总控" that sets the base style for every
// clip on the track. Individual clips inherit it unless they override fields.
import { buildStyleForm } from './styleForm.js';
import { defaultStyle } from '/shared/defaults.js';
import { deepMerge } from '/shared/subtitle.js';
import { el } from './util.js';

export class TrackMasterEditor {
  constructor(container, opt = {}) {
    this.container = container;   // form sub-container
    this.onChange = opt.onChange || (() => {});
    this.onApplyAll = opt.onApplyAll || (() => {});
    this.track = null;
  }

  setTrack(track) {
    this.track = track;
    this.render();
  }

  clear() {
    this.track = null;
    this.container.innerHTML = '';
    this.container.appendChild(el('div', { class: 'editor-empty' }, ['在左侧点选一条轨道，即可设置整条轨道的字体/大小/位置/对齐等总控样式']));
  }

  render() {
    this.container.innerHTML = '';
    if (!this.track) { this.clear(); return; }
    // Normalize the master so it always carries every field (no "undefined").
    this.track.style = deepMerge(defaultStyle(), this.track.style || {});

    buildStyleForm(this.container, {
      read: () => this.track.style,
      set: (path, value) => {
        let cur = this.track.style;
        for (let i = 0; i < path.length - 1; i++) {
          const k = path[i];
          if (cur[k] == null || typeof cur[k] !== 'object') cur[k] = {};
          cur = cur[k];
        }
        cur[path[path.length - 1]] = value;
      },
      onChange: () => this.onChange(),
      onApplyAll: () => this.onApplyAll(),
    });
  }
}
