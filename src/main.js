import './style.css';
import {
  COLUMNS,
  REACTIONS,
  countReaction,
  exportBoardToMarkdown,
  generateRoomId,
  getOrCreateClientId,
  getReactionUsers,
  getSavedBoardName,
  hasReacted,
  isOwner,
  loadBoardState,
  mergeBoardState,
  parseBoardCode,
  saveBoardName,
  saveBoardState,
} from './state.js';
import { createRoomSync } from './sync.js';

const clientId = getOrCreateClientId();
let roomId = '';
let state = null;
let roomSync = null;
let remotePeers = []; // [{ clientId, name }]
let connectionStatus = 'connecting';
let editingCardId = null;
let openPickerCardId = null;
let draggedCardId = null;
let toastTimer = null;

// View containers
const landingScreen = document.getElementById('landing-screen');
const boardView = document.getElementById('board-view');

// Landing form refs
const createBoardForm = document.getElementById('create-board-form');
const createBoardTitleInput = document.getElementById('create-board-title');
const createUserNameInput = document.getElementById('create-user-name');
const joinBoardForm = document.getElementById('join-board-form');
const joinBoardCodeInput = document.getElementById('join-board-code');
const joinUserNameInput = document.getElementById('join-user-name');

// Board DOM refs
const brandHome = document.getElementById('brand-home');
const boardEl = document.getElementById('board');
const titleEl = document.getElementById('board-title');
const authorInput = document.getElementById('author-name');
const statusDot = document.getElementById('status-dot');
const presenceText = document.getElementById('presence-text');
const presenceListEl = document.getElementById('presence-list');
const btnBlur = document.getElementById('btn-blur');
const btnHideNames = document.getElementById('btn-hide-names');
const btnExport = document.getElementById('btn-export');
const btnNew = document.getElementById('btn-new');
const btnShare = document.getElementById('btn-share');
const btnTheme = document.getElementById('btn-theme');
const toastEl = document.getElementById('toast');

// Name modal refs
const nameModal = document.getElementById('name-modal');
const nameModalDesc = document.getElementById('name-modal-desc');
const nameModalForm = document.getElementById('name-modal-form');
const nameModalInput = document.getElementById('name-modal-input');

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('show');
  }, 2400);
}

function getCurrentUserName() {
  return authorInput.value.trim() || getSavedBoardName(roomId);
}

function getSelfProfile() {
  return {
    clientId,
    name: getCurrentUserName() || 'Joining...',
  };
}

function openNameModal(isCreator = false) {
  nameModalDesc.textContent = isCreator
    ? 'Enter your name for this board. You will be the board owner.'
    : 'Enter your name for this board so teammates can see who is online.';
  nameModalInput.value = '';
  nameModal.classList.remove('hidden');
  requestAnimationFrame(() => nameModalInput.focus());
}

function closeNameModal() {
  nameModal.classList.add('hidden');
}

function getRoomIdFromHash() {
  return parseBoardCode(window.location.hash);
}

function setRoomHash(id, push = false) {
  const nextHash = id ? `#${id}` : window.location.pathname;
  if (push) {
    window.history.pushState(null, '', nextHash);
  } else {
    window.history.replaceState(null, '', nextHash);
  }
}

async function showLandingScreen() {
  if (roomSync) {
    await roomSync.destroy();
    roomSync = null;
  }
  roomId = '';
  state = null;
  remotePeers = [];
  openPickerCardId = null;
  editingCardId = null;
  closeNameModal();

  boardView.classList.add('hidden');
  landingScreen.classList.remove('hidden');
  document.title = 'SatisRetro — Ephemeral P2P Team Retro';

  createBoardTitleInput.value = '';
  createUserNameInput.value = '';
  joinBoardCodeInput.value = '';
  joinUserNameInput.value = '';
  requestAnimationFrame(() => createBoardTitleInput.focus());
}

