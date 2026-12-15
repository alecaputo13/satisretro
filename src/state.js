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

export function createEmptyState(ownerId = null) {
  return {
    owner: ownerId ? { id: ownerId, createdAt: Date.now() } : null,
    title: { value: 'Team Retro', updatedAt: 0 },
    blurMode: { value: false, updatedAt: 0, by: null },
    hideNames: { value: false, updatedAt: 0, by: null },
    cards: {},
  };
}

function mergeOwner(localOwner, remoteOwner) {
  if (!localOwner?.id && !remoteOwner?.id) return null;
  if (!localOwner?.id) return { ...remoteOwner };
  if (!remoteOwner?.id) return { ...localOwner };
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

export function mergeCard(localCard, remoteCard) {
  if (!localCard) return structuredClone(remoteCard);
  if (!remoteCard) return structuredClone(localCard);

  const remoteWins =
    remoteCard.updatedAt > localCard.updatedAt ||
    (remoteCard.updatedAt === localCard.updatedAt &&
      (remoteCard.deleted !== localCard.deleted ? remoteCard.deleted : remoteCard.text > localCard.text));

  const base = remoteWins ? structuredClone(remoteCard) : structuredClone(localCard);

  const mergedVotes = {};
  const voterIds = new Set([
    ...Object.keys(localCard.votes || {}),
    ...Object.keys(remoteCard.votes || {}),
  ]);

  for (const voterId of voterIds) {
    const lv = localCard.votes?.[voterId];
    const rv = remoteCard.votes?.[voterId];
    if (!lv) {
      mergedVotes[voterId] = { ...rv };
    } else if (!rv) {
      mergedVotes[voterId] = { ...lv };
    } else {
      mergedVotes[voterId] = rv.updatedAt >= lv.updatedAt ? { ...rv } : { ...lv };
    }
  }

  base.votes = mergedVotes;
  return base;
}

export function mergeBoardState(local, remote) {
  if (!remote || typeof remote !== 'object') return local;

  const owner = mergeOwner(local.owner, remote.owner);
  const ownerId = owner?.id || null;

  const next = {
    owner,
    title:
      remote.title && remote.title.updatedAt > (local.title?.updatedAt || 0)
        ? { ...remote.title }
        : { ...local.title },
    blurMode: mergeOwnerSetting(local.blurMode, remote.blurMode, ownerId),
    hideNames: mergeOwnerSetting(local.hideNames, remote.hideNames, ownerId),
    cards: {},
  };

  const cardIds = new Set([
    ...Object.keys(local.cards || {}),
    ...Object.keys(remote.cards || {}),
  ]);

  for (const id of cardIds) {
    next.cards[id] = mergeCard(local.cards?.[id], remote.cards?.[id]);
  }

  return next;
}

export function isOwner(state, clientId) {
  return Boolean(state?.owner?.id && state.owner.id === clientId);
}

export function countVotes(card) {
  if (!card?.votes) return 0;
  let count = 0;
  for (const v of Object.values(card.votes)) {
    if (v?.active) count++;
  }
  return count;
}

export function hasVoted(card, clientId) {
  return Boolean(card?.votes?.[clientId]?.active);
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

export function loadBoardState(roomId, ownerIdIfNew = null) {
  purgeExpiredBoards();
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + roomId);
    if (!raw) return createEmptyState(ownerIdIfNew);
    const parsed = JSON.parse(raw);
    if (!parsed?.state || Date.now() - parsed.savedAt > BOARD_TTL_MS) {
      localStorage.removeItem(STORAGE_PREFIX + roomId);
      return createEmptyState(ownerIdIfNew);
    }
    return mergeBoardState(createEmptyState(null), parsed.state);
  } catch {
    return createEmptyState(ownerIdIfNew);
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
  const dateStr = new Date().toISOString().slice(0, 10);
  const hideNames = Boolean(state.hideNames?.value);
  const lines = [`# ${state.title.value || 'Team Retro'} (${dateStr})`, ''];

  for (const col of COLUMNS) {
    const colCards = Object.values(state.cards)
      .filter((c) => !c.deleted && c.column === col.id)
      .sort((a, b) => countVotes(b) - countVotes(a) || a.createdAt - b.createdAt);

    lines.push(`## ${col.title}`);
    if (colCards.length === 0) {
      lines.push('_No cards_');
    } else {
      for (const card of colCards) {
        const votes = countVotes(card);
        const voteTag = votes > 0 ? ` (+${votes})` : '';
        const authorTag = !hideNames && card.authorName ? ` — *${card.authorName}*` : '';
        const text = card.text.replace(/\n+/g, ' ').trim();
        lines.push(`- ${text}${voteTag}${authorTag}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}
