// Timeline editor widget: renders ruler + tracks + clips + playhead. Supports
// single/multi selection (rubber-band & ctrl-click), group move, resize,
// scrubbing, and creating clips by double-clicking the empty track area.
import { clamp, formatTime, el } from './util.js';
import { defaultClip } from '/shared/defaults.js';

export class TimelineEditor {
  constructor(rootEl, scrollEl, opt = {}) {
    this.root = rootEl;              // #timeline
    this.scrollEl = scrollEl;        // #timeline-scroll
    this.onSeek = opt.onSeek || (() => {});
    this.onChange = opt.onChange || (() => {});
    this.onSelectionChange = opt.onSelectionChange || (() => {});
    this.onClipContextMenu = opt.onClipContextMenu || (() => {});
    this.onBeforeChange = opt.onBeforeChange || (() => {});
    this.timeline = null;
    this.px = 60;
    this.playhead = 0;
    this.drag = null;                // active drag state
    this.selectedIds = new Set();
    this.snapEnabled = true;         // 自动吸附：靠近时间线边界/其他素材边缘时吸附
    this.elByClip = new Map();       // clipId -> element
    this.boxEl = null;               // rubber-band overlay

    this.ruler = rootEl.querySelector('#ruler');
    this.tracksEl = rootEl.querySelector('#tracks');
    this.playheadEl = rootEl.querySelector('#playhead');

    this.bindEvents();
  }

  setPixelsPerSecond(px) {
    this.px = clamp(px, 4, 400);
    this.render();
  }

  setTimeline(timeline) {
    this.timeline = timeline;
    this.playhead = 0;
    this.selectedIds = new Set();
    this.render();
  }

  setPlayhead(sec) {
    this.playhead = Math.max(0, sec);
    this.playheadEl.style.left = (this.playhead * this.px) + 'px';
  }

  setActiveTrack(id) {
    this.activeTrackId = id;
    this.tracksEl.querySelectorAll('.track').forEach((t) => {
      t.classList.toggle('active', t.dataset.trackId === id);
    });
  }

  setSnap(enabled) {
    this.snapEnabled = enabled;
  }

  // ---- 非覆盖 + 吸附约束 ----
  // 吸附：让被拖素材的首/尾靠近 0、播放头、或其他素材边缘时贴合。
  snapAdjust(drag, delta) {
    const leader = drag.clip;
    const found = this.findClip(leader.id);
    if (!found.clip || !this.snapEnabled) return delta;
    const track = found.track;
    const targetStart = drag.origStarts.get(leader.id) + delta;
    const dur = leader.duration;
    const thr = 8 / this.px;
    const targets = new Set([0, this.playhead]);
    for (const c of track.clips) if (c.id !== leader.id) { targets.add(c.start); targets.add(c.start + (c.duration || 0)); }
    let bestAdjust = null, bestDist = thr;
    for (const t of targets) {
      let d = Math.abs(targetStart - t);
      if (d < bestDist) { bestDist = d; bestAdjust = t - targetStart; }
      d = Math.abs((targetStart + dur) - t);
      if (d < bestDist) { bestDist = d; bestAdjust = (t - dur) - targetStart; }
    }
    return bestAdjust == null ? delta : delta + bestAdjust;
  }

  // 同一轨道素材不可覆盖：把整个移动组限制在当前空闲间隔内（不越过相邻素材）。
  clampMoveDelta(drag, delta) {
    const movingIds = new Set(drag.group);
    let lo = -Infinity, hi = Infinity;
    for (const id of drag.group) {
      const found = this.findClip(id);
      if (!found.clip) continue;
      const track = found.track;
      const origStart = drag.origStarts.get(id);
      const dur = found.clip.duration;
      const others = track.clips.filter((c) => !movingIds.has(c.id));
      for (const o of others) {
        const oEnd = o.start + (o.duration || 0);
        if (oEnd <= origStart) lo = Math.max(lo, oEnd - origStart);            // 不可越过左侧素材
        else if (o.start >= origStart + dur) hi = Math.min(hi, o.start - origStart - dur); // 不可越过右侧素材
      }
      lo = Math.max(lo, -origStart);
    }
    if (lo === -Infinity && hi === Infinity) return delta;
    if (lo > hi) return delta; // 空闲不足（异常数据），不做额外夹紧
    return clamp(delta, lo, hi);
  }

  // 同一轨道素材不可覆盖：（调整时长时）结尾不超过下一个素材的开始。
  clampResize(drag, dur) {
    const found = this.findClip(drag.clip.id);
    if (!found.clip) return dur;
    const track = found.track;
    let d = Math.max(0.2, dur);
    const next = track.clips.filter((c) => c.id !== drag.clip.id && c.start >= drag.clip.start).sort((a, b) => a.start - b.start)[0];
    if (next) d = Math.min(d, Math.max(0.2, next.start - drag.clip.start));
    return d;
  }

  // External selection update (from app). Does NOT notify back.
  setSelection(ids) {
    this.selectedIds = new Set(ids);
    this.updateSelectionHighlights();
  }

