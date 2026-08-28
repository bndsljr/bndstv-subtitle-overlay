// Shared WebSocket client for console + output.
// - performs the hello handshake and server-clock sync
// - auto-reconnects with backoff
// - dispatches typed messages to registered handlers
// - exposes a serverNow() timestamp so clients can compute the playhead locally

export class SocketClient {
  constructor({ role, clientId, onMessage, onStatus }) {
    this.role = role;
    this.clientId = clientId;
    this.onMessage = onMessage || (() => {});
    this.onStatus = onStatus || (() => {});
    this.ws = null;
    this.offset = 0;             // serverNow - localNow
    this.connected = false;
    this.retry = 0;
    this.shouldReconnect = true;
  }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.ws = new WebSocket(`${proto}://${location.host}/ws`);

    this.ws.onopen = () => {
      this.retry = 0;
      this.send({ type: 'hello', role: this.role, clientId: this.clientId });
      this.onStatus({ connected: true });
    };

    this.ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'hello-ack') {
        this.offset = (msg.serverNow || Date.now()) - Date.now();
      }
      this.onMessage(msg);
    };

    this.ws.onclose = () => {
      const was = this.connected;
      this.connected = false;
      this.onStatus({ connected: false });
      if (this.shouldReconnect) {
        const delay = Math.min(5000, 250 * Math.pow(2, this.retry++));
        setTimeout(() => this.connect(), delay);
      }
    };

    this.ws.onerror = () => {
      this.connected = false;
    };
  }

  send(msg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  serverNow() {
    return Date.now() + this.offset;
  }

  // Current session playhead, computed against the server clock.
  computePlayhead(session) {
    if (!session) return 0;
    if (session.playing && session.startedAt) {
      const elapsed = (this.serverNow() - session.startedAt) / 1000;
      return session.playheadBase + elapsed;
    }
    return session.playhead;
  }

  close() {
    this.shouldReconnect = false;
    if (this.ws) this.ws.close();
  }
}
