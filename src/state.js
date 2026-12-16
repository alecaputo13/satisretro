export const COLUMNS = [
  {
    id: 'well',
    title: 'Went Well',
    placeholder: 'What went great this sprint?',
    accent: 'emerald',
  },
  {
    id: 'improve',
    title: 'To Improve',
    placeholder: 'What could we do better next time?',
    accent: 'amber',
  },
  {
    id: 'actions',
    title: 'Action Items',
    placeholder: 'Concrete next step or owner...',
    accent: 'indigo',
  },
];

export const REACTIONS = [
  { key: 'up', emoji: '👍🏼', label: 'Thumbs up' },
  { key: 'down', emoji: '👎🏼', label: 'Thumbs down' },
  { key: 'rocket', emoji: '🚀', label: 'Rocket' },
  { key: 'funny', emoji: '😂', label: 'Funny' },
  { key: 'angry', emoji: '😡', label: 'Angry' },
  { key: 'sad', emoji: '😢', label: 'Sad' },
];

export function isHolidaySeason(date = new Date()) {
  const m = date.getMonth() + 1; // 1-12
  const d = date.getDate();
  return (m === 12 && d >= 8) || (m === 1 && d <= 7);
}

export const RADIO_STATIONS = [
  {
    id: 'deptstore',
    name: 'Christmas Lounge',
    subtitle: 'Dept. Store Xmas',
    url: 'https://ice2.somafm.com/deptstore-128-mp3',
    fallbackUrl: 'https://ice4.somafm.com/deptstore-128-mp3',
    limited: true,
    badge: '🎄 Seasonal',
  },
  {
    id: 'chill',
    name: 'Chill & Downtempo',
    subtitle: 'Groove Salad',
    url: 'https://ice2.somafm.com/groovesalad-128-mp3',
    fallbackUrl: 'https://ice4.somafm.com/groovesalad-128-mp3',
  },
  {
    id: 'lofi',
    name: 'Lofi & Chillhop',
    subtitle: 'Fluid',
    url: 'https://ice2.somafm.com/fluid-128-mp3',
    fallbackUrl: 'https://ice4.somafm.com/fluid-128-mp3',
  },
  {
    id: 'jazz',
    name: 'Nu-Jazz & Lounge',
    subtitle: 'Sonic Universe',
    url: 'https://ice2.somafm.com/sonicuniverse-128-mp3',
    fallbackUrl: 'https://ice4.somafm.com/sonicuniverse-128-mp3',
  },
  {
    id: 'electronic',
    name: 'Electronic Focus',
    subtitle: 'DEF CON Radio',
    url: 'https://ice2.somafm.com/defcon-128-mp3',
    fallbackUrl: 'https://ice4.somafm.com/defcon-128-mp3',
  },
  {
    id: 'ambient',
    name: 'Deep Ambient',
    subtitle: 'Drone Zone',
    url: 'https://ice2.somafm.com/dronezone-128-mp3',
    fallbackUrl: 'https://ice4.somafm.com/dronezone-128-mp3',
  },
];

export function getAvailableStations() {
  const holiday = isHolidaySeason();
  return RADIO_STATIONS.filter((s) => !s.limited || holiday);
}

const STORAGE_PREFIX = 'satisretro:board:';
const NAME_PREFIX = 'satisretro:name:';
const BOARD_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export function getOrCreateClientId() {
  const key = 'satisretro:clientId';
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem(key, id);
  }
  return id;
}

export function getSavedBoardName(roomId) {
  if (!roomId) return '';
  try {
    const raw = localStorage.getItem(NAME_PREFIX + roomId);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    if (!parsed?.name || Date.now() - parsed.savedAt > BOARD_TTL_MS) {
      localStorage.removeItem(NAME_PREFIX + roomId);
      return '';
    }
    return String(parsed.name).trim();
  } catch {
    localStorage.removeItem(NAME_PREFIX + roomId);
    return '';
  }
}