  timelineContentDuration() {
    if (!this.timeline) return 0;
    let end = this.timeline.duration || 0;
    for (const t of this.timeline.tracks || []) {
      for (const c of t.clips || []) end = Math.max(end, c.start + (c.duration || 0));
    }
    return Math.max(end, 1);
  }

  findClip(clipId) {
    for (const track of this.timeline?.tracks || []) {
      const c = (track.clips || []).find((x) => x.id === clipId);
      if (c) return { track, clip: c };
    }
    return { track: null, clip: null };
  }

  render() {
    if (!this.timeline) {
      this.root.style.width = '100%';
      this.tracksEl.innerHTML = '';
      this.ruler.innerHTML = '';
      this.elByClip.clear();
      this.setPlayhead(0);
      return;
    }
    const dur = this.timelineContentDuration();
    const contentW = dur * this.px;
    const containerW = this.scrollEl.clientWidth || 0;
    this.root.style.width = Math.max(contentW, containerW) + 'px';

    this.renderRuler(dur, contentW);
    this.renderTracks();
    this.setPlayhead(this.playhead);
  }

  renderRuler(dur, contentW) {
    this.ruler.innerHTML = '';
    this.ruler.style.width = contentW + 'px';
    const step = this.px >= 40 ? 1 : (this.px >= 12 ? 5 : 10);
    for (let t = 0; t <= dur + 0.0001; t += step) {
      const big = t % (step * 5) === 0 || t === 0;
      const div = el('div', { class: 'sec' + (big ? ' big' : '') });
      div.style.left = (t * this.px) + 'px';
      div.appendChild(el('span', {}, [formatTime(t)]));
      this.ruler.appendChild(div);
    }
  }

  renderTracks() {
    this.tracksEl.innerHTML = '';
    this.elByClip.clear();
    const dur = this.timelineContentDuration();
    const contentW = dur * this.px;
    this.tracksEl.style.width = contentW + 'px';

    this.timeline.tracks.forEach((track, tIdx) => {
      const tr = el('div', { class: 'track' + (tIdx % 2 ? ' odd' : '') + (track.id === this.activeTrackId ? ' active' : '') });
      tr.style.width = contentW + 'px';
      tr.dataset.trackId = track.id;

      const clips = (track.clips || []).slice().sort((a, b) => a.start - b.start);
      for (const clip of clips) {
        const c = this.buildClipEl(clip);
        this.elByClip.set(clip.id, c);
        tr.appendChild(c);
      }

      tr.addEventListener('dblclick', (e) => {
        if (e.target !== tr) return;
        const rect = tr.getBoundingClientRect();
        const t = clamp((e.clientX - rect.left) / this.px, 0, this.timelineContentDuration());
        this.createClipAt(track.id, t);
      });

      this.tracksEl.appendChild(tr);
    });
  }

