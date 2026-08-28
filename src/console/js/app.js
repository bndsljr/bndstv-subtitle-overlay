// Console app controller: owns state, wires the socket, timeline editor,
// preview, and the clip/track style editors together, drives playback, and
// handles LRC import + multi-select.
import { SocketClient } from '/shared/socket.js';
import { defaultTimeline, defaultTrack, defaultStyle, defaultProject } from '/shared/defaults.js';
import { TimelineEditor } from './timeline.js';
import { Preview } from './preview.js';
import { Editor } from './editor.js';
import { TrackMasterEditor } from './trackEditor.js';
import { openLrcImport } from './lrc.js';
import { deepMerge } from '/shared/subtitle.js';
import { log, getLogs, clearLogs } from '/shared/log.js';
import { setupSplitters } from './layout.js';
import { formatTime, clamp, uid } from './util.js';

const $ = (s) => document.querySelector(s);

export class App {
  constructor() {
    this.project = null;
    this.activeTimelineId = null;
    this.selectedClipIds = new Set();
    this.selectedTrackId = null;
    this.previewMode = 'selected';
    this.showMode = false;
    this.snapEnabled = true;
    this.session = { playing: false, playhead: 0, timelineId: null };
    this.playhead = 0;
    this.undoStack = [];
    this.__lastEditUndoAt = 0;

    this.editor = new TimelineEditor($('#timeline'), $('#timeline-scroll'), {
      onSelectionChange: (ids) => this.setClipSelection(ids),
      onSeek: (t) => this.seek(t),
      onChange: () => this.clipsChanged(),
      onClipContextMenu: (clip) => this.cueClip(clip),
      onBeforeChange: () => this.pushUndo(),
    });
    this.preview = new Preview($('#preview-box'), $('#preview-stage'));
    this.preview.onPositionChange = () => this.clipsChanged();
    this.styleEditor = new Editor($('#clip-editor'), { onChange: () => this.clipStyleChanged() });
    this.trackEditor = new TrackMasterEditor($('#track-master-form'), {
      onChange: () => this.trackStyleChanged(),
      onApplyAll: () => this.applyTrackToAll(),
    });

    this.initUi();
    setupSplitters(() => { this.preview.scale(); this.editor.render(); });
    window.addEventListener('resize', () => { this.preview.scale(); this.editor.render(); this.renderLogs(); });
    this.client = this.initSocket();
    this.startLoop();
  }

  // ---------------- socket ----------------
  initSocket() {
    const id = `con_${Math.random().toString(36).slice(2, 8)}`;
    const client = new SocketClient({
      role: 'console',
      clientId: id,
      onStatus: ({ connected }) => this.setConn(connected),
      onMessage: (msg) => {
        if (msg.type === 'hello-ack') {
          this.load(msg.project, msg.session);
        } else if (msg.type === 'playback') {
          this.session = msg;
          this.playhead = client.computePlayhead(msg);
          this.updateTransport();
          if (this.previewMode === 'playhead') this.renderPlayheadPreview();
        }
      },
    });
    client.connect();
    this.clientId = id;
    return client;
  }

  load(project, session) {
    this.project = project;
    this.session = session || this.session;
    if (!this.activeTimelineId || !this.getActiveTimeline()) {
      this.activeTimelineId = project.timelines[0]?.id || null;
    }
    // Ensure every track has a complete master style (older data may lack it).
    for (const tl of project.timelines) for (const tr of tl.tracks || []) tr.style = deepMerge(defaultStyle(), tr.style || {});
    this.renderTimelineList();
    this.renderTrackList();
    this.refresh();
  }

  // ---------------- state helpers ----------------
  getActiveTimeline() {
    if (!this.project) return null;
    return this.project.timelines.find((t) => t.id === this.activeTimelineId) || null;
  }

  findClip(clipId) {
    const tl = this.getActiveTimeline();
    if (!tl) return { track: null, clip: null };
    for (const tr of tl.tracks) {
      const c = tr.clips.find((x) => x.id === clipId);
      if (c) return { track: tr, clip: c };
    }
    return { track: null, clip: null };
  }

