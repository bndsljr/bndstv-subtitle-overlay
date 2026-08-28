// Output web app entry: wires the socket + renderer and runs the draw loop.
import { SocketClient } from '/shared/socket.js';
import { OutputRenderer } from './renderer.js';
import { log } from '/shared/log.js';

const viewportEl = document.getElementById('viewport');
const stageEl = document.getElementById('stage');
const statusEl = document.getElementById('status');

const renderer = new OutputRenderer(viewportEl, stageEl, statusEl);

const client = new SocketClient({
  role: 'output',
  clientId: `out_${Math.random().toString(36).slice(2, 8)}`,
  onStatus: (s) => renderer.setStatus(s),
  onMessage: (msg) => {
    if (msg.type === 'hello-ack') {
      renderer.setProject(msg.project);
      renderer.setSession(msg.session);
      log('output', 'hello-ack', `${msg.project.timelines.length} timelines`, `session.tl=${renderer.session.timelineId}`);
    } else if (msg.type === 'project-update') {
      renderer.setProject(msg.project, msg.activeTimelineId);
      log('output', 'project-update', `${msg.project.timelines.length} timelines`, `active=${msg.activeTimelineId}`, `version=${renderer.version}`);
    } else if (msg.type === 'playback') {
      renderer.setSession(msg);
      log('output', 'playback', `tl=${msg.timelineId}`, `playing=${msg.playing}`, `ph=${(+msg.playhead).toFixed(2)}`);
    }
  },
});
client.connect();

window.addEventListener('resize', () => renderer.updateScale());

// Smooth 60fps draw loop; playhead is computed locally against the server clock.
(function loop() {
  const p = client.computePlayhead(renderer.session);
  renderer.render(p);
  requestAnimationFrame(loop);
})();
