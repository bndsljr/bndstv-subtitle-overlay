// Console live preview: shows either the selected clip (fixed) or the active
// clips at the current playhead. The preview stage matches the output
// resolution and is scaled to fit the small box. Uses the SAME styling helpers
// as the output renderer, so it is visually identical to the display screen.
import { applySubtitleStyle, applyClipVisual, effectiveStyle } from '/shared/subtitle.js';
import { clamp } from './util.js';

export class Preview {
  constructor(boxEl, stageEl) {
    this.box = boxEl;
    this.stage = stageEl;
    this.timeline = null;
    this.selectedClip = null;   // clip object (live reference)
    this.playhead = 0;
    this.mode = 'selected';     // 'selected' | 'playhead'
    this.dirty = true;
    this.clipEls = new Map();   // clipId -> element (for playhead mode)

    // drag to reposition the selected clip
    this.box.addEventListener('pointerdown', (e) => this.onPointerDown(e));
  }

  setTimeline(tl) {
    this.timeline = tl;
    this.dirty = true;
    this.layout();
  }

  setSelectedClip(clip) {
    this.selectedClip = clip;
    this.dirty = true;
  }

  setPlayhead(p) {
    this.playhead = p;
  }

  setMode(mode) {
    this.mode = mode;
    this.dirty = true;
  }

  trackForClip(clip) {
    if (!clip || !this.timeline) return null;
    for (const tr of this.timeline.tracks || []) {
      if ((tr.clips || []).some((c) => c.id === clip.id)) return tr;
    }
    return null;
  }

  layout() {
    if (!this.timeline) return;
    const out = this.timeline.output || {};
    const w = out.width || 1920;
    const h = out.height || 1080;
    this.stage.style.width = w + 'px';
    this.stage.style.height = h + 'px';
    this.stage.style.background = out.background === 'transparent' ? '#000' : out.background;
    this.scale();
  }

  scale() {
    const boxW = this.box.clientWidth || 300;
    const boxH = this.box.clientHeight || 200;
    const outW = (this.timeline?.output?.width) || 1920;
    const outH = (this.timeline?.output?.height) || 1080;
    const s = Math.min(boxW / outW, boxH / outH) || 1;
    this.stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  }

  render() {
    if (!this.timeline) return;
    const scale = ((this.timeline.output?.height) || 1080) / 1080;
    const used = new Set();

    if (this.mode === 'selected' && this.selectedClip) {
      const track = this.trackForClip(this.selectedClip);
      this.renderClip(this.selectedClip, track, this.selectedClip.start, scale, used, true);
    } else {
      const tracks = this.timeline.tracks || [];
      tracks.forEach((track, tIdx) => {
        (track.clips || []).forEach((clip) => {
          if (!clip.text) return;
          const end = clip.start + (clip.duration || 0);
          if (this.playhead >= clip.start && this.playhead < end) {
            this.renderClip(clip, track, this.playhead, scale, used, false);
          }
        });
      });
    }

    // clean up elements no longer shown
    for (const [id, el] of this.clipEls) {
      if (!used.has(id)) { el.remove(); this.clipEls.delete(id); }
    }
    this.dirty = false;
  }

  renderClip(clip, track, p, scale, used, isSelected) {
    const style = effectiveStyle(clip, track);
    let el = this.clipEls.get(clip.id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'clip';
      this.stage.appendChild(el);
      this.clipEls.set(clip.id, el);
    }
    used.add(clip.id);
    if (this.dirty) applySubtitleStyle(el, style, scale);
    applyClipVisual(el, clip, style, p, scale, isSelected);
  }

  onPointerDown(e) {
    if (this.mode !== 'selected' || !this.selectedClip) return;
    if (e.target !== this.stage && e.target !== this.box) return;
    e.preventDefault();
    // Ensure the clip has its own position override (seeded from the effective style).
    const eff = effectiveStyle(this.selectedClip, this.trackForClip(this.selectedClip));
    this.selectedClip.style = this.selectedClip.style || {};
    this.selectedClip.style.position = {
      x: eff.position?.x ?? 50,
      y: eff.position?.y ?? 88,
    };
    this.box.classList.add('dragging');
    const move = (ev) => {
      const rect = this.stage.getBoundingClientRect();
      const x = clamp(((ev.clientX - rect.left) / rect.width) * 100, 0, 100);
      const y = clamp(((ev.clientY - rect.top) / rect.height) * 100, 0, 100);
      this.selectedClip.style.position.x = Math.round(x * 10) / 10;
      this.selectedClip.style.position.y = Math.round(y * 10) / 10;
      this.dirty = true;
      this.render();
      this.onPositionChange && this.onPositionChange();
    };
    const up = () => {
      this.box.classList.remove('dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
}