function renderPresenceList() {
  const ownerId = state?.owner?.id || null;
  const selfName = getCurrentUserName() || 'Setting name...';

  const users = [
    {
      name: selfName,
      isSelf: true,
      isOwner: Boolean(ownerId && ownerId === clientId),
    },
    ...remotePeers.map((p) => ({
      name: p.name || 'Joining...',
      isSelf: false,
      isOwner: Boolean(ownerId && p.clientId && p.clientId === ownerId),
    })),
  ];

  presenceListEl.innerHTML = '';
  for (const user of users) {
    const li = document.createElement('li');
    li.className = 'presence-item';

    const dot = document.createElement('span');
    dot.className = 'presence-item-dot';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'presence-item-name';
    nameSpan.textContent = user.name;

    li.append(dot, nameSpan);

    if (user.isSelf) {
      const tag = document.createElement('span');
      tag.className = 'presence-tag';
      tag.textContent = 'you';
      li.appendChild(tag);
    }
    if (user.isOwner) {
      const ownerTag = document.createElement('span');
      ownerTag.className = 'presence-tag owner';
      ownerTag.textContent = 'owner';
      li.appendChild(ownerTag);
    }

    presenceListEl.appendChild(li);
  }
}

function updatePresenceUI() {
  statusDot.className = `status-dot ${connectionStatus}`;
  const totalOnline = remotePeers.length + 1;
  if (connectionStatus === 'offline') {
    presenceText.textContent = 'Offline (local only)';
  } else if (connectionStatus === 'connecting' && remotePeers.length === 0) {
    presenceText.textContent = 'Connecting...';
  } else if (totalOnline === 1) {
    presenceText.textContent = '1 online · Share link';
  } else {
    presenceText.textContent = `${totalOnline} online`;
  }
  renderPresenceList();
}

function commitLocalChange(mutator) {
  mutator(state);
  saveBoardState(roomId, state);
  render();
  if (roomSync) {
    roomSync.broadcastState(state);
  }
}

function handleRemoteState(remoteState) {
  const before = JSON.stringify(state);
  const merged = mergeBoardState(state, remoteState);
  const after = JSON.stringify(merged);
  if (before !== after) {
    state = merged;
    saveBoardState(roomId, state);
    render();
    renderPresenceList();
  }
}

async function joinBoard(nextRoomId, { isCreator = false, initialTitle = 'Team Retro' } = {}) {
  if (roomSync) {
    await roomSync.destroy();
    roomSync = null;
  }

  landingScreen.classList.add('hidden');
  boardView.classList.remove('hidden');

  roomId = nextRoomId;
  editingCardId = null;
  openPickerCardId = null;
  remotePeers = [];
  connectionStatus = 'connecting';
  state = loadBoardState(roomId, isCreator ? clientId : null, initialTitle);
  saveBoardState(roomId, state);

  // Per-board name: never carries over from another board
  const boardName = getSavedBoardName(roomId);
  authorInput.value = boardName;

  render();
  updatePresenceUI();

  if (!boardName) {
    openNameModal(isCreator);
  } else {
    closeNameModal();
  }

  roomSync = createRoomSync(roomId, {
    getState: () => state,
    getSelfProfile,
    onRemoteState: handleRemoteState,
    onPeersChange: (peersList) => {
      remotePeers = peersList;
      updatePresenceUI();
    },
    onStatusChange: (status) => {
      connectionStatus = status;
      updatePresenceUI();
    },
  });
}

function addCard(columnId, text) {
  const trimmed = text.trim();
  if (!trimmed) return;
  const authorName = getCurrentUserName();
  if (!authorName) {
    openNameModal(isOwner(state, clientId));
    return;
  }

  const now = Date.now();
  const id = crypto.randomUUID ? crypto.randomUUID() : `${now}-${Math.random().toString(36).slice(2, 8)}`;

  commitLocalChange((s) => {
    s.cards[id] = {
      id,
      column: columnId,
      text: trimmed,
      authorId: clientId,
      authorName,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      reactions: {},
    };
  });
}

