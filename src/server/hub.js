// WebSocket hub: routes messages between consoles and output renderers,
// and keeps one authoritative playback session.
import { WebSocketServer } from 'ws';

export class Hub {
  constructor(store) {
    this.store = store;
    this.sockets = new Set(); // all client sockets
    this.consoles = new Set(); // role=console
    this.outputs = new Set(); // role=output
    this.session = { timelineId: null, playing: false, playhead: 0, playheadBase: 0, startedAt: null };
    this.tickTimer = null;
  }

  attach(server) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (ws) => this.handleConnection(ws));
  }

  handleConnection(ws) {
    ws.meta = { role: null, clientId: null };
    this.sockets.add(ws);

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      this.handleMessage(ws, msg);
    });

    ws.on('close', () => {
      this.sockets.delete(ws);
      this.consoles.delete(ws);
      this.outputs.delete(ws);
    });
  }

  handleMessage(ws, msg) {
    switch (msg.type) {
      case 'hello': {
        ws.meta.role = msg.role;
        ws.meta.clientId = msg.clientId || null;
        if (msg.role === 'console') this.consoles.add(ws);
        else if (msg.role === 'output') this.outputs.add(ws);
        // eslint-disable-next-line no-console
        console.log(`[ws] hello: role=${msg.role} client=${ws.meta.clientId}`);
        this.send(ws, {
          type: 'hello-ack',
          role: msg.role,
          clientId: ws.meta.clientId,
          serverNow: Date.now(),
          project: this.store.project,
          session: this.session,
        });
        break;
      }

      // Playback commands come from a console.
      case 'play':
        // eslint-disable-next-line no-console
        console.log(`[ws] play: tl=${msg.timelineId} ph=${msg.playhead}`);
        this.setSession({
          timelineId: msg.timelineId,
          playing: true,
          playhead: msg.playhead || 0,
          playheadBase: msg.playhead || 0,
          startedAt: Date.now(),
        });
        this.startTick();
        break;
      case 'pause':
        // eslint-disable-next-line no-console
        console.log(`[ws] pause: ph=${msg.playhead}`);
        this.setSession({
          ...this.session,
          playing: false,
          playhead: msg.playhead ?? this.currentPlayhead(),
          playheadBase: msg.playhead ?? this.currentPlayhead(),
        });
        this.stopTick();
        break;
      case 'stop':
        // eslint-disable-next-line no-console
        console.log('[ws] stop');
        this.setSession({ ...this.session, playing: false, playhead: 0, playheadBase: 0 });
        this.stopTick();
        break;
      case 'seek': {
        const p = msg.playhead || 0;
        if (this.session.playing) {
          this.setSession({ ...this.session, playhead: p, playheadBase: p, startedAt: Date.now() });
        } else {
          this.setSession({ ...this.session, playhead: p, playheadBase: p });
        }
        break;
      }

      // Full-project snapshot from a console (throttled client-side).
      case 'project-update':
        if (ws.meta.role === 'console') {
          this.store.setProject(msg.project);
          // eslint-disable-next-line no-console
          console.log(`[ws] project-update from ${ws.meta.clientId}: ${msg.project.timelines.length} timelines, active=${msg.activeTimelineId}, outputs=${this.outputs.size}`);
          this.broadcast('project-update', { project: msg.project, sourceId: msg.sourceId || ws.meta.clientId, activeTimelineId: msg.activeTimelineId }, ws);
        }
        break;

      default:
        break;
    }
  }

  // Current playhead according to the authoritative session.
  currentPlayhead() {
    if (this.session.playing && this.session.startedAt) {
      const elapsed = (Date.now() - this.session.startedAt) / 1000;
      return this.session.playheadBase + elapsed;
    }
    return this.session.playhead;
  }

  setSession(next) {
    this.session = next;
    this.broadcastPlayback();
  }

  broadcastPlayback() {
    this.broadcast('playback', {
      timelineId: this.session.timelineId,
      playing: this.session.playing,
      playhead: Math.max(0, this.currentPlayhead()),
      playheadBase: this.session.playheadBase,
      startedAt: this.session.startedAt,
    });
  }

  // Content end of the currently-playing timeline (duration or last clip end).
  timelineEnd() {
    const tl = this.store.project.timelines.find((t) => t.id === this.session.timelineId);
    if (!tl) return 0;
    let end = tl.duration || 0;
    for (const tr of tl.tracks || []) for (const c of tr.clips || []) end = Math.max(end, c.start + (c.duration || 0));
    return end;
  }

  // While playing, periodically broadcast the authoritative playhead so
  // clients can correct clock drift (rendering stays smooth locally), and stop
  // playback when the playhead reaches the end of the timeline.
  startTick() {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => {
      if (!this.session.playing) return;
      const end = this.timelineEnd();
      if (end > 0 && this.currentPlayhead() >= end) {
        // 到达时间线末尾 → 停止播放（停在结尾）。
        // eslint-disable-next-line no-console
        console.log(`[ws] auto-stop at end of timeline tl=${this.session.timelineId} end=${end}`);
        this.setSession({ ...this.session, playing: false, playhead: end, playheadBase: end });
        this.stopTick();
        return;
      }
      this.broadcastPlayback();
    }, 500);
  }

  stopTick() {
    if (this.tickTimer) { clearInterval(this.tickTimer); this.tickTimer = null; }
  }

  send(ws, msg) {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  // Broadcast to all sockets except optional `exclude`. Roles filter by `to`.
  broadcast(type, payload, exclude = null, to = null) {
    const data = JSON.stringify({ type, ...payload });
    for (const ws of this.sockets) {
      if (ws === exclude) continue;
      if (to === 'console' && ws.meta.role !== 'console') continue;
      if (to === 'output' && ws.meta.role !== 'output') continue;
      if (ws.readyState === ws.OPEN) ws.send(data);
    }
  }

  // Notify outputs of a project change (used after console project-update).
  broadcastProject(project, sourceId) {
    this.broadcast('project-update', { project, sourceId: sourceId || null }, null, 'output');
  }
}