  buildClipEl(clip) {
    const left = clip.start * this.px;
    const width = Math.max(8, clip.duration * this.px);
    const text = clip.text || '（空字幕）';
    const c = el('div', { class: 'clip' + (this.selectedIds.has(clip.id) ? ' selected' : '') });
    c.style.left = left + 'px';
    c.style.width = width + 'px';
    c.dataset.clipId = clip.id;

    c.appendChild(el('div', { class: 'clip-text' }, [text]));
    c.appendChild(el('div', { class: 'clip-meta' }, [`${formatTime(clip.start)} + ${clip.duration.toFixed(1)}s`]));
    c.appendChild(el('div', { class: 'resize' }));

    c.addEventListener('pointerdown', (e) => this.onClipPointerDown(e, clip, c));
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.onClipContextMenu(clip);
    });
    return c;
  }

  updateSelectionHighlights() {
    this.tracksEl.querySelectorAll('.clip').forEach((n) => {
      n.classList.toggle('selected', this.selectedIds.has(n.dataset.clipId));
    });
  }

  // ---- selection ----
  setSelectionInternal(ids, notify = true) {
    this.selectedIds = new Set(ids);
    this.updateSelectionHighlights();
    if (notify) this.onSelectionChange([...this.selectedIds]);
  }

  // ---- clip drag / resize ----
  onClipPointerDown(e, clip, elClip) {
    if (e.button !== 0) return; // only left button drags
    e.preventDefault();
    const isResize = e.target.classList.contains('resize');
    const modifier = e.ctrlKey || e.metaKey;

    if (isResize) {
      this.drag = { type: 'resize', group: [{ track: this.findClip(clip.id).track, clip }], clip, elClip, startX: e.clientX, origDur: clip.duration, origStarts: new Map([[clip.id, clip.start]]), moved: false };
      elClip.classList.add('dragging');
      this.wireDrag(elClip, clip);
      return;
    }

    let group, toggleOnly = false;
    if (modifier) {
      group = this.selectedIds.has(clip.id) ? [...this.selectedIds] : [];
      toggleOnly = true;
    } else if (!this.selectedIds.has(clip.id)) {
      this.setSelectionInternal([clip.id], true);
      group = [...this.selectedIds];
    } else {
      group = [...this.selectedIds];
    }

    // If a modifier-click on an unselected clip, don't drag now; toggle on release.
    if (group.length === 0) {
      this.drag = { type: 'move', group: [], toggleOnly, toggleClipId: clip.id, clip, elClip, startX: e.clientX, origStarts: new Map(), moved: false };
      elClip.classList.add('dragging');
      this.wireDrag(elClip, clip);
      return;
    }

    const origStarts = new Map();
    for (const id of group) {
      const c = this.findClip(id).clip;
      if (c) origStarts.set(id, c.start);
    }
    this.drag = { type: 'move', group, toggleOnly, toggleClipId: clip.id, clip, elClip, startX: e.clientX, origStarts, moved: false };
    elClip.classList.add('dragging');
    this.wireDrag(elClip, clip);
  }

  wireDrag(elClip, clip) {
    const onMove = (ev) => this.onDragMove(ev);
    const onUp = (ev) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      elClip.classList.remove('dragging');
      const d = this.drag;
      const wasClick = !d || !d.moved;
      this.drag = null;
      if (wasClick && d && d.toggleOnly) {
        const next = new Set(this.selectedIds);
        next.has(d.toggleClipId) ? next.delete(d.toggleClipId) : next.add(d.toggleClipId);
        this.setSelectionInternal([...next], true);
      } else if (!wasClick) {
        this.afterClipChange();
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  onDragMove(ev) {
    if (!this.drag) return;
    if (!this.drag._undone) { this.onBeforeChange(); this.drag._undone = true; }
    this.drag.moved = true;
    const dsec = (ev.clientX - this.drag.startX) / this.px;
    if (this.drag.type === 'move') {
      let delta = this.snapAdjust(this.drag, dsec);
      delta = this.clampMoveDelta(this.drag, delta);
      for (const id of this.drag.group) {
        const found = this.findClip(id);
        if (!found.clip) continue;
        found.clip.start = Math.max(0, this.drag.origStarts.get(id) + delta);
        const e2 = this.elByClip.get(id);
        if (e2) e2.style.left = (found.clip.start * this.px) + 'px';
        this.updateClipMeta(e2 || this.drag.elClip, found.clip);
      }
    } else {
      this.drag.clip.duration = this.clampResize(this.drag, this.drag.origDur + dsec);
      this.drag.elClip.style.width = Math.max(8, this.drag.clip.duration * this.px) + 'px';
      this.updateClipMeta(this.drag.elClip, this.drag.clip);
    }
  }

  updateClipMeta(elClip, clip) {
    const meta = elClip && elClip.querySelector('.clip-meta');
    if (meta) meta.textContent = `${formatTime(clip.start)} + ${clip.duration.toFixed(1)}s`;
  }

  createClipAt(trackId, time) {
    if (!this.timeline) return;
    const track = this.timeline.tracks.find((t) => t.id === trackId);
    if (!track) return;
    this.onBeforeChange();
    const clip = defaultClip(time, 4, '字幕文字');
    track.clips.push(clip);
    this.afterClipChange();
    this.setSelectionInternal([clip.id], true);
  }

  afterClipChange() {
    this.render();
    this.onChange();
  }

  // ---- rubber-band selection ----
  startRubberBand(e) {
    if (this.drag) return;
    const rootRect = this.root.getBoundingClientRect();
    const box = el('div', { class: 'selection-box' });
    const startX = e.clientX - rootRect.left;
    const startY = e.clientY - rootRect.top;
    box.style.left = startX + 'px';
    box.style.top = startY + 'px';
    box.style.width = '0px';
    box.style.height = '0px';
    this.root.appendChild(box);
    this.boxEl = box;

    const h01 = (v) => Math.max(0, v);
    const onMove = (ev) => {
      const x = ev.clientX - rootRect.left;
      const y = ev.clientY - rootRect.top;
      box.style.left = h01(Math.min(startX, x)) + 'px';
      box.style.top = h01(Math.min(startY, y)) + 'px';
      box.style.width = Math.abs(x - startX) + 'px';
      box.style.height = Math.abs(y - startY) + 'px';
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const boxRect = box.getBoundingClientRect();
      const ids = [];
      this.tracksEl.querySelectorAll('.clip').forEach((n) => {
        const r = n.getBoundingClientRect();
        if (r.left < boxRect.right && r.right > boxRect.left && r.top < boxRect.bottom && r.bottom > boxRect.top) {
          ids.push(n.dataset.clipId);
        }
      });
      box.remove();
      this.boxEl = null;
      // A tiny box = a click -> clear selection.
      if (boxRect.width < 4 && boxRect.height < 4) this.setSelectionInternal([], true);
      else this.setSelectionInternal(ids, true);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  bindEvents() {
    // Scrub on ruler.
    const scrub = (e) => {
      const rect = this.ruler.getBoundingClientRect();
      const t = clamp((e.clientX - rect.left) / this.px, 0, this.timelineContentDuration());
      this.onSeek(t);
    };
    this.ruler.addEventListener('pointerdown', (e) => {
      scrub(e);
      const onMove = (ev) => scrub(ev);
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    // Rubber-band on empty track area.
    this.tracksEl.addEventListener('pointerdown', (e) => {
      if (e.target.classList.contains('track')) this.startRubberBand(e);
    });
  }
}