export function saveBoardName(roomId, name) {
  if (!roomId) return;
  const trimmed = name.trim().slice(0, 32);
  try {
    localStorage.setItem(
      NAME_PREFIX + roomId,
      JSON.stringify({ savedAt: Date.now(), name: trimmed })
    );
  } catch {
    // ignore
  }
}

export function generateRoomId() {
  const adjectives = [
    'swift', 'bright', 'calm', 'keen', 'bold', 'warm', 'clear', 'fresh',
    'crisp', 'agile', 'sunny', 'lucky', 'vivid', 'neat', 'solid', 'smart',
  ];
  const nouns = [
    'sprint', 'otter', 'falcon', 'cedar', 'river', 'spark', 'comet', 'beacon',
    'summit', 'harbor', 'meadow', 'canvas', 'prism', 'bridge', 'rocket', 'compass',
  ];
  const adj = adjectives[Math.floor(Math.random() * adjectives.length)];
  const noun = nouns[Math.floor(Math.random() * nouns.length)];
  const rand = Math.random().toString(36).slice(2, 6);
  return `${adj}-${noun}-${rand}`;
}

export function parseBoardCode(input) {
  const trimmed = (input || '').trim();
  if (!trimmed) return '';
  const hashIdx = trimmed.lastIndexOf('#');
  const candidate = (hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : trimmed).replace(/^\/+/, '').trim();
  return /^[a-zA-Z0-9_-]{4,64}$/.test(candidate) ? candidate : '';
}

export function createEmptyState(ownerId = null, initialTitle = 'Team Retro') {
  const now = Date.now();
  return {
    owner: ownerId ? { id: ownerId, createdAt: now, generation: 1, updatedAt: now } : null,
    title: { value: initialTitle.trim() || 'Team Retro', updatedAt: ownerId ? now : 0, by: ownerId },
    blurMode: { value: true, updatedAt: ownerId ? now : 0, by: ownerId },
    hideNames: { value: true, updatedAt: ownerId ? now : 0, by: ownerId },
    timer: { endAt: null, durationSec: 300, autoReveal: true, updatedAt: 0, by: null },
    music: { stationId: null, updatedAt: 0, by: null },
    clearedAt: { value: 0, updatedAt: 0, by: null },
    cards: {},
  };
}

function mergeOwner(localOwner, remoteOwner) {
  if (!localOwner?.id && !remoteOwner?.id) return null;
  if (!localOwner?.id) return { ...remoteOwner };
  if (!remoteOwner?.id) return { ...localOwner };
  const localGen = localOwner.generation || 1;
  const remoteGen = remoteOwner.generation || 1;
  if (remoteGen > localGen) return { ...remoteOwner };
  if (localGen > remoteGen) return { ...localOwner };
  if (remoteOwner.createdAt < localOwner.createdAt) return { ...remoteOwner };
  if (remoteOwner.createdAt > localOwner.createdAt) return { ...localOwner };
  return remoteOwner.id < localOwner.id ? { ...remoteOwner } : { ...localOwner };
}

function mergeOwnerSetting(localSetting, remoteSetting, ownerId) {
  const base = { ...(localSetting || { value: false, updatedAt: 0, by: null }) };
  if (
    remoteSetting &&
    remoteSetting.updatedAt > (base.updatedAt || 0) &&
    (!ownerId || !remoteSetting.by || remoteSetting.by === ownerId)
  ) {
    return { ...remoteSetting };
  }
  return base;
}

function mergeTimer(localTimer, remoteTimer, ownerId) {
  const base = {
    endAt: null,
    durationSec: 300,
    autoReveal: true,
    updatedAt: 0,
    by: null,
    ...(localTimer || {}),
  };
  if (
    remoteTimer &&
    remoteTimer.updatedAt > (base.updatedAt || 0) &&
    (!ownerId || !remoteTimer.by || remoteTimer.by === ownerId)
  ) {
    return { ...base, ...remoteTimer };
  }
  return base;
}