  getSelectedClips() {
    const out = [];
    for (const id of this.selectedClipIds) {
      const { track, clip } = this.findClip(id);
      if (track && clip) out.push({ track, clip });
    }
    return out;
  }

  getSingleSelectedClip() {
    if (this.selectedClipIds.size !== 1) return null;
    const id = [...this.selectedClipIds][0];
    return this.findClip(id).clip || null;
  }

  getSelectedTrack() {
    if (!this.selectedTrackId) return null;
    return (this.getActiveTimeline()?.tracks || []).find((t) => t.id === this.selectedTrackId) || null;
  }

  // ---------------- UI init ----------------
  initUi() {
    // transport
    $('#btn-play').addEventListener('click', () => this.togglePlay());
    $('#btn-stop').addEventListener('click', () => this.stop());
    $('#btn-to-start').addEventListener('click', () => this.seek(0));

    // zoom
    const slider = $('#zoom-slider');
    const applyZoom = (v) => {
      this.editor.setPixelsPerSecond(+v);
      slider.value = v;
    };
    slider.addEventListener('input', () => applyZoom(slider.value));
    $('#btn-zoom-in').addEventListener('click', () => applyZoom(Math.min(200, +slider.value + 10)));
    $('#btn-zoom-out').addEventListener('click', () => applyZoom(Math.max(10, +slider.value - 10)));
    $('#btn-zoom-fit').addEventListener('click', () => this.fitZoom());

    // timelines
    $('#btn-add-timeline').addEventListener('click', () => this.addTimeline());
    $('#timeline-list').addEventListener('click', (e) => {
      const item = e.target.closest('[data-id]');
      if (item) this.setActiveTimeline(item.dataset.id);
    });

    // tracks
    $('#btn-add-track').addEventListener('click', () => this.addTrack());
    $('#btn-clear-track').addEventListener('click', () => this.clearTrackSelection());
    $('#track-list').addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      const item = e.target.closest('[data-track-id]');
      if (item) this.selectTrack(item.dataset.trackId);
    });

    // LRC import
    $('#btn-import-lrc').addEventListener('click', () => openLrcImport(this));
    $('#btn-show-mode').addEventListener('click', () => this.toggleShowMode());

    // debug log panel
    $('#btn-log').addEventListener('click', () => { $('#log-panel').classList.toggle('open'); this.renderLogs(); });
    $('#log-close').addEventListener('click', () => $('#log-panel').classList.remove('open'));
    $('#log-clear').addEventListener('click', () => { clearLogs(); this.renderLogs(); });

    // config menu (export / import / reset)
    $('#btn-menu').addEventListener('click', (e) => { e.stopPropagation(); $('#menu-dropdown').classList.toggle('open'); });
    document.addEventListener('click', () => $('#menu-dropdown').classList.remove('open'));
    $('#menu-dropdown').addEventListener('click', (e) => {
      const act = e.target.dataset.act;
      if (!act) return;
      $('#menu-dropdown').classList.remove('open');
      if (act === 'export') this.exportConfig();
      else if (act === 'import') $('#import-file').click();
      else if (act === 'reset') this.resetConfig();
    });
    $('#import-file').addEventListener('change', (e) => { this.importConfigFile(e.target.files && e.target.files[0]); e.target.value = ''; });

    // selection bar
    $('#btn-sel-delete').addEventListener('click', () => this.deleteSelectedClips());
    $('#btn-sel-applytrack').addEventListener('click', () => this.applySelectedTrackStyle());

    // output settings
    $('#out-w').addEventListener('input', () => this.updateOutput('width', +$('#out-w').value));
    $('#out-h').addEventListener('input', () => this.updateOutput('height', +$('#out-h').value));
    $('#out-bg').addEventListener('change', () => this.updateBackground());
    $('#out-bg-custom').addEventListener('input', () => {
      $('#out-bg').value = 'custom';
      this.updateBackground();
    });

    // preview modes
    document.querySelectorAll('.preview-modes .mode').forEach((b) => {
      b.addEventListener('click', () => {
        if (b.disabled || this.showMode) return;
        this.previewMode = b.dataset.mode;
        document.querySelectorAll('.preview-modes .mode').forEach((n) => n.classList.toggle('active', n === b));
        this.refreshPreview();
      });
    });

    // snap toggle
    $('#btn-snap').addEventListener('click', () => this.toggleSnap());

    // keyboard
    window.addEventListener('keydown', (e) => {
      const inInput = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
      // global play/pause on space (works regardless of focus)
      if (e.code === 'Space') {
        if (!inInput) { e.preventDefault(); this.togglePlay(); return; }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault(); this.undo(); return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!inInput && this.selectedClipIds.size) { e.preventDefault(); this.deleteSelectedClips(); }
      } else if (e.key === 'Escape') {
        if (!inInput) this.setClipSelection([]);
      }
    });

    // ctrl + wheel to zoom the timeline
    $('#timeline-scroll').addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const slider = $('#zoom-slider');
      const nv = clamp(+slider.value + (e.deltaY < 0 ? 8 : -8), 10, 200);
      this.editor.setPixelsPerSecond(nv);
      slider.value = nv;
    }, { passive: false });
  }

  // ---------------- refresh pipeline ----------------
  refresh() {
    this.renderTimelineList();
    this.renderTrackList();
    this.refreshEditor();
    this.refreshPreview();
    this.refreshOutput();
    this.refreshTrackMaster();
    this.updateSelectionBar();
    this.updateTransport();
  }

  refreshEditor() {
    const tl = this.getActiveTimeline();
    this.editor.setTimeline(tl);
    this.editor.setActiveTrack(this.selectedTrackId);
    this.editor.setSelection([...this.selectedClipIds]);
    $('#timeline-empty').classList.toggle('show', !!this.project && !tl);
  }

  refreshPreview() {
    const tl = this.getActiveTimeline();
    this.preview.setTimeline(tl);
    this.preview.setSelectedClip(this.multipleSelected() ? null : this.getSingleSelectedClip());
    this.refreshPreviewMode();
  }

  multipleSelected() { return this.selectedClipIds.size > 1; }

  refreshPreviewMode() {
    const btn = document.querySelector(`.preview-modes .mode[data-mode="${this.previewMode}"]`);
    document.querySelectorAll('.preview-modes .mode').forEach((n) => n.classList.toggle('active', n === btn));
    this.preview.setMode(this.previewMode);
    if (this.previewMode === 'playhead') this.preview.setPlayhead(this.playhead);
    else this.preview.setSelectedClip(this.multipleSelected() ? null : this.getSingleSelectedClip());
    this.preview.dirty = true;
    this.preview.render();
  }

  renderPlayheadPreview() {
    this.preview.setMode('playhead');
    this.preview.setPlayhead(this.playhead);
    this.preview.dirty = true;
    this.preview.render();
  }

  refreshOutput() {
    const tl = this.getActiveTimeline();
    if (!tl) { $('#out-w').value = ''; $('#out-h').value = ''; return; }
    const out = tl.output;
    $('#out-w').value = out.width;
    $('#out-h').value = out.height;
    const known = ['transparent', '#000000', '#101010', '#ffffff'];
    if (known.includes(out.background)) {
      $('#out-bg').value = out.background;
      $('#out-bg-custom').style.display = 'none';
    } else {
      $('#out-bg').value = 'custom';
      $('#out-bg-custom').style.display = '';
      $('#out-bg-custom').value = /^#/.test(out.background) ? out.background : '#000000';
    }
  }

  refreshTrackMaster() {
    const track = this.getSelectedTrack();
    if (track) this.trackEditor.setTrack(track);
    else this.trackEditor.clear();
  }

  // ---------------- lists ----------------
  renderTimelineList() {
    const list = $('#timeline-list');
    list.innerHTML = '';
    if (!this.project) return;
    for (const tl of this.project.timelines) {
      const item = document.createElement('li');
      item.className = 'tl-item' + (tl.id === this.activeTimelineId ? ' active' : '');
      item.dataset.id = tl.id;
      item.appendChild(Object.assign(document.createElement('span'), { className: 'name', textContent: tl.name }));
      const actions = document.createElement('span');
      actions.className = 'tl-actions';
      actions.appendChild(makeAction('✎', 'rename', () => this.renameTimeline(tl)));
      actions.appendChild(makeAction('⧉', 'dup', () => this.duplicateTimeline(tl.id)));
      actions.appendChild(makeAction('🗑', 'del', () => this.deleteTimeline(tl.id)));
      item.appendChild(actions);
      list.appendChild(item);
    }
  }

  renderTrackList() {
    const list = $('#track-list');
    list.innerHTML = '';
    const tl = this.getActiveTimeline();
    if (!tl) return;
    tl.tracks.forEach((tr, i) => {
      const li = document.createElement('li');
      li.className = 'tk-item' + (tr.id === this.selectedTrackId ? ' active' : '');
      li.dataset.trackId = tr.id;
      li.appendChild(Object.assign(document.createElement('span'), { className: 'tk-label', textContent: `${i + 1}. ${tr.name}` }));
      const actions = document.createElement('span');
      actions.className = 'tk-actions';
      actions.appendChild(makeAction('✎', 'rename', () => this.renameTrack(tl, tr)));
      actions.appendChild(makeAction('🗑', 'del', () => this.deleteTrack(tr.id)));
      li.appendChild(actions);
      list.appendChild(li);
    });
  }

  // ---------------- timeline ops ----------------
  addTimeline() {
    this.pushUndo();
    const tl = defaultTimeline(`时间线 ${this.project.timelines.length + 1}`);
    this.project.timelines.push(tl);
    this.renderTimelineList();
    this.setActiveTimeline(tl.id);
    this.syncProject();
  }

  setActiveTimeline(id) {
    if (id === this.activeTimelineId) return;
    log('console', 'set active timeline', id);
    this.activeTimelineId = id;
    this.selectedClipIds = new Set();
    this.selectedTrackId = null;
    this.syncProject();
    this.refresh();
  }

  renameTimeline(tl) {
    const name = prompt('时间线名称', tl.name);
    if (name && name.trim()) { this.pushUndo(); tl.name = name.trim(); this.renderTimelineList(); this.refreshOutput(); this.syncProject(); }
  }

  deleteTimeline(id) {
    const tl = this.getActiveTimeline();
    if (!confirm(`删除时间线「${tl?.name}」？`)) return;
    this.pushUndo();
    this.project.timelines = this.project.timelines.filter((t) => t.id !== id);
    if (this.activeTimelineId === id) {
      this.activeTimelineId = this.project.timelines[0]?.id || null;
      this.selectedClipIds = new Set();
      this.selectedTrackId = null;
    }
    this.refresh();
    this.syncProject();
  }

  duplicateTimeline(id) {
    const src = this.project.timelines.find((t) => t.id === id);
    if (!src) return;
    this.pushUndo();
    const copy = JSON.parse(JSON.stringify(src));
    copy.id = uid('tl');
    copy.name = src.name + ' 副本';
    copy.tracks.forEach((tr) => { tr.id = uid('track'); tr.clips.forEach((c) => { c.id = uid('clip'); }); });
    this.project.timelines.push(copy);
    this.renderTimelineList();
    this.syncProject();
  }

  // ---------------- track ops ----------------
  addTrack() {
    const tl = this.getActiveTimeline();
    if (!tl) return;
    this.pushUndo();
    tl.tracks.push(defaultTrack(`轨道 ${tl.tracks.length + 1}`));
    this.renderTrackList();
    this.refreshEditor();
    this.syncProject();
  }

  renameTrack(tl, tr) {
    const name = prompt('轨道名称', tr.name);
    if (name && name.trim()) { this.pushUndo(); tr.name = name.trim(); this.renderTrackList(); this.refreshEditor(); this.syncProject(); }
  }

  deleteTrack(id) {
    const tl = this.getActiveTimeline();
    if (!tl) return;
    this.pushUndo();
    tl.tracks = tl.tracks.filter((t) => t.id !== id);
    if (this.selectedTrackId === id) this.selectedTrackId = null;
    this.renderTrackList();
    this.refreshEditor();
    this.refreshTrackMaster();
    this.syncProject();
  }

  selectTrack(id) {
    // Clicking the already-selected track toggles it off (deselect).
    this.selectedTrackId = (id === this.selectedTrackId) ? null : id;
    this.renderTrackList();
    this.editor.setActiveTrack(this.selectedTrackId);
    this.refreshTrackMaster();
  }

  clearTrackSelection() {
    this.selectedTrackId = null;
    this.renderTrackList();
    this.editor.setActiveTrack(null);
    this.refreshTrackMaster();
  }

  // ---------------- clip selection ----------------
  setClipSelection(ids) {
    this.selectedClipIds = new Set(ids);
    this.editor.setSelection([...this.selectedClipIds]);
    this.updateSelectionBar();
    const single = this.getSingleSelectedClip();
    if (single && !this.multipleSelected()) {
      const { track } = this.findClip(single.id);
      this.styleEditor.setClip(single, track);
    } else {
      this.styleEditor.clear();
    }
    this.preview.setSelectedClip(single && !this.multipleSelected() ? single : null);
    this.refreshPreviewMode();
  }

  updateSelectionBar() {
    const n = this.selectedClipIds.size;
    const info = $('#sel-info');
    info.textContent = n === 0 ? '未选中素材' : `已选中 ${n} 个素材`;
    info.classList.toggle('has', n > 0);
    $('#btn-sel-delete').style.display = n > 0 ? '' : 'none';
    $('#btn-sel-applytrack').style.display = n > 0 ? '' : 'none';
  }

  deleteSelectedClips() {
    const ids = [...this.selectedClipIds];
    if (!ids.length) return;
    const tl = this.getActiveTimeline();
    if (!tl) return;
    this.pushUndo();
    const set = new Set(ids);
    for (const tr of tl.tracks) tr.clips = tr.clips.filter((c) => !set.has(c.id));
    this.selectedClipIds = new Set();
    this.refresh();
    this.syncProject();
    this.toast(`已删除 ${ids.length} 个素材`);
  }

  applySelectedTrackStyle() {
    const sel = this.getSelectedClips();
    if (!sel.length) return;
    let track = this.getSelectedTrack();
    if (!track) track = sel[0].track;
    if (!track) return;
    this.pushUndo();
    if (!track.style) track.style = defaultStyle();
    const baked = JSON.parse(JSON.stringify(track.style));
    for (const { clip } of sel) clip.style = baked;
    this.preview.dirty = true;
    this.preview.render();
    this.editor.render();
    this.syncProject();
    this.toast(`已把「${track.name}」的轨道总控样式套用到 ${sel.length} 个素材`);
  }

  // ---------------- editing ----------------
  clipsChanged() {
    // clips created/moved/resized: refresh timeline + preview, sync to outputs
    this.editor.render();
    this.preview.dirty = true;
    if (this.previewMode === 'selected') this.preview.render();
    this.renderTrackList();
    this.syncProject();
  }

  clipStyleChanged() {
    this.maybeUndoForEdit();
    log('console', 'clip style changed');
    this.preview.dirty = true;
    if (this.previewMode === 'selected') this.preview.render();
    this.editor.render();
    this.syncProject();
  }

  trackStyleChanged() {
    this.maybeUndoForEdit();
    log('console', 'track style changed');
    // “总控”行为：改动轨道总控立即应用到该轨道全部素材，
    // 即使某些素材之前单独设置过字体/样式。
    const track = this.getSelectedTrack();
    if (track && track.style) {
      const baked = JSON.parse(JSON.stringify(track.style));
      for (const c of track.clips || []) c.style = JSON.parse(JSON.stringify(baked));
    }
    // master style affects all clips on the track; update preview + sync.
    this.preview.dirty = true;
    this.preview.render();
    this.editor.render();
    this.syncProject();
  }

  applyTrackToAll() {
    const track = this.getSelectedTrack();
    if (!track) return;
    this.pushUndo();
    if (!track.style) track.style = defaultStyle();
    const baked = JSON.parse(JSON.stringify(track.style));
    (track.clips || []).forEach((c) => { c.style = baked; });
    this.preview.dirty = true;
    this.preview.render();
    this.editor.render();
    this.syncProject();
    this.toast(`已把轨道总控样式套用到「${track.name}」全部 ${track.clips.length} 个素材`);
  }

  // ---------------- LRC import ----------------
  addLrcClips(lines, o) {
    const tl = this.project.timelines.find((t) => t.id === o.timelineId) || this.getActiveTimeline();
    if (!tl) return;
    const track = (tl.tracks || []).find((t) => t.id === o.trackId) || tl.tracks[0];
    if (!track) { this.toast('目标轨道不存在'); return; }
    this.pushUndo();
    const fixed = Math.max(0.5, +o.fixedDur || 4);
    const created = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const start = Math.max(0, line.time + (+o.extraOffset || 0));
      let dur = fixed;
      if (o.durMode === 'auto') {
        const next = lines[i + 1] ? lines[i + 1].time + (+o.extraOffset || 0) : start + fixed;
        dur = clamp(next - start, 0.5, 30);
      }
      const clip = { id: uid('clip'), text: line.text, start, duration: dur, style: {} };
      track.clips.push(clip);
      created.push(clip.id);
    }
    track.clips.sort((a, b) => a.start - b.start);
    if (tl.id !== this.activeTimelineId) this.setActiveTimeline(tl.id);
    this.selectedClipIds = new Set(created);
    this.refresh();
    this.syncProject();
    this.toast(`已导入 ${created.length} 句歌词到「${track.name}」`);
  }

  // ---------------- output settings ----------------
  updateOutput(key, val) {
    const tl = this.getActiveTimeline();
    if (!tl) return;
    this.pushUndo();
    tl.output[key] = clamp(val || 1920, 100, 7680);
    this.preview.layout();
    this.preview.dirty = true;
    this.preview.render();
    this.syncProject();
  }

  updateBackground() {
    const tl = this.getActiveTimeline();
    if (!tl) return;
    this.pushUndo();
    const sel = $('#out-bg').value;
    tl.output.background = sel === 'custom' ? $('#out-bg-custom').value : sel;
    this.preview.layout();
    this.preview.dirty = true;
    this.preview.render();
    this.syncProject();
  }

  // ---------------- playback ----------------
  togglePlay() {
    if (!this.getActiveTimeline()) { this.toast('请先选择一条时间线'); return; }
    if (this.session.playing) this.pause();
    else this.play();
  }

  play() {
    this.__endNotified = false;
    // If already at/after the end, restart from the beginning.
    if (this.playhead >= this.currentDuration()) this.playhead = 0;
    const tl = this.getActiveTimeline();
    this.afterLocalPlayhead();
    log('console', 'play', `tl=${tl?.id}`, `ph=${this.playhead.toFixed(2)}`);
    this.client.send({ type: 'play', timelineId: tl.id, playhead: this.playhead });
  }

  pause() {
    log('console', 'pause', `ph=${this.playhead.toFixed(2)}`);
    this.client.send({ type: 'pause', timelineId: this.session.timelineId, playhead: this.playhead });
  }

  stop() {
    log('console', 'stop');
    this.client.send({ type: 'stop' });
    this.playhead = 0;
    this.afterLocalPlayhead();
  }

  seek(t) {
    this.playhead = clamp(t, 0, this.currentDuration());
    this.afterLocalPlayhead();
    log('console', 'seek', `ph=${this.playhead.toFixed(2)}`);
    this.client.send({ type: 'seek', timelineId: (this.getActiveTimeline() || {}).id, playhead: this.playhead });
  }

  afterLocalPlayhead() {
    this.editor.setPlayhead(this.playhead);
    this.updateTransport();
    if (this.previewMode === 'playhead') this.renderPlayheadPreview();
  }

  currentDuration() {
    const tl = this.getActiveTimeline();
    if (!tl) return 0;
    let end = tl.duration || 0;
    for (const t of tl.tracks || []) for (const c of t.clips || []) end = Math.max(end, c.start + (c.duration || 0));
    return end;
  }

  // ---- 演出模式 ----
  toggleShowMode() {
    this.showMode = !this.showMode;
    $('#btn-show-mode').classList.toggle('active', this.showMode);
    if (this.showMode) {
      // 演出模式下，大画面固定显示“播放画面”，不允许切到“编辑的素材”。
      this._prevPreviewMode = this.previewMode;
      this.previewMode = 'playhead';
      document.querySelectorAll('.preview-modes .mode').forEach((b) => {
        b.disabled = b.dataset.mode === 'selected';
        b.classList.toggle('disabled', b.dataset.mode === 'selected');
      });
    } else {
      if (this._prevPreviewMode) this.previewMode = this._prevPreviewMode;
      document.querySelectorAll('.preview-modes .mode').forEach((b) => { b.disabled = false; b.classList.remove('disabled'); });
    }
    this.refreshPreviewMode();
    if (this.showMode) this.followPlayhead();
    else $('#timeline-scroll').scrollLeft = 0;
    this.toast(this.showMode ? '演出模式已开启：时间线跟随播放头，右键素材可快速跳转播放；大画面固定为播放画面' : '已退出演出模式');
  }

  toggleSnap() {
    this.snapEnabled = !this.snapEnabled;
    this.editor.setSnap(this.snapEnabled);
    $('#btn-snap').classList.toggle('active', this.snapEnabled);
    this.toast(this.snapEnabled ? '已开启自动吸附' : '已关闭自动吸附');
  }

  // 让播放头始终保持在时间线可视区中央（演出模式下自动跟随）。
  followPlayhead() {
    if (!this.editor || this.editor.drag) return;
    const scroll = this.editor.scrollEl;
    const target = this.editor.playhead * this.editor.px - scroll.clientWidth / 2;
    scroll.scrollLeft = clamp(target, 0, Math.max(0, scroll.scrollWidth - scroll.clientWidth));
  }

  // 右键素材：在演出/播放中快速跳到该素材开始处继续播放。
  cueClip(clip) {
    if (!clip) return;
    this.seek(clip.start);
    this.play();
    this.toast(`跳转到素材：${clip.text || '（空）'} @ ${formatTime(clip.start)}`);
  }

  updateTransport() {
    $('#btn-play').textContent = this.session.playing ? '⏸' : '▶';
    const tl = this.getActiveTimeline();
    $('#tc-duration').textContent = formatTime(tl ? tl.duration : 0);
  }

  // ---------------- 配置 导出 / 导入 / 重置 ----------------
  exportConfig() {
    if (!this.project) return;
    const data = { app: 'bndstv-subtitle-overlay', version: 1, exportedAt: new Date().toISOString(), project: this.project };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bndstv-config-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 800);
    log('console', 'export config', data.project.timelines.length + ' timelines');
    this.toast('已导出配置');
  }

  importConfigFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        const proj = parsed && parsed.project ? parsed.project : parsed;
        if (!proj || !Array.isArray(proj.timelines)) throw new Error('不是有效的配置文件');
        if (!confirm(`导入配置将替换当前内容，共 ${proj.timelines.length} 条时间线，继续？`)) return;
        this.pushUndo();
        for (const tl of proj.timelines) for (const tr of tl.tracks || []) tr.style = deepMerge(defaultStyle(), tr.style || {});
        this.project = proj;
        this.activeTimelineId = proj.timelines[0]?.id || null;
        this.selectedClipIds = new Set();
        this.selectedTrackId = null;
        this.undoStack = [];
        this.refresh();
        this.syncProject();
        log('console', 'import config', proj.timelines.length + ' timelines');
        this.toast(`已导入配置：${proj.timelines.length} 条时间线`);
      } catch (e) {
        this.toast('导入失败：' + (e.message || '文件格式错误'));
      }
    };
    reader.onerror = () => this.toast('读取文件失败');
    reader.readAsText(file, 'utf-8');
  }

  resetConfig() {
    if (!confirm('确定要重置为默认配置吗？当前所有时间线/素材会被清空，此操作可用 Ctrl+Z 撤销。')) return;
    this.pushUndo();
    this.project = defaultProject();
    this.activeTimelineId = this.project.timelines[0]?.id || null;
    this.selectedClipIds = new Set();
    this.selectedTrackId = null;
    this.refresh();
    this.syncProject();
    log('console', 'reset config');
    this.toast('已重置为默认配置');
  }

  // ---------------- undo ----------------
  pushUndo() {
    if (!this.project) return;
    this.undoStack.push(JSON.parse(JSON.stringify(this.project)));
    if (this.undoStack.length > 100) this.undoStack.shift();
  }

  // Coalesce style-edit changes into a single undo step per burst.
  maybeUndoForEdit() {
    if (Date.now() - this.__lastEditUndoAt < 900) return;
    this.__lastEditUndoAt = Date.now();
    this.pushUndo();
  }

  undo() {
    if (!this.undoStack.length) { this.toast('没有可撤销的操作'); return; }
    this.project = this.undoStack.pop();
    for (const tl of this.project.timelines) for (const tr of tl.tracks || []) tr.style = deepMerge(defaultStyle(), tr.style || {});
    this.selectedClipIds = new Set();
    this.selectedTrackId = null;
    this.refresh();
    this.syncProject();
    this.toast('已撤销');
  }

  renderLogs() {
    const body = $('#log-body');
    if (!body) return;
    body.textContent = getLogs().join('\n');
    body.scrollTop = body.scrollHeight;
  }

  // ---------------- project sync ----------------
  syncProject() {
    log('console', 'sync project', `timelines=${this.project?.timelines?.length}`, `active=${this.activeTimelineId}`);
    this.client.send({ type: 'project-update', project: this.project, sourceId: this.clientId, activeTimelineId: this.activeTimelineId });
  }

  // ---------------- misc ----------------
  setConn(connected) {
    const el = $('#conn-status');
    el.classList.toggle('on', connected);
    el.classList.toggle('off', !connected);
    el.textContent = connected ? '已连接' : '离线';
  }

  fitZoom() {
    const tl = this.getActiveTimeline();
    if (!tl) return;
    const dur = Math.max(tl.duration, this.currentDuration());
    const containerW = $('#timeline-scroll').clientWidth || 1000;
    const px = clamp((containerW - 40) / dur, 10, 200);
    this.editor.setPixelsPerSecond(px);
    $('#zoom-slider').value = Math.round(px);
  }

  toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this.__toastT);
    this.__toastT = setTimeout(() => el.classList.remove('show'), 1800);
  }

  // ---------------- frame loop ----------------
  startLoop() {
    const tick = () => {
      if (this.session.playing) {
        const p = this.client.computePlayhead(this.session);
        if (Math.abs(p - this.playhead) > 0.0001) {
          this.playhead = p;
          this.editor.setPlayhead(p);
        }
        // 到达时间线末尾 → 停止播放（停在结尾）。
        if (this.playhead >= this.currentDuration() && !this.__endNotified) {
          this.__endNotified = true;
          this.pause();
        }
        if (this.previewMode === 'playhead') {
          this.preview.setPlayhead(p);
          this.preview.render();
        }
      }
      if (this.showMode) this.followPlayhead();
      $('#tc-playhead').textContent = formatTime(this.playhead);
      if ($('#log-panel') && $('#log-panel').classList.contains('open')) this.renderLogs();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}

function makeAction(glyph, title, handler) {
  const b = document.createElement('button');
  b.textContent = glyph;
  b.title = title;
  b.addEventListener('click', (e) => { e.stopPropagation(); handler(); });
  return b;
}

window.app = new App();
