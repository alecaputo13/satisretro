import { joinRoom } from 'trystero';

const APP_ID = 'satisretro-webrtc-v1';

// Verified Nostr relays that accept ephemeral WebRTC signaling events
const RELAY_URLS = [
  'wss://nostr.azzamo.net',
  'wss://fanfares.nostr1.com',
  'wss://bucket.coracle.social',
  'wss://nostr-01.yakihonne.com',
  'wss://relay.nostr.net',
  'wss://nostrelay.circum.space',
];

// Metered.ca TURN/TURNS servers (includes TCP & TLS on port 443 for corporate firewalls & mobile CGNAT)
const TURN_SERVERS = [
  {
    urls: 'stun:stun.relay.metered.ca:80',
  },
  {
    urls: 'turn:global.relay.metered.ca:80',
    username: '905a15c364cd3ffc2c91be83',
    credential: 'uMpu12OsWT1u27za',
  },
  {
    urls: 'turn:global.relay.metered.ca:80?transport=tcp',
    username: '905a15c364cd3ffc2c91be83',
    credential: 'uMpu12OsWT1u27za',
  },
  {
    urls: 'turn:global.relay.metered.ca:443',
    username: '905a15c364cd3ffc2c91be83',
    credential: 'uMpu12OsWT1u27za',
  },
  {
    urls: 'turns:global.relay.metered.ca:443?transport=tcp',
    username: '905a15c364cd3ffc2c91be83',
    credential: 'uMpu12OsWT1u27za',
  },
];

export function createRoomSync(
  roomId,
  { getState, getSelfProfile, onRemoteState, onPeersChange, onStatusChange }
) {
  const tabId = Math.random().toString(36).slice(2, 10);
  const webrtcPeers = new Map(); // peerId -> { clientId, name }
  const tabPeers = new Map(); // tabId -> { clientId, name }
  let room = null;
  let syncAction = null;
  let presenceAction = null;
  let broadcastChannel = null;
  let closed = false;

  const notifyPeers = () => {
    const list = [];
    const seenClientIds = new Set();

    for (const info of webrtcPeers.values()) {
      list.push(info);
      if (info.clientId) seenClientIds.add(info.clientId);
    }
    for (const info of tabPeers.values()) {
      // Avoid duplicating a peer already connected via WebRTC
      if (!info.clientId || !seenClientIds.has(info.clientId)) {
        list.push(info);
      }
    }
    onPeersChange(list);
  };

  const handleBeforeUnload = () => {
    if (broadcastChannel) {
      try {
        broadcastChannel.postMessage({ type: 'bye', tabId });
      } catch {
        // ignore
      }
    }
  };

  // Same-browser tab sync via BroadcastChannel
  if (typeof BroadcastChannel !== 'undefined') {
    broadcastChannel = new BroadcastChannel(`satisretro:${roomId}`);
    broadcastChannel.onmessage = (event) => {
      if (closed || !event.data || event.data.tabId === tabId) return;
      const { type, payload, profile, tabId: senderTabId } = event.data;
      if (type === 'state' && payload) {
        onRemoteState(payload);
      } else if (type === 'hello') {
        if (profile) {
          tabPeers.set(senderTabId, {
            clientId: profile.clientId || null,
            name: profile.name || 'Joining...',
            ready: Boolean(profile.ready),
          });
          notifyPeers();
        }
        broadcastChannel.postMessage({
          type: 'welcome',
          tabId,
          payload: getState(),
          profile: getSelfProfile(),
        });
      } else if (type === 'welcome') {
        if (payload) onRemoteState(payload);
        if (profile) {
          tabPeers.set(senderTabId, {
            clientId: profile.clientId || null,
            name: profile.name || 'Joining...',
            ready: Boolean(profile.ready),
          });
          notifyPeers();
        }
      } else if (type === 'profile' && profile) {
        tabPeers.set(senderTabId, {
          clientId: profile.clientId || null,
          name: profile.name || 'Joining...',
          ready: Boolean(profile.ready),
        });
        notifyPeers();
      } else if (type === 'bye') {
        if (tabPeers.delete(senderTabId)) {
          notifyPeers();
        }
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    broadcastChannel.postMessage({ type: 'hello', tabId, profile: getSelfProfile() });
  }

  // Cross-device P2P WebRTC sync via Trystero (Nostr relays for signaling)
  try {
    onStatusChange('connecting');
    room = joinRoom(
      {
        appId: APP_ID,
        relayConfig: { urls: RELAY_URLS },
        turnConfig: TURN_SERVERS,
      },
      roomId
    );
    syncAction = room.makeAction('board-sync');
    presenceAction = room.makeAction('presence');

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

    presenceAction.onMessage((profile, { peerId }) => {
      if (closed || !profile) return;
      webrtcPeers.set(peerId, {
        clientId: profile.clientId || null,
        name: (profile.name || '').trim() || 'Joining...',
        ready: Boolean(profile.ready),
      });
      notifyPeers();
    });

    room.onPeerJoin(({ peerId }) => {
      if (closed) return;
      if (!webrtcPeers.has(peerId)) {
        webrtcPeers.set(peerId, { clientId: null, name: 'Joining...', ready: false });
      }
      notifyPeers();
      // Share our full state and profile with the newly joined peer
      syncAction.send(getState(), { target: peerId }).catch(() => {});
      presenceAction.send(getSelfProfile(), { target: peerId }).catch(() => {});
    });

    room.onPeerLeave(({ peerId }) => {
      if (closed) return;
      webrtcPeers.delete(peerId);
      notifyPeers();
    });

    room.onError((err) => {
      if (closed) return;
      console.warn('[SatisRetro WebRTC]', err);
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
        broadcastChannel.postMessage({ type: 'state', tabId, payload: state });
      } catch {
        // ignore
      }
    }
    if (syncAction && webrtcPeers.size > 0) {
      syncAction.send(state).catch(() => {});
    }
  }

  function broadcastProfile(profile) {
    if (closed) return;
    if (broadcastChannel) {
      try {
        broadcastChannel.postMessage({ type: 'profile', tabId, profile });
      } catch {
        // ignore
      }
    }
    if (presenceAction && webrtcPeers.size > 0) {
      presenceAction.send(profile).catch(() => {});
    }
  }

  async function destroy() {
    closed = true;
    window.removeEventListener('beforeunload', handleBeforeUnload);
    handleBeforeUnload();
    webrtcPeers.clear();
    tabPeers.clear();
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
    broadcastProfile,
    destroy,
  };
}
