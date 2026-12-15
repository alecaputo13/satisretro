import { joinRoom } from 'trystero';

const APP_ID = 'satisretro-webrtc-v1';

export function createRoomSync(roomId, { getState, onRemoteState, onPeersChange, onStatusChange }) {
  const peers = new Set();
  let room = null;
  let syncAction = null;
  let broadcastChannel = null;
  let closed = false;

  const notifyPeers = () => {
    onPeersChange(peers.size);
  };

  // Same-browser tab sync via BroadcastChannel (instant, even offline)
  if (typeof BroadcastChannel !== 'undefined') {
    broadcastChannel = new BroadcastChannel(`satisretro:${roomId}`);
    broadcastChannel.onmessage = (event) => {
      if (closed || !event.data) return;
      if (event.data.type === 'state' && event.data.payload) {
        onRemoteState(event.data.payload);
      } else if (event.data.type === 'hello') {
        broadcastChannel.postMessage({ type: 'state', payload: getState() });
      }
    };
    broadcastChannel.postMessage({ type: 'hello' });
  }

  // Cross-device P2P WebRTC sync via Trystero (Nostr relays for signaling)
  try {
    onStatusChange('connecting');
    room = joinRoom({ appId: APP_ID }, roomId);
    syncAction = room.makeAction('board-sync');

    room.ready
      .then(() => {
        if (!closed) onStatusChange('ready');
      })
      .catch(() => {
        if (!closed) onStatusChange('offline');
      });

    syncAction.onMessage((remoteState) => {
      if (closed || !remoteState) return;
      onRemoteState(remoteState);
    });

    room.onPeerJoin(({ peerId }) => {
      if (closed) return;
      peers.add(peerId);
      notifyPeers();
      // Share our full state with the newly joined peer
      syncAction.send(getState(), { target: peerId }).catch(() => {});
    });

    room.onPeerLeave(({ peerId }) => {
      if (closed) return;
      peers.delete(peerId);
      notifyPeers();
    });

    room.onError((err) => {
      if (closed) return;
      if (err?.code === 'relay-failed') {
        onStatusChange('offline');
      }
    });
  } catch {
    onStatusChange('offline');
  }

  function broadcastState(state) {
    if (closed) return;
    if (broadcastChannel) {
      try {
        broadcastChannel.postMessage({ type: 'state', payload: state });
      } catch {
        // ignore
      }
    }
    if (syncAction && peers.size > 0) {
      syncAction.send(state).catch(() => {});
    }
  }

  async function destroy() {
    closed = true;
    peers.clear();
    if (broadcastChannel) {
      broadcastChannel.close();
      broadcastChannel = null;
    }
    if (room) {
      try {
        await room.leave();
      } catch {
        // ignore
      }
      room = null;
    }
  }

  return {
    broadcastState,
    destroy,
  };
}