function updateCardText(cardId, nextText) {
  const trimmed = nextText.trim();
  if (!trimmed) {
    deleteCard(cardId);
    return;
  }
  commitLocalChange((s) => {
    const card = s.cards[cardId];
    if (!card || card.deleted) return;
    card.text = trimmed;
    card.updatedAt = Date.now();
  });
}

function deleteCard(cardId) {
  commitLocalChange((s) => {
    const card = s.cards[cardId];
    if (!card || card.deleted) return;
    card.deleted = true;
    card.updatedAt = Date.now();
  });
}

function moveCard(cardId, targetColumn) {
  const card = state.cards[cardId];
  if (!card || card.deleted || card.column === targetColumn) return;
  commitLocalChange((s) => {
    s.cards[cardId].column = targetColumn;
    s.cards[cardId].updatedAt = Date.now();
  });
}

function toggleReaction(cardId, reactionKey) {
  commitLocalChange((s) => {
    const card = s.cards[cardId];
    if (!card || card.deleted) return;
    if (!card.reactions) card.reactions = {};
    if (!card.reactions[reactionKey]) card.reactions[reactionKey] = {};
    const currentlyActive = Boolean(card.reactions[reactionKey][clientId]?.active);
    card.reactions[reactionKey][clientId] = {
      active: !currentlyActive,
      name: getCurrentUserName() || 'Someone',
      updatedAt: Date.now(),
    };
  });
}

function buildColumnsSkeleton() {
  boardEl.innerHTML = '';

  for (const col of COLUMNS) {
    const section = document.createElement('section');
    section.className = 'column';
    section.dataset.column = col.id;
    section.dataset.accent = col.accent;

    section.innerHTML = `
      <div class="column-header">
        <div class="column-title-wrap">
          <span class="column-dot" aria-hidden="true"></span>
          <h2 class="column-title">${col.title}</h2>
        </div>
        <span class="column-count" data-count-for="${col.id}">0</span>
      </div>
      <form class="add-card-form" data-form-for="${col.id}">
        <textarea
          class="add-card-input"
          placeholder="${col.placeholder}"
          rows="2"
          aria-label="Add card to ${col.title}"
        ></textarea>
        <div class="add-card-actions">
          <span class="hint-text">Enter to add · Shift+Enter for newline</span>
          <button class="btn btn-primary btn-add" type="submit">Add card</button>
        </div>
      </form>
      <div class="cards-list" data-list-for="${col.id}"></div>
    `;

    const form = section.querySelector('.add-card-form');
    const textarea = section.querySelector('.add-card-input');

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      addCard(col.id, textarea.value);
      textarea.value = '';
      textarea.focus();
    });

    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        addCard(col.id, textarea.value);
        textarea.value = '';
      }
    });

    section.addEventListener('dragover', (e) => {
      if (!draggedCardId) return;
      e.preventDefault();
      section.classList.add('drag-over');
    });

    section.addEventListener('dragleave', (e) => {
      if (!section.contains(e.relatedTarget)) {
        section.classList.remove('drag-over');
      }
    });

    section.addEventListener('drop', (e) => {
      e.preventDefault();
      section.classList.remove('drag-over');
      if (draggedCardId) {
        moveCard(draggedCardId, col.id);
        draggedCardId = null;
      }
    });

    boardEl.appendChild(section);
  }
}

