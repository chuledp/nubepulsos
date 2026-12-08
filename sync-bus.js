// Shared real-time synchronization bus between the 2D Editor (index.html)
// and the 3D Brutalist Gallery (gallery3d.html) via BroadcastChannel.

const CHANNEL_NAME = 'colchon-matriz-sync-v1';

export function createSyncBus(role, onMessage) {
  const senderId = `${role}-${Math.random().toString(36).slice(2, 9)}`;
  const supported = typeof BroadcastChannel !== 'undefined';
  const ch = supported ? new BroadcastChannel(CHANNEL_NAME) : null;

  const peers = new Set();
  let peerChangeCb = null;

  function notifyPeers() {
    if (peerChangeCb) peerChangeCb(peers.size > 0, Array.from(peers));
  }

  function send(type, payload = {}) {
    if (!ch) return;
    ch.postMessage({ senderId, role, type, ...payload });
  }

  if (ch) {
    ch.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || msg.senderId === senderId) return;

      if (msg.type === 'hello') {
        peers.add(msg.senderId);
        notifyPeers();
        send('helloAck');
        onMessage(msg);
        return;
      }
      if (msg.type === 'helloAck') {
        peers.add(msg.senderId);
        notifyPeers();
        onMessage(msg);
        return;
      }
      if (msg.type === 'bye') {
        peers.delete(msg.senderId);
        notifyPeers();
        onMessage(msg);
        return;
      }

      // Any normal traffic also proves the peer is alive
      if (!peers.has(msg.senderId)) {
        peers.add(msg.senderId);
        notifyPeers();
      }
      onMessage(msg);
    };

    window.addEventListener('beforeunload', () => send('bye'));
  }

  return {
    supported,
    senderId,
    role,
    send,
    announce() {
      send('hello');
    },
    hasPeer() {
      return peers.size > 0;
    },
    onPeerChange(cb) {
      peerChangeCb = cb;
      notifyPeers();
    },
  };
}
