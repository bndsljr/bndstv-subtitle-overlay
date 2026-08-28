// Output renderer: given a project (timelines) and playback session, draw the
// active subtitle clips in real time. Styles are scaled relative to a 1080p
// reference height so subtitles keep their relative size at any resolution.
import { applySubtitleStyle, applyClipVisual, effectiveStyle, styleSig } from '/shared/subtitle.js';

const REF_H = 1080;

export class OutputRenderer {
  constructor(viewportEl, stageEl, statusEl) {
    this.viewportEl = viewportEl;
    this.stageEl = stageEl;
    this.statusEl = statusEl;
    this.project = null;
    this.session = { playing: false, playhead: 0, timelineId: null };
    this.timeline = null;      // resolved active timeline
    this.clipEls = new Map();  // clipId -> element
    this.version = 0;          // bump on style/project changes
    this.stageW = 0;
    this.stageH = 0;
  }

  setStatus({ connected }) {
    if (!this.statusEl) return;
    document.body.classList.toggle('debug', new URLSearchParams(location.search).get('debug') === '1');
    this.statusEl.textContent = connected ? '已连接' : '离线';
    this.statusEl.classList.toggle('off', !connected);
  }

  setProject(project, activeTimelineId) {
    if (activeTimelineId) this.activeTimelineId = activeTimelineId;
    this.project = project;
    this.version++;
    this.resolveTimeline();
  }

  setSession(session) {
    this.session = session || this.session;
    this.resolveTimeline();
  }

  resolveTimeline() {
    if (!this.project) return;
    // Prefer the playing timeline, then the console's active timeline, then the first.
    const id = (this.session && this.session.timelineId) || this.activeTimelineId;
    this.timeline = this.project.timelines.find((t) => t.id === id)
      || this.project.timelines[0] || null;
    this.applyStageSize();
  }

  applyStageSize() {
    if (!this.timeline) return;
    const out = this.timeline.output || {};
    const w = out.width || 1920;
    const h = out.height || 1080;
    if (w === this.stageW && h === this.stageH) return;
    this.stageW = w;
    this.stageH = h;
    this.stageEl.style.width = w + 'px';
    this.stageEl.style.height = h + 'px';
    this.applyBackground();
    this.updateScale();
  }

  applyBackground() {
    const bg = (this.timeline && this.timeline.output && this.timeline.output.background) || 'transparent';
    document.body.dataset.bg = bg === 'transparent' ? 'transparent' : 'color';
    this.stageEl.style.background = bg === 'transparent' ? 'transparent' : bg;
    document.body.style.background = bg === 'transparent' ? 'transparent' : bg;
  }

  updateScale() {
    const scale = Math.min(this.viewportEl.clientWidth / this.stageW,
      this.viewportEl.clientHeight / this.stageH) || 1;
    this.stageEl.style.transform = `scale(${scale})`;
  }

  // Per-frame draw. `playhead` is in seconds.
  render(playhead) {
    if (!this.timeline) return;
    const scale = this.stageH / REF_H;

    // Gather active clips across all tracks, in track order (top of DOM = later track).
    const active = [];
    const tracks = this.timeline.tracks || [];
    tracks.forEach((track, tIdx) => {
      (track.clips || []).forEach((clip) => {
        if (!clip.text) return;
        const start = clip.start;
        const end = start + (clip.duration || 0);
        if (playhead >= start && playhead < end) {
          active.push({ clip, track, z: tIdx });
        }
      });
    });

    // Remove elements for clips no longer active.
    const activeIds = new Set(active.map((a) => a.clip.id));
    for (const [id, el] of this.clipEls) {
      if (!activeIds.has(id)) {
        el.remove();
        this.clipEls.delete(id);
      }
    }

    // Add/update active clips.
    for (const { clip, track, z } of active) {
      const style = effectiveStyle(clip, track);
      let el = this.clipEls.get(clip.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'clip';
        this.stageEl.appendChild(el);
        this.clipEls.set(clip.id, el);
        el.__applied = -1;
      }
      if (el.__applied !== this.version || el.__styleSig !== styleSig(style)) {
        applySubtitleStyle(el, style, scale);
        el.__applied = this.version;
        el.__styleSig = styleSig(style);
      }
      el.style.zIndex = String(z);
      applyClipVisual(el, clip, style, playhead, scale);
    }
  }
}