function mergeMusic(localMusic, remoteMusic, ownerId) {
  const base = {
    stationId: null,
    updatedAt: 0,
    by: null,
    ...(localMusic || {}),
  };
  if (
    remoteMusic &&
    remoteMusic.updatedAt > (base.updatedAt || 0) &&
    (!ownerId || !remoteMusic.by || remoteMusic.by === ownerId)
  ) {
    return { ...base, ...remoteMusic };
  }
  return base;
}

function mergeReactions(localReactions = {}, remoteReactions = {}) {
  const merged = {};
  const keys = new Set([...Object.keys(localReactions), ...Object.keys(remoteReactions)]);

  for (const key of keys) {
    const lMap = localReactions[key] || {};
    const rMap = remoteReactions[key] || {};
    const users = new Set([...Object.keys(lMap), ...Object.keys(rMap)]);
    merged[key] = {};
    for (const userId of users) {
      const lv = lMap[userId];
      const rv = rMap[userId];
      if (!lv) {
        merged[key][userId] = { ...rv };
      } else if (!rv) {
        merged[key][userId] = { ...lv };
      } else {
        merged[key][userId] = rv.updatedAt >= lv.updatedAt ? { ...rv } : { ...lv };
      }
    }
  }
  return merged;
}

export function mergeCard(localCard, remoteCard) {
  if (!localCard) return structuredClone(remoteCard);
  if (!remoteCard) return structuredClone(localCard);

  const remoteWins =
    remoteCard.updatedAt > localCard.updatedAt ||
    (remoteCard.updatedAt === localCard.updatedAt &&
      (remoteCard.deleted !== localCard.deleted ? remoteCard.deleted : remoteCard.text > localCard.text));

  const base = remoteWins ? structuredClone(remoteCard) : structuredClone(localCard);
  base.reactions = mergeReactions(localCard.reactions, remoteCard.reactions);
  return base;
}

export function mergeBoardState(local, remote) {
  if (!remote || typeof remote !== 'object') return local;

  const owner = mergeOwner(local.owner, remote.owner);
  const ownerId = owner?.id || null;

  let title = { ...(local.title || { value: 'Team Retro', updatedAt: 0, by: null }) };
  if (
    remote.title &&
    remote.title.updatedAt > (title.updatedAt || 0) &&
    (!ownerId || !remote.title.by || remote.title.by === ownerId)
  ) {
    title = { ...remote.title };
  }

  const next = {
    owner,
    title,
    blurMode: mergeOwnerSetting(local.blurMode, remote.blurMode, ownerId),
    hideNames: mergeOwnerSetting(local.hideNames, remote.hideNames, ownerId),
    timer: mergeTimer(local.timer, remote.timer, ownerId),
    music: mergeMusic(local.music, remote.music, ownerId),
    clearedAt: mergeOwnerSetting(local.clearedAt, remote.clearedAt, ownerId),
    cards: {},
  };

  const cardIds = new Set([
    ...Object.keys(local.cards || {}),
    ...Object.keys(remote.cards || {}),
  ]);

  const clearThreshold = next.clearedAt?.value || 0;
  for (const id of cardIds) {
    const mergedCard = mergeCard(local.cards?.[id], remote.cards?.[id]);
    if (clearThreshold > 0 && !mergedCard.deleted && (mergedCard.createdAt || 0) <= clearThreshold) {
      mergedCard.deleted = true;
      mergedCard.groupId = null;
      mergedCard.updatedAt = Math.max(mergedCard.updatedAt || 0, clearThreshold);
    }
    next.cards[id] = mergedCard;
  }

  return next;
}

export function isOwner(state, clientId) {
  return Boolean(state?.owner?.id && state.owner.id === clientId);
}

