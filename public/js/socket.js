const hostKeys = new Map();
const SILENCE_LIMIT = 25000;

function hostKey(code) {
  const storageKey = `rukh-booth.host.${code}`;
  let storage;
  try {
    storage = window.localStorage ?? globalThis.localStorage;
    const stored = storage?.getItem(storageKey);
    if (typeof stored === 'string' && stored.length === 32 && /^[0-9a-f]{32}$/.test(stored)) {
      hostKeys.set(code, stored);
      return stored;
    }
  } catch {}

  let key = hostKeys.get(code);
  if (!key) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    hostKeys.set(code, key);
  }
  try { storage?.setItem(storageKey, key); } catch {}
  return key;
}

export class RoomSocket {
  constructor(code, role, { onMessage = () => {}, onState = () => {} } = {}) {
    this.code = code;
    this.role = role;
    this.onMessage = onMessage;
    this.onState = onState;
    this.state = 'connecting';
    this.socket = null;
    this.retryTimer = null;
    this.heartbeat = null;
    this.watchdog = null;
    this.lastReceived = null;
    this.hostKey = null;
    this.delay = 500;
    this.stopped = false;

    this.onOnline = () => this.reconnect();
    this.onVisibility = () => {
      if (document.visibilityState === 'visible') this.reconnect();
    };
    window.addEventListener('online', this.onOnline);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.connect();
  }

  get open() {
    return this.state === 'open' && this.socket?.readyState === WebSocket.OPEN;
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.onState(state);
  }

  connect() {
    if (this.stopped || this.socket) return;
    this.setState('connecting');
    if (this.stopped || this.socket) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let url = `${protocol}//${window.location.host}/ws/${encodeURIComponent(this.code)}?role=${encodeURIComponent(this.role)}`;
    if (this.role === 'screen') {
      try {
        this.hostKey ||= hostKey(this.code);
      } catch {
        this.stopped = true;
        this.cleanup();
        this.setState('closed');
        return;
      }
      url += `&key=${this.hostKey}`;
    }
    let socket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.disconnected();
      return;
    }
    this.socket = socket;
    this.lastReceived = Date.now();
    this.watchSilence(socket);
    socket.onopen = () => {
      if (this.socket !== socket || this.stopped) return;
      this.delay = 500;
      this.setState('open');
      if (this.socket !== socket || this.stopped) return;
      this.heartbeat = setInterval(() => {
        if (this.socket !== socket || !this.open) return;
        try {
          socket.send('ping');
        } catch {
          this.disconnected(socket);
        }
      }, 10000);
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket || this.stopped) return;
      this.lastReceived = Date.now();
      this.watchSilence(socket);
      if (event.data === 'pong') return;
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message && typeof message === 'object' && !Array.isArray(message)) this.onMessage(message);
    };
    // The close event follows an error and carries the replacement code.
    socket.onclose = (event) => {
      if (this.socket !== socket || this.stopped) return;
      if (event.code === 4000 || event.code === 4003) {
        this.stopped = true;
        this.cleanup();
        this.setState(event.code === 4000 ? 'replaced' : 'denied');
      } else {
        this.disconnected(socket);
      }
    };
  }

  watchSilence(socket) {
    clearTimeout(this.watchdog);
    const remaining = Math.max(0, SILENCE_LIMIT - (Date.now() - this.lastReceived));
    this.watchdog = setTimeout(() => {
      this.watchdog = null;
      if (this.socket !== socket || this.stopped) return;
      if (!this.dropIfSilent()) this.watchSilence(socket);
    }, remaining);
  }

  dropIfSilent() {
    if (!this.socket || Date.now() - this.lastReceived < SILENCE_LIMIT) return false;
    this.disconnected(this.socket);
    return true;
  }

  disconnected(socket = null) {
    if (socket && this.socket !== socket) return;
    this.clearSocket();
    this.setState('closed');
    if (this.stopped || this.socket || this.retryTimer !== null) return;
    const delay = this.delay;
    this.delay = Math.min(this.delay * 2, 5000);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  reconnect() {
    if (this.stopped) return;
    this.dropIfSilent();
    if (this.stopped || this.socket) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.connect();
  }

  clearSocket() {
    clearInterval(this.heartbeat);
    this.heartbeat = null;
    clearTimeout(this.watchdog);
    this.watchdog = null;
    this.lastReceived = null;
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    try {
      socket.close();
    } catch {
      // A failed or already closed socket needs no further action.
    }
  }

  cleanup() {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.clearSocket();
    window.removeEventListener('online', this.onOnline);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }

  send(obj) {
    if (!this.open) return false;
    try {
      const data = JSON.stringify(obj);
      if (typeof data !== 'string') return false;
      this.socket.send(data);
      return true;
    } catch {
      return false;
    }
  }

  close() {
    if (this.stopped) return;
    this.stopped = true;
    this.cleanup();
    this.setState('closed');
  }
}