function createCardElement(card) {
  const el = document.createElement('article');
  const isOwn = card.authorId === clientId;
  // Even the owner cannot see other people's cards (text or name) while blurMode is enabled
  const isBlurred = Boolean(state.blurMode?.value) && !isOwn;
  const hideNames = Boolean(state.hideNames?.value);

  el.className = `card${isBlurred ? ' blurred' : ''}`;
  el.draggable = editingCardId !== card.id && !isBlurred;
  el.dataset.cardId = card.id;

  el.addEventListener('dragstart', (e) => {
    if (editingCardId === card.id || isBlurred) {
      e.preventDefault();
      return;
    }
    draggedCardId = card.id;
    el.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', card.id);
  });

  el.addEventListener('dragend', () => {
    draggedCardId = null;
    el.classList.remove('dragging');
    document.querySelectorAll('.column.drag-over').forEach((c) => c.classList.remove('drag-over'));
  });

  if (editingCardId === card.id && !isBlurred) {
    const textarea = document.createElement('textarea');
    textarea.className = 'card-edit-textarea';
    textarea.value = card.text;

    const actions = document.createElement('div');
    actions.className = 'card-edit-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-ghost btn-add';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => {
      editingCardId = null;
      render();
    });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary btn-add';
    saveBtn.textContent = 'Save';
    saveBtn.addEventListener('click', () => {
      editingCardId = null;
      updateCardText(card.id, textarea.value);
    });

    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        editingCardId = null;
        updateCardText(card.id, textarea.value);
      } else if (e.key === 'Escape') {
        editingCardId = null;
        render();
      }
    });

    actions.append(cancelBtn, saveBtn);
    el.append(textarea, actions);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    });
    return el;
  }

  const topRow = document.createElement('div');
  topRow.className = 'card-top';

  const body = document.createElement('div');
  body.className = 'card-body';
  body.textContent = card.text;
  topRow.appendChild(body);

  // Hide edit/delete on blurred cards so nobody (including owner) can peek via edit
  if (!isBlurred) {
    const controls = document.createElement('div');
    controls.className = 'card-controls';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'card-btn';
    editBtn.title = 'Edit card';
    editBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
      </svg>
    `;
    editBtn.addEventListener('click', () => {
      editingCardId = card.id;
      openPickerCardId = null;
      render();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'card-btn delete-btn';
    delBtn.title = 'Delete card';
    delBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="3 6 5 6 21 6"></polyline>
        <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
        <path d="M10 11v6"></path>
        <path d="M14 11v6"></path>
      </svg>
    `;
    delBtn.addEventListener('click', () => deleteCard(card.id));

    controls.append(editBtn, delBtn);
    topRow.appendChild(controls);
  }

  // Reactions + optional author on a single compact bottom row
  const reactionsBar = document.createElement('div');
  reactionsBar.className = 'card-reactions-bar';

  for (const r of REACTIONS) {
    const count = countReaction(card, r.key);
    if (count === 0) continue;
    const reacted = hasReacted(card, r.key, clientId);
    const users = getReactionUsers(card, r.key);

    const pillWrap = document.createElement('div');
    pillWrap.className = 'reaction-pill-wrap';

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `reaction-pill${reacted ? ' reacted' : ''}`;
    pill.textContent = `${r.emoji} ${count}`;
    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleReaction(card.id, r.key);
    });

    const tooltip = document.createElement('div');
    tooltip.className = 'reaction-tooltip';
    tooltip.setAttribute('role', 'tooltip');
    tooltip.textContent = users.join(', ');

    pillWrap.append(pill, tooltip);
    reactionsBar.appendChild(pillWrap);
  }

  const addWrap = document.createElement('div');
  addWrap.className = 'reaction-add-wrap';

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'reaction-add-btn';
  addBtn.title = 'Add reaction';
  addBtn.setAttribute('aria-label', 'Add reaction');
  addBtn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="10"></circle>
      <path d="M8 14s1.5 2 4 2 4-2 4-2"></path>
      <line x1="9" y1="9" x2="9.01" y2="9"></line>
      <line x1="15" y1="9" x2="15.01" y2="9"></line>
    </svg>
  `;
  addBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openPickerCardId = openPickerCardId === card.id ? null : card.id;
    render();
  });
  addWrap.appendChild(addBtn);

  if (openPickerCardId === card.id) {
    const picker = document.createElement('div');
    picker.className = 'reaction-picker';
    picker.addEventListener('click', (e) => e.stopPropagation());

    for (const r of REACTIONS) {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = `reaction-option${hasReacted(card, r.key, clientId) ? ' reacted' : ''}`;
      opt.title = r.label;
      opt.textContent = r.emoji;
      opt.addEventListener('click', () => {
        openPickerCardId = null;
        toggleReaction(card.id, r.key);
      });
      picker.appendChild(opt);
    }
    addWrap.appendChild(picker);
  }

  reactionsBar.appendChild(addWrap);

  const footer = document.createElement('div');
  footer.className = 'card-footer';
  footer.appendChild(reactionsBar);

  if (!hideNames) {
    const author = document.createElement('span');
    author.className = 'card-author';
    author.textContent = card.authorName ? card.authorName : 'Anonymous';
    footer.appendChild(author);
  }

  el.append(topRow, footer);
  return el;
}

function render() {
  if (!state) return;

  const boardTitle = state.title?.value || 'Team Retro';
  titleEl.textContent = boardTitle;
  titleEl.title = boardTitle;
  document.title = `${boardTitle} — SatisRetro`;

  const userIsOwner = isOwner(state, clientId);
  const blurActive = Boolean(state.blurMode?.value);
  const hideNamesActive = Boolean(state.hideNames?.value);

  // Always visible to everyone; only the board owner can toggle
  btnBlur.disabled = !userIsOwner;
  btnBlur.classList.toggle('active', blurActive);
  btnBlur.querySelector('.btn-label').textContent = userIsOwner
    ? blurActive
      ? 'Reveal all'
      : 'Hide others'
    : blurActive
      ? 'Cards hidden'
      : 'Cards visible';
  btnBlur.title = userIsOwner
    ? blurActive
      ? 'Click to reveal all cards to everyone'
      : "Blur other people's cards while writing"
    : blurActive
      ? 'Cards are currently hidden (only the board owner can reveal them)'
      : 'Cards are currently visible (only the board owner can hide them)';

  // Always visible to everyone; only the board owner can toggle
  btnHideNames.disabled = !userIsOwner;
  btnHideNames.classList.toggle('active', hideNamesActive);
  btnHideNames.querySelector('.btn-label').textContent = userIsOwner
    ? hideNamesActive
      ? 'Reveal names'
      : 'Hide names'
    : hideNamesActive
      ? 'Names hidden'
      : 'Names shown';
  btnHideNames.title = userIsOwner
    ? hideNamesActive
      ? 'Click to reveal author names on cards'
      : 'Do not show author names on cards'
    : hideNamesActive
      ? 'Author names on cards are hidden by the board owner'
      : 'Author names are shown on cards (only the board owner can change this)';

  const allCards = Object.values(state.cards).filter((c) => !c.deleted);

  for (const col of COLUMNS) {
    const colCards = allCards
      .filter((c) => c.column === col.id)
      .sort((a, b) => b.createdAt - a.createdAt);

    const countEl = boardEl.querySelector(`[data-count-for="${col.id}"]`);
    const listEl = boardEl.querySelector(`[data-list-for="${col.id}"]`);
    if (countEl) countEl.textContent = String(colCards.length);
    if (!listEl) continue;

    listEl.innerHTML = '';
    if (colCards.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No cards yet';
      listEl.appendChild(empty);
    } else {
      for (const card of colCards) {
        listEl.appendChild(createCardElement(card));
      }
    }
  }
}

// Theme handling
function initTheme() {
  const saved = localStorage.getItem('satisretro:theme');
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = saved || (prefersDark ? 'dark' : 'light');
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  btnTheme.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
  localStorage.setItem('satisretro:theme', theme);
}

// Close reaction picker on outside click
document.addEventListener('click', () => {
  if (openPickerCardId !== null) {
    openPickerCardId = null;
    render();
  }
});

// Landing forms
createBoardForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const boardTitle = createBoardTitleInput.value.trim() || 'Team Retro';
  const userName = createUserNameInput.value.trim();
  if (!userName) {
    createUserNameInput.focus();
    return;
  }

  const nextId = generateRoomId();
  saveBoardName(nextId, userName);
  setRoomHash(nextId, true);
  joinBoard(nextId, { isCreator: true, initialTitle: boardTitle });
});

joinBoardForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = parseBoardCode(joinBoardCodeInput.value);
  const userName = joinUserNameInput.value.trim();
  if (!code) {
    showToast('Please enter a valid board code (at least 4 characters)');
    joinBoardCodeInput.focus();
    return;
  }
  if (!userName) {
    joinUserNameInput.focus();
    return;
  }

  saveBoardName(code, userName);
  setRoomHash(code, true);
  joinBoard(code, { isCreator: false });
});

// Brand home link
brandHome.addEventListener('click', (e) => {
  e.preventDefault();
  setRoomHash('', true);
  showLandingScreen();
});

// Name modal submission (when joining via direct share link)
nameModalForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = nameModalInput.value.trim();
  if (!name) {
    nameModalInput.focus();
    return;
  }
  saveBoardName(roomId, name);
  authorInput.value = name;
  closeNameModal();
  renderPresenceList();
  if (roomSync) {
    roomSync.broadcastProfile(getSelfProfile());
  }
});

// Wire topbar events
authorInput.addEventListener('input', () => {
  const trimmed = authorInput.value.trim();
  if (trimmed) {
    saveBoardName(roomId, trimmed);
    renderPresenceList();
    if (roomSync) {
      roomSync.broadcastProfile(getSelfProfile());
    }
  }
});

authorInput.addEventListener('blur', () => {
  if (!authorInput.value.trim()) {
    const saved = getSavedBoardName(roomId);
    if (saved) {
      authorInput.value = saved;
    } else {
      openNameModal(isOwner(state, clientId));
    }
  }
});

btnBlur.addEventListener('click', () => {
  if (!isOwner(state, clientId)) return;
  commitLocalChange((s) => {
    s.blurMode = {
      value: !s.blurMode?.value,
      updatedAt: Date.now(),
      by: clientId,
    };
  });
  showToast(state.blurMode.value ? "Other people's cards are hidden" : 'All cards revealed for everyone');
});

btnHideNames.addEventListener('click', () => {
  if (!isOwner(state, clientId)) return;
  commitLocalChange((s) => {
    s.hideNames = {
      value: !s.hideNames?.value,
      updatedAt: Date.now(),
      by: clientId,
    };
  });
  showToast(state.hideNames.value ? 'Author names hidden on all cards' : 'Author names revealed on cards');
});

btnExport.addEventListener('click', async () => {
  const exportState = state.blurMode?.value
    ? {
        ...state,
        cards: Object.fromEntries(
          Object.entries(state.cards).map(([id, card]) => [
            id,
            card.authorId === clientId
              ? card
              : { ...card, text: '[Hidden until revealed]', authorName: '' },
          ])
        ),
      }
    : state;

  const md = exportBoardToMarkdown(exportState);
  try {
    await navigator.clipboard.writeText(md);
    showToast('Markdown copied to clipboard');
  } catch {
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${roomId || 'retro'}.md`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Markdown downloaded');
  }
});

btnNew.addEventListener('click', () => {
  const homeUrl = `${window.location.origin}${window.location.pathname}`;
  window.open(homeUrl, '_blank', 'noopener');
});

btnShare.addEventListener('click', async () => {
  const url = window.location.href;
  try {
    await navigator.clipboard.writeText(url);
    showToast(`Link copied! Code: ${roomId}`);
  } catch {
    window.prompt('Copy this board link:', url);
  }
});

btnTheme.addEventListener('click', () => {
  const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

window.addEventListener('hashchange', () => {
  const hashId = getRoomIdFromHash();
  if (!hashId) {
    showLandingScreen();
  } else if (hashId !== roomId) {
    joinBoard(hashId, { isCreator: false });
  }
});

// Boot
initTheme();
buildColumnsSkeleton();

const existingHash = getRoomIdFromHash();
if (existingHash) {
  joinBoard(existingHash, { isCreator: false });
} else {
  showLandingScreen();
}