export function countReaction(card, reactionKey) {
  const map = card?.reactions?.[reactionKey];
  if (!map) return 0;
  let count = 0;
  for (const entry of Object.values(map)) {
    if (entry?.active) count++;
  }
  return count;
}

export function hasReacted(card, reactionKey, clientId) {
  return Boolean(card?.reactions?.[reactionKey]?.[clientId]?.active);
}

export function getReactionUsers(card, reactionKey) {
  const map = card?.reactions?.[reactionKey];
  if (!map) return [];
  const names = [];
  for (const entry of Object.values(map)) {
    if (entry?.active) {
      names.push((entry.name || '').trim() || 'Someone');
    }
  }
  return names;
}

export function purgeExpiredBoards() {
  const now = Date.now();
  const keysToRemove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && (key.startsWith(STORAGE_PREFIX) || key.startsWith(NAME_PREFIX))) {
      try {
        const parsed = JSON.parse(localStorage.getItem(key));
        if (!parsed?.savedAt || now - parsed.savedAt > BOARD_TTL_MS) {
          keysToRemove.push(key);
        }
      } catch {
        keysToRemove.push(key);
      }
    }
  }
  for (const k of keysToRemove) {
    localStorage.removeItem(k);
  }
}

export function loadBoardState(roomId, ownerIdIfNew = null, initialTitle = 'Team Retro') {
  purgeExpiredBoards();
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + roomId);
    if (!raw) return createEmptyState(ownerIdIfNew, initialTitle);
    const parsed = JSON.parse(raw);
    if (!parsed?.state || Date.now() - parsed.savedAt > BOARD_TTL_MS) {
      localStorage.removeItem(STORAGE_PREFIX + roomId);
      return createEmptyState(ownerIdIfNew, initialTitle);
    }
    return mergeBoardState(createEmptyState(null), parsed.state);
  } catch {
    return createEmptyState(ownerIdIfNew, initialTitle);
  }
}

export function saveBoardState(roomId, state) {
  try {
    localStorage.setItem(
      STORAGE_PREFIX + roomId,
      JSON.stringify({ savedAt: Date.now(), state })
    );
  } catch {
    // Ignore quota errors
  }
}

export function exportBoardToMarkdown(state) {
  const now = new Date();
  const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const hideNames = Boolean(state.hideNames?.value);
  const lines = [`# ${state.title.value || 'Team Retro'} (${dateStr})`, ''];

  for (const col of COLUMNS) {
    const colCards = Object.values(state.cards)
      .filter((c) => !c.deleted && c.column === col.id)
      .sort((a, b) => a.createdAt - b.createdAt);

    lines.push(`## ${col.title}`);
    if (colCards.length === 0) {
      lines.push('_No cards_');
    } else {
      const rendered = new Set();
      const formatCard = (card) => {
        const reactionSummary = REACTIONS.map((r) => {
          const n = countReaction(card, r.key);
          return n > 0 ? `${r.emoji}${n}` : '';
        })
          .filter(Boolean)
          .join(' ');
        const reactionTag = reactionSummary ? ` [${reactionSummary}]` : '';
        const authorTag = !hideNames && card.authorName ? ` — *${card.authorName}*` : '';
        const text = card.text.replace(/\n+/g, ' ').trim();
        return `${text}${reactionTag}${authorTag}`;
      };

      for (const card of colCards) {
        if (rendered.has(card.id)) continue;
        const peers = card.groupId
          ? colCards.filter((c) => c.groupId === card.groupId)
          : [card];
        if (peers.length > 1) {
          lines.push(`- ${formatCard(peers[0])}`);
          rendered.add(peers[0].id);
          for (let i = 1; i < peers.length; i++) {
            lines.push(`  - ${formatCard(peers[i])}`);
            rendered.add(peers[i].id);
          }
        } else {
          lines.push(`- ${formatCard(card)}`);
          rendered.add(card.id);
        }
      }
    }
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}
