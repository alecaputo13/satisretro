import './style.css';
import {
  COLUMNS,
  RADIO_STATIONS,
  REACTIONS,
  countReaction,
  exportBoardToMarkdown,
  generateRoomId,
  getAvailableStations,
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
let knownPeers = new Map(); // key -> display name
let isReady = false;
let wasEveryoneReady = false;
let timerPopoverOpen = false;
let transferPopoverOpen = false;
let mobileMenuOpen = false;
let ownerCheckReady = false;
let ownerCheckTimerId = null;
let lastTimerUpdatedAt = 0;
let timerIntervalId = null;
let timerClearTimeoutId = null;
let localMuted = true;
let localVolume = 0.35;
let autoplayBlocked = false;
let activeAudioStationId = null;
let triedFallbackStream = false;
let audioFadeFrameId = null;
const FADE_DURATION_MS = 450;
const radioAudio = new Audio();
radioAudio.preload = 'none';

// View containers
const landingScreen = document.getElementById('landing-screen');
const boardView = document.getElementById('board-view');

// Landing form refs
const landingUserNameInput = document.getElementById('landing-user-name');
const createBoardForm = document.getElementById('create-board-form');
const createBoardTitleInput = document.getElementById('create-board-title');
const joinBoardForm = document.getElementById('join-board-form');
const joinBoardCodeInput = document.getElementById('join-board-code');

// Board DOM refs
const boardEl = document.getElementById('board');
const titleInput = document.getElementById('board-title');
const authorNameEl = document.getElementById('author-name');
const statusDot = document.getElementById('status-dot');
const presenceWrap = document.getElementById('presence-wrap');
const presencePill = document.getElementById('presence-pill');
const presenceNoticesEl = document.getElementById('presence-notices');
const presenceText = document.getElementById('presence-text');
const presencePopover = document.getElementById('presence-popover');
const presenceListEl = document.getElementById('presence-list');
const btnClaimOwner = document.getElementById('btn-claim-owner');
const transferWrap = document.getElementById('transfer-wrap');
const btnTransferOwner = document.getElementById('btn-transfer-owner');
const transferPopover = document.getElementById('transfer-popover');
const transferListEl = document.getElementById('transfer-list');
const btnMobileMenu = document.getElementById('btn-mobile-menu');
const mobileMenuPopover = document.getElementById('mobile-menu-popover');
const mobileMenuUsername = document.getElementById('mobile-menu-username');
const mobileMenuOwnerTag = document.getElementById('mobile-menu-owner-tag');
const mmClaimOwner = document.getElementById('mm-claim-owner');
const mmTimer = document.getElementById('mm-timer');
const mmBlur = document.getElementById('mm-blur');
const mmHideNames = document.getElementById('mm-hide-names');
const mmTransfer = document.getElementById('mm-transfer');
const mmClear = document.getElementById('mm-clear');
const mmExport = document.getElementById('mm-export');
const mmNew = document.getElementById('mm-new');
const helpSwitcher = document.querySelector('.help-switcher');
const btnHelp = document.getElementById('btn-help');
const helpPopover = document.querySelector('.help-popover');
const themeSwitcher = document.querySelector('.theme-switcher');
const themePopover = document.querySelector('.theme-popover');
const btnBlur = document.getElementById('btn-blur');
const btnHideNames = document.getElementById('btn-hide-names');
const btnExport = document.getElementById('btn-export');
const btnClearBoard = document.getElementById('btn-clear-board');
const btnNew = document.getElementById('btn-new');
const btnShare = document.getElementById('btn-share');
const btnThemeCurrent = document.getElementById('btn-theme-current');
const themeCurrentIcon = document.getElementById('theme-current-icon');
const themeOptButtons = document.querySelectorAll('.theme-opt');
const toastStackEl = document.getElementById('toast-stack');

// Music refs
const musicWrap = document.getElementById('music-wrap');
const btnMusic = document.getElementById('btn-music');
const musicIcon = document.getElementById('music-icon');
const musicLabel = document.getElementById('music-label');
const musicPopover = document.getElementById('music-popover');
const musicOwnerSection = document.getElementById('music-owner-section');
const musicStationsEl = document.getElementById('music-stations');
const musicVolumeSection = document.getElementById('music-volume-section');
const btnMusicMobileMute = document.getElementById('btn-music-mobile-mute');
const musicVolumeInput = document.getElementById('music-volume');
const musicVolumePct = document.getElementById('music-volume-pct');

const isTouchDevice = () =>
  Boolean(window.matchMedia && window.matchMedia('(hover: none), (pointer: coarse)').matches);

function closeMobileMenu() {
  if (!mobileMenuOpen) return;
  mobileMenuOpen = false;
  mobileMenuPopover.classList.add('hidden');
  btnMobileMenu.classList.remove('active');
  btnMobileMenu.setAttribute('aria-expanded', 'false');
}

function isOwnerOnline() {
  if (!state) return true;
  const ownerId = state.owner?.id || null;
  if (!ownerId) return false;
  if (ownerId === clientId) return true;
  if (remotePeers.some((p) => p.clientId === ownerId)) return true;
  // Wait while any peer is still mid-handshake and hasn't sent their clientId yet
  if (remotePeers.some((p) => !p.clientId)) return true;
  return false;
}

function canClaimOwnership() {
  return Boolean(state) && !isOwner(state, clientId) && ownerCheckReady && !isOwnerOnline();
}

function updateClaimOwnerUI() {
  const showClaim = canClaimOwnership();
  btnClaimOwner.classList.toggle('hidden', !showClaim);
  mmClaimOwner.classList.toggle('hidden', !showClaim);
}

function scheduleOwnerCheckReady(delayMs = 2000) {
  clearTimeout(ownerCheckTimerId);
  if (ownerCheckReady) return;
  ownerCheckTimerId = setTimeout(() => {
    ownerCheckTimerId = null;
    ownerCheckReady = true;
    updateClaimOwnerUI();
  }, delayMs);
}

function claimOwnership() {
  if (!canClaimOwnership()) return;
  const now = Date.now();
  const nextGen = (state.owner?.generation || 0) + 1;

  commitLocalChange((s) => {
    s.owner = {
      id: clientId,
      createdAt: s.owner?.createdAt || now,
      generation: nextGen,
      updatedAt: now,
      claimedBy: clientId,
    };
  });
  updatePresenceUI();
  showToast('You are now the board owner');
}

function updateMobileMenuUI() {
  if (!state) return;
  const userIsOwner = isOwner(state, clientId);
  const blurActive = Boolean(state.blurMode?.value);
  const hideNamesActive = Boolean(state.hideNames?.value);
  const activeCardCount = Object.values(state.cards).filter((c) => !c.deleted).length;

  mobileMenuUsername.textContent = getCurrentUserName() || '—';
  mobileMenuOwnerTag.classList.toggle('hidden', !userIsOwner);

  updateClaimOwnerUI();
  mmTimer.classList.toggle('hidden', !userIsOwner);
  mmTransfer.classList.toggle('hidden', !userIsOwner);
  mmClear.classList.toggle('hidden', !userIsOwner);
  mmClear.disabled = !userIsOwner || activeCardCount === 0;

  mmBlur.disabled = !userIsOwner;
  mmBlur.classList.toggle('active', blurActive);
  mmBlur.querySelector('svg').innerHTML = blurActive ? BLUR_ICONS.hidden : BLUR_ICONS.visible;
  mmBlur.querySelector('.mm-label').textContent = btnBlur.querySelector('.btn-label').textContent;

  mmHideNames.disabled = !userIsOwner;
  mmHideNames.classList.toggle('active', hideNamesActive);
  mmHideNames.querySelector('svg').innerHTML = hideNamesActive ? NAMES_ICONS.hidden : NAMES_ICONS.visible;
  mmHideNames.querySelector('.mm-label').textContent = btnHideNames.querySelector('.btn-label').textContent;

  mobileMenuPopover.classList.toggle('hidden', !mobileMenuOpen);
  btnMobileMenu.classList.toggle('active', mobileMenuOpen);
  btnMobileMenu.setAttribute('aria-expanded', String(mobileMenuOpen));
}

function closeMobilePopovers(except = null) {
  const wraps = [presenceWrap, musicWrap, helpSwitcher, themeSwitcher];
  for (const w of wraps) {
    if (w && w !== except) w.classList.remove('mobile-open');
  }
}

// Timer & Ready refs
const timerWrap = document.getElementById('timer-wrap');
const btnTimer = document.getElementById('btn-timer');
const timerLabel = document.getElementById('timer-label');
const timerPopover = document.getElementById('timer-popover');
const timerSetupControls = document.getElementById('timer-setup-controls');
const timerRunningControls = document.getElementById('timer-running-controls');
const timerMinutesInput = document.getElementById('timer-minutes');
const btnTimerStart = document.getElementById('btn-timer-start');
const btnTimerAdd1m = document.getElementById('btn-timer-add-1m');
const btnTimerStop = document.getElementById('btn-timer-stop');
const btnReady = document.getElementById('btn-ready');
const readyCountEl = document.getElementById('ready-count');

// Name modal refs
const nameModal = document.getElementById('name-modal');
const nameModalDesc = document.getElementById('name-modal-desc');
const nameModalForm = document.getElementById('name-modal-form');
const nameModalInput = document.getElementById('name-modal-input');

// Clear board confirmation modal refs
const clearModal = document.getElementById('clear-modal');
const clearModalDesc = document.getElementById('clear-modal-desc');
const btnClearCancel = document.getElementById('btn-clear-cancel');
const btnClearConfirm = document.getElementById('btn-clear-confirm');

function pushStackedItem(container, el, durationMs = 2800, maxItems = 4) {
  while (container.children.length >= maxItems) {
    container.firstElementChild.remove();
  }
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));

  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 220);
  }, durationMs);
}

function showToast(message) {
  const item = document.createElement('div');
  item.className = 'toast';
  item.textContent = message;
  pushStackedItem(toastStackEl, item, 2600, 4);
}

function showPresenceNotice(name, kind) {
  const item = document.createElement('div');
  item.className = 'presence-notice';
  const dot = document.createElement('span');
  dot.className = `presence-notice-dot ${kind}`;
  const text = document.createElement('span');
  text.textContent = kind === 'joined' ? `${name} joined` : `${name} left`;
  item.append(dot, text);
  pushStackedItem(presenceNoticesEl, item, 2800, 4);
}

function diffAndNotifyPeers(nextPeers) {
  const currentMap = new Map();
  for (const p of nextPeers) {
    const cleanName = (p.name || '').trim();
    if (!cleanName || cleanName === 'Joining...') continue;
    const key = p.clientId || cleanName;
    currentMap.set(key, cleanName);
  }

  for (const [key, name] of currentMap.entries()) {
    if (!knownPeers.has(key)) {
      showPresenceNotice(name, 'joined');
    }
  }

  for (const [key, name] of knownPeers.entries()) {
    if (!currentMap.has(key)) {
      showPresenceNotice(name, 'left');
    }
  }

  knownPeers = currentMap;
}

function getCurrentUserName() {
  return getSavedBoardName(roomId);
}

const MUSIC_NOTE_SVG =
  '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>';
const EQ_BARS_HTML = '<span class="eq-bars" aria-hidden="true"><span></span><span></span><span></span></span>';
const VOL_ON_SVG =
  '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><path d="M19.07 4.93a10 10 0 0 1 0 14.14" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07" /></svg>';
const VOL_OFF_SVG =
  '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><line x1="23" y1="9" x2="17" y2="15" /><line x1="17" y1="9" x2="23" y2="15" /></svg>';

function getStationById(id) {
  return RADIO_STATIONS.find((s) => s.id === id) || null;
}

function cancelAudioFade() {
  if (audioFadeFrameId !== null) {
    cancelAnimationFrame(audioFadeFrameId);
    audioFadeFrameId = null;
  }
}

function fadeAudioTo(targetVol, durationMs = FADE_DURATION_MS, onComplete = null) {
  cancelAudioFade();
  const clampedTarget = Math.min(1, Math.max(0, targetVol));
  const startVol = radioAudio.volume;
  if (Math.abs(startVol - clampedTarget) < 0.005 || durationMs <= 0) {
    radioAudio.volume = clampedTarget;
    if (onComplete) onComplete();
    return;
  }

  const startTime = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - startTime) / durationMs);
    // Smooth ease-out curve
    const eased = 1 - (1 - t) * (1 - t);
    radioAudio.volume = startVol + (clampedTarget - startVol) * eased;
    if (t < 1) {
      audioFadeFrameId = requestAnimationFrame(step);
    } else {
      audioFadeFrameId = null;
      radioAudio.volume = clampedTarget;
      if (onComplete) onComplete();
    }
  };
  audioFadeFrameId = requestAnimationFrame(step);
}

function playWithFadeIn() {
  if (localMuted) return Promise.resolve();
  cancelAudioFade();
  const station = getStationById(state?.music?.stationId);
  if (!station) return Promise.resolve();
  if (!radioAudio.src) {
    activeAudioStationId = station.id;
    triedFallbackStream = false;
    radioAudio.src = station.url;
  }
  radioAudio.muted = false;
  radioAudio.volume = 0;
  return radioAudio.play().then(() => {
    autoplayBlocked = false;
    fadeAudioTo(localMuted ? 0 : localVolume, FADE_DURATION_MS);
    updateMusicUI();
  });
}

function stopAudioPlayback({ immediate = false } = {}) {
  const clearStream = () => {
    activeAudioStationId = null;
    autoplayBlocked = false;
    triedFallbackStream = false;
    radioAudio.pause();
    radioAudio.removeAttribute('src');
    radioAudio.load();
  };

  if (immediate || radioAudio.paused || radioAudio.volume <= 0.005) {
    cancelAudioFade();
    clearStream();
  } else {
    activeAudioStationId = null;
    fadeAudioTo(0, FADE_DURATION_MS, () => {
      // Only clear if a new station wasn't started during the fade-out
      if (activeAudioStationId === null) {
        clearStream();
      }
    });
  }
}

function syncAudioPlayback() {
  const targetId = state?.music?.stationId || null;
  if (!targetId) {
    if (activeAudioStationId !== null || !radioAudio.paused) {
      stopAudioPlayback();
    }
    return;
  }

  const station = getStationById(targetId);
  if (!station) {
    stopAudioPlayback();
    return;
  }

  const startStation = () => {
    activeAudioStationId = targetId;
    triedFallbackStream = false;
    autoplayBlocked = false;
    if (localMuted) {
      // Never load or play stream while muted
      radioAudio.muted = true;
      radioAudio.pause();
      radioAudio.removeAttribute('src');
      return;
    }
    radioAudio.src = station.url;
    playWithFadeIn().catch(() => {
      autoplayBlocked = true;
      updateMusicUI();
    });
  };

  if (activeAudioStationId !== targetId) {
    if (!radioAudio.paused && radioAudio.volume > 0.005) {
      activeAudioStationId = targetId;
      fadeAudioTo(0, 300, () => {
        if (state?.music?.stationId === targetId) {
          startStation();
        }
      });
    } else {
      startStation();
    }
  } else if (!localMuted && radioAudio.paused && !autoplayBlocked) {
    playWithFadeIn().catch(() => {
      autoplayBlocked = true;
      updateMusicUI();
    });
  } else if (localMuted && !radioAudio.paused) {
    fadeAudioTo(0, FADE_DURATION_MS, () => {
      if (localMuted) {
        radioAudio.muted = true;
        radioAudio.pause();
      }
    });
  }
}

radioAudio.addEventListener('error', () => {
  if (!activeAudioStationId || triedFallbackStream) return;
  const station = getStationById(activeAudioStationId);
  if (station?.fallbackUrl) {
    triedFallbackStream = true;
    radioAudio.src = station.fallbackUrl;
    if (!localMuted) {
      playWithFadeIn().catch(() => {
        autoplayBlocked = true;
        updateMusicUI();
      });
    }
  }
});

function updateMusicUI() {
  if (!state) {
    musicWrap.classList.add('hidden');
    return;
  }

  const userIsOwner = isOwner(state, clientId);
  const station = getStationById(state.music?.stationId);
  const playing = Boolean(station);
  const isMutedOrBlocked = playing && (localMuted || autoplayBlocked);

  // Hidden for participants until the owner starts playing a station
  musicWrap.classList.toggle('hidden', !userIsOwner && !playing);
  btnMusic.classList.toggle('playing', playing);
  btnMusic.classList.toggle('muted', isMutedOrBlocked);

  if (!playing) {
    musicIcon.innerHTML = MUSIC_NOTE_SVG;
    musicLabel.textContent = 'Music';
    btnMusic.title = 'Hover to choose a background radio genre';
  } else if (isMutedOrBlocked) {
    musicIcon.innerHTML = VOL_OFF_SVG;
    musicLabel.textContent = station.name;
    btnMusic.title = `Click to unmute ${station.name}`;
  } else {
    musicIcon.innerHTML = EQ_BARS_HTML;
    musicLabel.textContent = station.name;
    btnMusic.title = `Playing: ${station.name} — click to mute`;
  }

  musicOwnerSection.classList.toggle('hidden', !userIsOwner);
  musicVolumeSection.classList.toggle('hidden', !playing);
  if (btnMusicMobileMute) {
    btnMusicMobileMute.textContent = isMutedOrBlocked ? 'Unmute radio' : 'Mute radio';
  }
  musicVolumeInput.value = String(Math.round(localVolume * 100));
  musicVolumePct.textContent = `${Math.round(localVolume * 100)}%`;

  if (userIsOwner) {
    musicStationsEl.replaceChildren();
    for (const s of getAvailableStations()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `music-station-btn${station?.id === s.id ? ' active' : ''}${s.limited ? ' seasonal' : ''}`;
      if (s.limited) {
        btn.title = 'Limited-time holiday special';
        btn.innerHTML = `<span class="music-station-name">${s.name}</span>`;
      } else {
        btn.textContent = s.name;
      }
      btn.addEventListener('click', () => {
        localMuted = false;
        autoplayBlocked = false;
        commitLocalChange((st) => {
          st.music = { stationId: s.id, updatedAt: Date.now(), by: clientId };
        });
        syncAudioPlayback();
        updateMusicUI();
        showToast(`Playing ${s.name}`);
      });
      musicStationsEl.appendChild(btn);
    }

    if (playing) {
      const offBtn = document.createElement('button');
      offBtn.type = 'button';
      offBtn.className = 'music-station-btn off-btn';
      offBtn.textContent = 'Turn off music';
      offBtn.addEventListener('click', () => {
        commitLocalChange((st) => {
          st.music = { stationId: null, updatedAt: Date.now(), by: clientId };
        });
        syncAudioPlayback();
        updateMusicUI();
        showToast('Music turned off');
      });
      musicStationsEl.appendChild(offBtn);
    }
  }
}

function getSelfProfile() {
  return {
    clientId,
    name: getCurrentUserName() || 'Joining...',
    ready: isReady,
  };
}

function formatTime(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function isTimerRunning() {
  return Boolean(state?.timer?.endAt && state.timer.endAt > Date.now());
}

function setLocalReady(nextReady) {
  if (isReady === nextReady) return;
  isReady = nextReady;
  updateReadyUI();
  renderPresenceList();
  if (roomSync) {
    roomSync.broadcastProfile(getSelfProfile());
  }
}

function updateReadyUI() {
  const totalOnline = remotePeers.length + 1;
  const readyCount = (isReady ? 1 : 0) + remotePeers.filter((p) => p.ready).length;
  btnReady.classList.toggle('is-ready', isReady);
  readyCountEl.textContent = `(${readyCount}/${totalOnline})`;
  btnReady.title = isReady
    ? 'You are ready (click to undo)'
    : 'Mark yourself as ready — when everyone is ready, the timer ends and cards reveal';
}

function scheduleTimerAutoClear(expectedUpdatedAt) {
  clearTimeout(timerClearTimeoutId);
  timerClearTimeoutId = setTimeout(() => {
    timerClearTimeoutId = null;
    if (!state || !isOwner(state, clientId)) return;
    if (state.timer?.endAt !== 0 || state.timer?.updatedAt !== expectedUpdatedAt) return;
    const now = Date.now();
    lastTimerUpdatedAt = now;
    commitLocalChange((s) => {
      s.timer = {
        ...(s.timer || { durationSec: 300, autoReveal: true }),
        endAt: null,
        updatedAt: now,
        by: clientId,
      };
    });
    updateTimerUI();
  }, 3000);
}

function checkAllReady() {
  if (!state) return;
  const everyoneReady = isReady && remotePeers.every((p) => p.ready);
  if (!everyoneReady) {
    wasEveryoneReady = false;
    return;
  }

  const justBecameAllReady = !wasEveryoneReady;
  wasEveryoneReady = true;

  const timerActive = isTimerRunning();
  const cardsHidden = Boolean(state.blurMode?.value);

  if (isOwner(state, clientId) && (timerActive || (justBecameAllReady && cardsHidden))) {
    // Everyone online is ready: end running timer (if any) and reveal all cards
    const now = Date.now();
    commitLocalChange((s) => {
      if (timerActive) {
        s.timer = {
          ...(s.timer || { durationSec: 300, autoReveal: true }),
          endAt: 0,
          updatedAt: now,
          by: clientId,
        };
      }
      if (s.blurMode?.value) {
        s.blurMode = {
          value: false,
          updatedAt: now,
          by: clientId,
        };
      }
    });
    if (timerActive) {
      lastTimerUpdatedAt = now;
      updateTimerUI();
      scheduleTimerAutoClear(now);
    }
    showToast('Everyone is ready! All cards revealed');
  } else if (justBecameAllReady) {
    showToast(timerActive || cardsHidden ? 'Everyone is ready! All cards revealed' : 'Everyone is ready!');
  }
}

function updateTimerUI() {
  if (!state) return;
  const userIsOwner = isOwner(state, clientId);
  const timer = state.timer || { endAt: null, durationSec: 300, autoReveal: true };
  const now = Date.now();
  const running = Boolean(timer.endAt && timer.endAt > now);
  const finished = timer.endAt === 0 || (timer.endAt !== null && timer.endAt <= now);

  // Show timer wrap to owner always, and to participants whenever a timer is running or just finished (00:00)
  const visible = userIsOwner || running || finished;
  timerWrap.classList.toggle('hidden', !visible);
  btnTimer.disabled = !userIsOwner;

  btnTimer.classList.remove('running', 'warning', 'finished');
  if (running) {
    const remaining = timer.endAt - now;
    timerLabel.textContent = formatTime(remaining);
    btnTimer.classList.add(remaining <= 30000 ? 'warning' : 'running');
    btnTimer.title = userIsOwner ? 'Timer running — click to add +1m or end timer' : 'Timer running';
  } else if (finished) {
    timerLabel.textContent = '00:00';
    btnTimer.classList.add('finished');
    btnTimer.title = userIsOwner ? 'Timer finished — click to set a new timer' : 'Timer finished';
  } else {
    timerLabel.textContent = 'Timer';
    btnTimer.title = 'Set a retro timer for the board';
  }

  timerSetupControls.classList.toggle('hidden', running);
  timerRunningControls.classList.toggle('hidden', !running);
  timerPopover.classList.toggle('hidden', !userIsOwner || !timerPopoverOpen);
}

function handleTimerTick() {
  if (!state?.timer?.endAt) return;
  const now = Date.now();
  if (state.timer.endAt > now) {
    updateTimerUI();
    return;
  }

  // Timer just hit 0
  if (isOwner(state, clientId) && state.timer.endAt > 0) {
    commitLocalChange((s) => {
      s.timer = {
        ...s.timer,
        endAt: 0,
        updatedAt: now,
        by: clientId,
      };
    });
    lastTimerUpdatedAt = now;
    updateTimerUI();
    scheduleTimerAutoClear(now);
    showToast("Time's up!");
  } else {
    updateTimerUI();
  }
}

function openNameModal(isCreator = false) {
  nameModalDesc.textContent = isCreator
    ? 'Enter your name for this board. You will be the board owner.'
    : 'Enter your name for this board so teammates can see who is online.';
  nameModalInput.value = '';
  if (!nameModal.open) {
    nameModal.showModal();
  }
  requestAnimationFrame(() => nameModalInput.focus());
}

function closeNameModal() {
  if (nameModal.open) {
    nameModal.close();
  }
}

function openClearModal() {
  if (!state || !isOwner(state, clientId)) return;
  const activeCount = Object.values(state.cards).filter((c) => !c.deleted).length;
  if (activeCount === 0) return;
  clearModalDesc.textContent = `This will permanently remove all ${activeCount} ${activeCount === 1 ? 'card' : 'cards'} from the board for everyone. This cannot be undone.`;
  clearModal.returnValue = '';
  if (!clearModal.open) {
    clearModal.showModal();
  }
}

function closeClearModal() {
  if (clearModal.open) {
    clearModal.close();
  }
}

function clearBoard() {
  if (!state || !isOwner(state, clientId)) return;
  const now = Date.now();
  editingCardId = null;
  openPickerCardId = null;
  closeClearModal();

  commitLocalChange((s) => {
    s.clearedAt = { value: now, updatedAt: now, by: clientId };
    for (const card of Object.values(s.cards)) {
      if (!card.deleted) {
        card.deleted = true;
        card.groupId = null;
        card.updatedAt = now;
      }
    }
  });
  showToast('Board cleared');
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
  knownPeers.clear();
  presenceNoticesEl.replaceChildren();
  isReady = false;
  wasEveryoneReady = false;
  timerPopoverOpen = false;
  transferPopoverOpen = false;
  ownerCheckReady = false;
  clearTimeout(ownerCheckTimerId);
  closeMobileMenu();
  lastTimerUpdatedAt = 0;
  stopAudioPlayback();
  openPickerCardId = null;
  editingCardId = null;
  closeNameModal();
  closeClearModal();

  boardView.classList.add('hidden');
  presenceWrap.classList.add('hidden');
  btnClaimOwner.classList.add('hidden');
  mmClaimOwner.classList.add('hidden');
  transferWrap.classList.add('hidden');
  transferPopover.classList.add('hidden');
  btnTransferOwner.classList.remove('active');
  musicWrap.classList.add('hidden');
  landingScreen.classList.remove('hidden');
  document.title = 'SatisRetro — Ephemeral P2P Team Retro';

  landingUserNameInput.value = '';
  createBoardTitleInput.value = '';
  joinBoardCodeInput.value = '';
  requestAnimationFrame(() => landingUserNameInput.focus());
}

function transferOwnership(targetClientId, targetName) {
  if (!state || !isOwner(state, clientId)) return;
  if (!targetClientId || targetClientId === clientId) return;

  const now = Date.now();
  const nextGen = (state.owner?.generation || 1) + 1;
  transferPopoverOpen = false;

  commitLocalChange((s) => {
    s.owner = {
      id: targetClientId,
      createdAt: s.owner?.createdAt || now,
      generation: nextGen,
      updatedAt: now,
      transferredBy: clientId,
    };
  });
  updatePresenceUI();
  showToast(`Ownership transferred to ${targetName || 'teammate'}`);
}

function renderTransferMenu() {
  const userIsOwner = Boolean(state && isOwner(state, clientId));
  if (!userIsOwner) {
    transferPopoverOpen = false;
  }

  transferWrap.classList.toggle('hidden', !state || !userIsOwner);
  btnTransferOwner.classList.toggle('active', transferPopoverOpen);
  transferPopover.classList.toggle('hidden', !transferPopoverOpen || !userIsOwner);

  if (!transferPopoverOpen || !userIsOwner) return;

  transferListEl.replaceChildren();
  const candidates = remotePeers.filter((p) => p.clientId && p.clientId !== clientId);

  if (candidates.length === 0) {
    const li = document.createElement('li');
    li.className = 'presence-empty';
    li.textContent = 'No other teammates online yet';
    transferListEl.appendChild(li);
    return;
  }

  for (const peer of candidates) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'presence-transfer-btn';

    const dot = document.createElement('span');
    dot.className = 'presence-item-dot';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'presence-item-name';
    nameSpan.textContent = peer.name || 'Joining...';

    const actionSpan = document.createElement('span');
    actionSpan.className = 'presence-transfer-action';
    actionSpan.textContent = 'Make owner';

    btn.append(dot, nameSpan, actionSpan);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      transferOwnership(peer.clientId, peer.name || 'teammate');
    });

    li.appendChild(btn);
    transferListEl.appendChild(li);
  }
}

function renderPresenceList() {
  const ownerId = state?.owner?.id || null;
  const selfName = getCurrentUserName() || 'Setting name...';

  renderTransferMenu();

  const users = [
    {
      name: selfName,
      isSelf: true,
      isOwner: Boolean(ownerId && ownerId === clientId),
      ready: isReady,
    },
    ...remotePeers.map((p) => ({
      name: p.name || 'Joining...',
      isSelf: false,
      isOwner: Boolean(ownerId && p.clientId && p.clientId === ownerId),
      ready: Boolean(p.ready),
    })),
  ];

  presenceListEl.replaceChildren();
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
  } else {
    presenceText.textContent = `${totalOnline} online`;
  }
  renderPresenceList();
  updateReadyUI();
  updateClaimOwnerUI();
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
  const hadOwnerBefore = Boolean(state?.owner?.id);
  const prevOwnerId = state?.owner?.id || null;
  const prevTimerUpdated = state?.timer?.updatedAt || 0;
  const prevTimerEndAt = state?.timer?.endAt ?? null;
  const prevBlur = Boolean(state?.blurMode?.value);
  const prevHideNames = Boolean(state?.hideNames?.value);
  const prevStationId = state?.music?.stationId || null;
  const prevClearedAt = state?.clearedAt?.value || 0;

  const before = JSON.stringify(state);
  const merged = mergeBoardState(state, remoteState);
  const after = JSON.stringify(merged);
  if (before !== after) {
    state = merged;
    saveBoardState(roomId, state);

    const nextOwnerId = state.owner?.id || null;
    const nextBlur = Boolean(state.blurMode?.value);
    const nextHideNames = Boolean(state.hideNames?.value);
    const nextStationId = state.music?.stationId || null;
    const nextClearedAt = state.clearedAt?.value || 0;
    const nextTimerUpdated = state.timer?.updatedAt || 0;
    const nextTimerEndAt = state.timer?.endAt ?? null;

    if (nextTimerUpdated !== prevTimerUpdated && nextTimerUpdated !== lastTimerUpdatedAt) {
      lastTimerUpdatedAt = nextTimerUpdated;
      const wasRunning = Boolean(prevTimerEndAt && prevTimerEndAt > Date.now());
      const isRunningNow = Boolean(nextTimerEndAt && nextTimerEndAt > Date.now());
      const isExtended = wasRunning && isRunningNow && nextTimerEndAt > prevTimerEndAt;
      const isNewTimerStart = !wasRunning && isRunningNow;

      // Only reset local ready state when a brand-new timer starts
      if (isNewTimerStart) {
        if (isReady) {
          setLocalReady(false);
        }
        wasEveryoneReady = false;
      }
      if (nextTimerEndAt === 0 && !wasEveryoneReady) {
        showToast("Time's up!");
      } else if (hadOwnerBefore && isExtended) {
        showToast('+1m added to timer');
      } else if (hadOwnerBefore && isNewTimerStart) {
        const mins = Math.max(1, Math.round((state.timer.durationSec || 300) / 60));
        showToast(`Timer started (${mins}m)`);
      } else if (hadOwnerBefore && nextTimerEndAt === null && wasRunning) {
        showToast('Timer ended');
      }
    }

    if (hadOwnerBefore) {
      if (nextOwnerId && nextOwnerId !== prevOwnerId) {
        if (nextOwnerId === clientId) {
          showToast('You are now the board owner');
        } else {
          const newOwnerPeer = remotePeers.find((p) => p.clientId === nextOwnerId);
          showToast(`${newOwnerPeer?.name || 'Someone'} is now the board owner`);
        }
      }
      const timerJustEnded = nextTimerUpdated !== prevTimerUpdated && nextTimerEndAt === 0;
      const revealedByReady = wasEveryoneReady && prevBlur && !nextBlur;
      if (nextBlur !== prevBlur && !timerJustEnded && !revealedByReady) {
        showToast(nextBlur ? 'Cards are now hidden' : 'All cards revealed');
      }
      if (nextHideNames !== prevHideNames) {
        showToast(nextHideNames ? 'Author names hidden' : 'Author names shown');
      }
      if (nextStationId !== prevStationId) {
        const station = getStationById(nextStationId);
        showToast(station ? `Music: ${station.name}` : 'Music turned off');
      }
      if (nextClearedAt > prevClearedAt) {
        showToast('Board cleared by owner');
      }
    }

    render();
    renderPresenceList();
    updateTimerUI();
    updateReadyUI();
    syncAudioPlayback();
    updateMusicUI();
  }
}

async function joinBoard(nextRoomId, { isCreator = false, initialTitle = 'Team Retro' } = {}) {
  if (roomSync) {
    await roomSync.destroy();
    roomSync = null;
  }

  landingScreen.classList.add('hidden');
  boardView.classList.remove('hidden');
  presenceWrap.classList.remove('hidden');

  roomId = nextRoomId;
  editingCardId = null;
  openPickerCardId = null;
  timerPopoverOpen = false;
  transferPopoverOpen = false;
  ownerCheckReady = false;
  clearTimeout(ownerCheckTimerId);
  closeMobileMenu();
  closeClearModal();
  isReady = false;
  wasEveryoneReady = false;
  localMuted = true;
  stopAudioPlayback({ immediate: true });
  remotePeers = [];
  knownPeers.clear();
  presenceNoticesEl.replaceChildren();
  connectionStatus = 'connecting';
  state = loadBoardState(roomId, isCreator ? clientId : null, initialTitle);
  lastTimerUpdatedAt = state.timer?.updatedAt || 0;
  saveBoardState(roomId, state);

  // Per-board name: never carries over from another board
  const boardName = getSavedBoardName(roomId);
  authorNameEl.textContent = boardName || '—';

  render();
  updatePresenceUI();
  updateTimerUI();
  updateReadyUI();
  syncAudioPlayback();
  updateMusicUI();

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
      diffAndNotifyPeers(peersList);
      updatePresenceUI();
      checkAllReady();
    },
    onStatusChange: (status) => {
      connectionStatus = status;
      if (status === 'ready' || status === 'offline') {
        scheduleOwnerCheckReady(2000);
      }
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
  const card = state.cards[cardId];
  if (!card || card.deleted || card.authorId !== clientId) return;
  const trimmed = nextText.trim();
  if (!trimmed) {
    deleteCard(cardId);
    return;
  }
  commitLocalChange((s) => {
    const c = s.cards[cardId];
    if (!c || c.deleted || c.authorId !== clientId) return;
    c.text = trimmed;
    c.updatedAt = Date.now();
  });
}

function deleteCard(cardId) {
  const existing = state.cards[cardId];
  if (!existing || existing.deleted || existing.authorId !== clientId) return;
  const now = Date.now();
  commitLocalChange((s) => {
    const card = s.cards[cardId];
    if (!card || card.deleted || card.authorId !== clientId) return;
    const oldGroup = card.groupId || null;
    card.deleted = true;
    card.groupId = null;
    card.updatedAt = now;
    cleanupSingletonGroup(s, oldGroup, now);
  });
}

function cleanupSingletonGroup(s, groupId, now) {
  if (!groupId) return;
  const members = Object.values(s.cards).filter((c) => !c.deleted && c.groupId === groupId);
  if (members.length === 1) {
    members[0].groupId = null;
    members[0].updatedAt = now;
  }
}

function moveCard(cardId, targetColumn) {
  const card = state.cards[cardId];
  if (!card || card.deleted) return;
  const wasGrouped = Boolean(card.groupId);
  if (card.column === targetColumn && !wasGrouped) return;
  const now = Date.now();
  commitLocalChange((s) => {
    const oldGroup = s.cards[cardId].groupId || null;
    s.cards[cardId].column = targetColumn;
    s.cards[cardId].groupId = null;
    s.cards[cardId].updatedAt = now;
    cleanupSingletonGroup(s, oldGroup, now);
  });
}

function mergeCards(sourceCardId, targetCardId) {
  if (!sourceCardId || !targetCardId || sourceCardId === targetCardId) return;
  const source = state.cards[sourceCardId];
  const target = state.cards[targetCardId];
  if (!source || !target || source.deleted || target.deleted) return;

  const now = Date.now();
  commitLocalChange((s) => {
    const src = s.cards[sourceCardId];
    const tgt = s.cards[targetCardId];
    const oldGroup = src.groupId || null;
    const nextGroup =
      tgt.groupId ||
      (crypto.randomUUID ? crypto.randomUUID() : `grp-${now}-${Math.random().toString(36).slice(2, 6)}`);

    tgt.groupId = nextGroup;
    tgt.updatedAt = now;
    src.column = tgt.column;
    src.groupId = nextGroup;
    src.updatedAt = now;

    if (oldGroup && oldGroup !== nextGroup) {
      cleanupSingletonGroup(s, oldGroup, now);
    }
  });
}

function unlinkCard(cardId) {
  const card = state.cards[cardId];
  if (!card || card.deleted || !card.groupId) return;
  const now = Date.now();
  commitLocalChange((s) => {
    const oldGroup = s.cards[cardId].groupId;
    s.cards[cardId].groupId = null;
    s.cards[cardId].updatedAt = now;
    cleanupSingletonGroup(s, oldGroup, now);
  });
}

function toggleReaction(cardId, reactionKey) {
  const existing = state.cards[cardId];
  if (!existing || existing.deleted) return;
  // Cannot react to own cards or hidden cards
  if (existing.authorId === clientId) return;
  if (state.blurMode?.value) return;

  commitLocalChange((s) => {
    const card = s.cards[cardId];
    if (!card || card.deleted || card.authorId === clientId) return;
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
  boardEl.replaceChildren();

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
          <button class="btn btn-tonal btn-add" type="submit">Add card</button>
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
        if (e.isComposing || e.keyCode === 229) return;
        addCard(col.id, textarea.value);
        textarea.value = '';
      }
    });

    section.addEventListener('dragover', (e) => {
      if (!draggedCardId || state?.blurMode?.value) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      section.classList.add('drag-over');
    });

    section.addEventListener('dragleave', (e) => {
      if (!section.contains(e.relatedTarget)) {
        section.classList.remove('drag-over');
      }
    });

    section.addEventListener('drop', (e) => {
      if (!draggedCardId || state?.blurMode?.value) return;
      e.preventDefault();
      section.classList.remove('drag-over');
      const sourceId = draggedCardId;
      draggedCardId = null;
      moveCard(sourceId, col.id);
    });

    boardEl.appendChild(section);
  }
}

function createCardElement(card, { isGrouped = false } = {}) {
  const el = document.createElement('article');
  const isOwn = card.authorId === clientId;
  const cardsHidden = Boolean(state.blurMode?.value);
  // Even the owner cannot see other people's cards (text or name) while blurMode is enabled
  const isBlurred = cardsHidden && !isOwn;
  const hideNames = Boolean(state.hideNames?.value);

  el.className = `card${isBlurred ? ' blurred' : ''}${cardsHidden ? ' drag-disabled' : ''}`;
  el.draggable = !cardsHidden && editingCardId !== card.id;
  el.dataset.cardId = card.id;

  el.addEventListener('dragstart', (e) => {
    if (cardsHidden || editingCardId === card.id) {
      e.preventDefault();
      return;
    }
    draggedCardId = card.id;
    openPickerCardId = null;
    el.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', card.id);
  });

  el.addEventListener('dragover', (e) => {
    if (!draggedCardId || draggedCardId === card.id || cardsHidden) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    el.classList.add('merge-target');
    document.querySelectorAll('.column.drag-over').forEach((c) => c.classList.remove('drag-over'));
  });

  el.addEventListener('dragleave', (e) => {
    if (!el.contains(e.relatedTarget)) {
      el.classList.remove('merge-target');
    }
  });

  el.addEventListener('drop', (e) => {
    if (!draggedCardId || draggedCardId === card.id || cardsHidden) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('merge-target');
    const sourceId = draggedCardId;
    draggedCardId = null;
    mergeCards(sourceId, card.id);
  });

  el.addEventListener('dragend', () => {
    draggedCardId = null;
    el.classList.remove('dragging');
    document.querySelectorAll('.column.drag-over').forEach((c) => c.classList.remove('drag-over'));
    document.querySelectorAll('.card.merge-target').forEach((c) => c.classList.remove('merge-target'));
  });

  if (editingCardId === card.id && isOwn && !isBlurred) {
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
        if (e.isComposing || e.keyCode === 229) return;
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

  // Keep controls layout identical when blurred (hidden via CSS) so card size never shifts
  const controls = document.createElement('div');
  controls.className = 'card-controls';

  if (isGrouped) {
    const unlinkBtn = document.createElement('button');
    unlinkBtn.type = 'button';
    unlinkBtn.className = 'card-btn';
    unlinkBtn.title = 'Unlink from group';
    unlinkBtn.disabled = isBlurred;
    unlinkBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M18.84 12.25l1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
        <path d="M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
        <line x1="2" y1="2" x2="22" y2="22"></line>
      </svg>
    `;
    unlinkBtn.addEventListener('click', () => {
      if (!isBlurred) unlinkCard(card.id);
    });
    controls.appendChild(unlinkBtn);
  }

  if (isOwn && !isBlurred) {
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
  }

  if (controls.childElementCount > 0) {
    topRow.appendChild(controls);
  }

  // Reactions + optional author on a single compact bottom row
  // Hidden cards show no reactions and cannot be reacted to; own cards show others' reactions read-only
  const reactionsBar = document.createElement('div');
  reactionsBar.className = 'card-reactions-bar';

  if (!isBlurred) {
    for (const r of REACTIONS) {
      const count = countReaction(card, r.key);
      if (count === 0) continue;
      const reacted = hasReacted(card, r.key, clientId);
      const users = getReactionUsers(card, r.key);

      const pillWrap = document.createElement('div');
      pillWrap.className = 'reaction-pill-wrap';

      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `reaction-pill${reacted ? ' reacted' : ''}${isOwn ? ' readonly' : ''}`;
      pill.textContent = `${r.emoji} ${count}`;
      if (!isOwn) {
        pill.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleReaction(card.id, r.key);
        });
      }

      const tooltip = document.createElement('div');
      tooltip.className = 'reaction-tooltip';
      tooltip.setAttribute('role', 'tooltip');
      tooltip.textContent = users.join(', ');

      pillWrap.append(pill, tooltip);
      reactionsBar.appendChild(pillWrap);
    }

    if (!isOwn) {
      const addWrap = document.createElement('div');
      addWrap.className = `reaction-add-wrap${openPickerCardId === card.id ? ' mobile-open' : ''}`;

      const thumbedUp = hasReacted(card, 'up', clientId);
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = `reaction-add-btn${thumbedUp ? ' reacted' : ''}`;
      addBtn.title = thumbedUp ? 'Remove thumbs up (hover for more)' : 'Thumbs up (hover for more reactions)';
      addBtn.setAttribute('aria-label', 'Thumbs up or choose reaction');
      addBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"></path>
        </svg>
      `;
      addBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isTouchDevice()) {
          closeMobilePopovers();
          openPickerCardId = openPickerCardId === card.id ? null : card.id;
          render();
        } else {
          toggleReaction(card.id, 'up');
        }
      });
      addWrap.appendChild(addBtn);

      const picker = document.createElement('div');
      picker.className = 'reaction-picker';
      picker.addEventListener('click', (e) => e.stopPropagation());

      for (const r of REACTIONS) {
        const opt = document.createElement('button');
        opt.type = 'button';
        opt.className = `reaction-option${hasReacted(card, r.key, clientId) ? ' reacted' : ''}`;
        opt.title = r.label;
        opt.textContent = r.emoji;
        opt.addEventListener('click', (e) => {
          e.stopPropagation();
          openPickerCardId = null;
          toggleReaction(card.id, r.key);
        });
        picker.appendChild(opt);
      }
      addWrap.appendChild(picker);

      reactionsBar.appendChild(addWrap);
    }
  }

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

const BLUR_ICONS = {
  hidden:
    '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" /><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" /><line x1="1" y1="1" x2="23" y2="23" />',
  visible:
    '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />',
};

const NAMES_ICONS = {
  hidden:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><line x1="18" y1="8" x2="23" y2="13" /><line x1="23" y1="8" x2="18" y2="13" />',
  visible:
    '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />',
};

function render() {
  if (!state) return;

  const userIsOwner = isOwner(state, clientId);
  const boardTitle = state.title?.value || 'Team Retro';
  titleInput.readOnly = !userIsOwner;
  titleInput.tabIndex = userIsOwner ? 0 : -1;
  titleInput.classList.toggle('readonly', !userIsOwner);
  if (document.activeElement !== titleInput) {
    titleInput.value = boardTitle;
  }
  document.title = `${boardTitle} — SatisRetro`;

  const blurActive = Boolean(state.blurMode?.value);
  const hideNamesActive = Boolean(state.hideNames?.value);

  // Always visible to everyone; only the board owner can toggle
  btnBlur.disabled = !userIsOwner;
  btnBlur.classList.toggle('active', blurActive);
  btnBlur.querySelector('svg').innerHTML = blurActive ? BLUR_ICONS.hidden : BLUR_ICONS.visible;
  btnBlur.querySelector('.btn-label').textContent = userIsOwner
    ? blurActive
      ? 'Show cards'
      : 'Hide cards'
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
  btnHideNames.querySelector('svg').innerHTML = hideNamesActive ? NAMES_ICONS.hidden : NAMES_ICONS.visible;
  btnHideNames.querySelector('.btn-label').textContent = userIsOwner
    ? hideNamesActive
      ? 'Show names'
      : 'Hide names'
    : hideNamesActive
      ? 'Names hidden'
      : 'Names shown';
  btnHideNames.title = userIsOwner
    ? hideNamesActive
      ? 'Click to show author names on cards'
      : 'Hide author names on cards'
    : hideNamesActive
      ? 'Author names on cards are hidden by the board owner'
      : 'Author names are shown on cards (only the board owner can change this)';

  updateTimerUI();
  updateReadyUI();
  updateMusicUI();
  renderTransferMenu();
  updateMobileMenuUI();

  const allCards = Object.values(state.cards).filter((c) => !c.deleted);

  btnClearBoard.classList.toggle('hidden', !userIsOwner);
  btnClearBoard.disabled = !userIsOwner || allCards.length === 0;
  btnClearBoard.title =
    allCards.length === 0 ? 'No cards to clear' : 'Remove all cards from the board';
  if (!userIsOwner) {
    closeClearModal();
  }

  for (const col of COLUMNS) {
    const colCards = allCards
      .filter((c) => c.column === col.id)
      .sort((a, b) => b.createdAt - a.createdAt);

    const countEl = boardEl.querySelector(`[data-count-for="${col.id}"]`);
    const listEl = boardEl.querySelector(`[data-list-for="${col.id}"]`);
    if (countEl) countEl.textContent = String(colCards.length);
    if (!listEl) continue;

    listEl.replaceChildren();
    if (colCards.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No cards yet';
      listEl.appendChild(empty);
    } else {
      const rendered = new Set();
      for (const card of colCards) {
        if (rendered.has(card.id)) continue;
        const groupPeers = card.groupId
          ? colCards.filter((c) => c.groupId === card.groupId)
          : [card];

        if (groupPeers.length > 1) {
          const groupEl = document.createElement('div');
          groupEl.className = 'card-group';
          for (const member of groupPeers) {
            rendered.add(member.id);
            groupEl.appendChild(createCardElement(member, { isGrouped: true }));
          }
          listEl.appendChild(groupEl);
        } else {
          rendered.add(card.id);
          listEl.appendChild(createCardElement(card, { isGrouped: false }));
        }
      }
    }
  }
}

// Theme handling (auto by default, with light & dark overrides)
const THEME_ICONS = {
  auto: '<circle cx="12" cy="12" r="5"></circle><path d="M12 7a5 5 0 0 1 0 10z" fill="currentColor" stroke="none"></path><line x1="12" y1="1.5" x2="12" y2="3.5"></line><line x1="12" y1="20.5" x2="12" y2="22.5"></line><line x1="4.5" y1="4.5" x2="6" y2="6"></line><line x1="1.5" y1="12" x2="3.5" y2="12"></line><line x1="4.5" y1="19.5" x2="6" y2="18"></line>',
  light: '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>',
  dark: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>',
};

let themePreference = 'auto';
const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
const colorSchemeMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function resolveTheme(pref) {
  if (pref === 'light' || pref === 'dark') return pref;
  return colorSchemeMedia?.matches ? 'dark' : 'light';
}

function applyTheme(pref, { persist = true } = {}) {
  themePreference = pref === 'light' || pref === 'dark' ? pref : 'auto';
  const metaValue = themePreference === 'auto' ? 'light dark' : themePreference;
  if (colorSchemeMeta) {
    colorSchemeMeta.content = metaValue;
  }
  document.documentElement.dataset.theme = resolveTheme(themePreference);
  if (persist) {
    try {
      if (themePreference === 'auto') {
        localStorage.removeItem('satisretro:theme');
      } else {
        localStorage.setItem('satisretro:theme', themePreference);
      }
    } catch {
      // ignore storage errors
    }
  }

  const label = themePreference === 'auto' ? 'Auto' : themePreference === 'dark' ? 'Dark' : 'Light';
  themeCurrentIcon.innerHTML = THEME_ICONS[themePreference];
  btnThemeCurrent.title = `Theme: ${label}`;
  btnThemeCurrent.setAttribute('aria-label', `Theme: ${label}`);

  themeOptButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themeChoice === themePreference);
  });
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem('satisretro:theme');
  } catch {
    // ignore
  }
  applyTheme(saved === 'light' || saved === 'dark' ? saved : 'auto', { persist: false });

  if (colorSchemeMedia?.addEventListener) {
    colorSchemeMedia.addEventListener('change', () => {
      if (themePreference === 'auto') {
        document.documentElement.dataset.theme = resolveTheme('auto');
      }
    });
  }

  window.addEventListener('storage', (e) => {
    if (e.key === 'satisretro:theme') {
      applyTheme(e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'auto', { persist: false });
    }
  });
}

// Close reaction picker, timer popover, transfer popover & mobile popovers on outside click / Escape
document.addEventListener('click', () => {
  closeMobilePopovers();
  closeMobileMenu();
  if (openPickerCardId !== null) {
    openPickerCardId = null;
    render();
  }
  if (timerPopoverOpen) {
    timerPopoverOpen = false;
    updateTimerUI();
  }
  if (transferPopoverOpen) {
    transferPopoverOpen = false;
    renderPresenceList();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeMobilePopovers();
    closeMobileMenu();
    if (transferPopoverOpen) {
      transferPopoverOpen = false;
      renderPresenceList();
    }
    if (timerPopoverOpen) {
      timerPopoverOpen = false;
      updateTimerUI();
    }
  }
});

// Mobile overflow menu controls
btnMobileMenu.addEventListener('click', (e) => {
  e.stopPropagation();
  closeMobilePopovers();
  if (timerPopoverOpen) {
    timerPopoverOpen = false;
    updateTimerUI();
  }
  if (transferPopoverOpen) {
    transferPopoverOpen = false;
    renderTransferMenu();
  }
  mobileMenuOpen = !mobileMenuOpen;
  updateMobileMenuUI();
});

mobileMenuPopover.addEventListener('click', (e) => e.stopPropagation());

mmClaimOwner.addEventListener('click', (e) => {
  e.stopPropagation();
  closeMobileMenu();
  claimOwnership();
});

btnClaimOwner.addEventListener('click', () => {
  claimOwnership();
});

mmTimer.addEventListener('click', (e) => {
  e.stopPropagation();
  closeMobileMenu();
  btnTimer.click();
});

mmBlur.addEventListener('click', (e) => {
  e.stopPropagation();
  btnBlur.click();
  updateMobileMenuUI();
});

mmHideNames.addEventListener('click', (e) => {
  e.stopPropagation();
  btnHideNames.click();
  updateMobileMenuUI();
});

mmTransfer.addEventListener('click', (e) => {
  e.stopPropagation();
  closeMobileMenu();
  btnTransferOwner.click();
});

mmClear.addEventListener('click', (e) => {
  e.stopPropagation();
  closeMobileMenu();
  btnClearBoard.click();
});

mmExport.addEventListener('click', (e) => {
  e.stopPropagation();
  closeMobileMenu();
  btnExport.click();
});

mmNew.addEventListener('click', (e) => {
  e.stopPropagation();
  closeMobileMenu();
  btnNew.click();
});

// Touch-friendly tap toggles for footer hover popovers (desktop keeps pure hover)
presencePill.addEventListener('click', (e) => {
  if (!isTouchDevice()) return;
  e.stopPropagation();
  const next = !presenceWrap.classList.contains('mobile-open');
  closeMobilePopovers(presenceWrap);
  presenceWrap.classList.toggle('mobile-open', next);
});
presencePopover.addEventListener('click', (e) => e.stopPropagation());

btnHelp.addEventListener('click', (e) => {
  if (!isTouchDevice()) return;
  e.stopPropagation();
  const next = !helpSwitcher.classList.contains('mobile-open');
  closeMobilePopovers(helpSwitcher);
  helpSwitcher.classList.toggle('mobile-open', next);
});
helpPopover.addEventListener('click', (e) => e.stopPropagation());
themePopover.addEventListener('click', (e) => e.stopPropagation());

btnTransferOwner.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!isOwner(state, clientId)) return;
  transferPopoverOpen = !transferPopoverOpen;
  if (transferPopoverOpen && timerPopoverOpen) {
    timerPopoverOpen = false;
    updateTimerUI();
  }
  renderTransferMenu();
});

transferPopover.addEventListener('click', (e) => e.stopPropagation());

function toggleMusicMute() {
  if (!state?.music?.stationId) return;
  if (autoplayBlocked) {
    autoplayBlocked = false;
    localMuted = false;
    playWithFadeIn().catch(() => {
      autoplayBlocked = true;
      updateMusicUI();
    });
  } else {
    localMuted = !localMuted;
    if (localMuted) {
      fadeAudioTo(0, FADE_DURATION_MS, () => {
        if (localMuted) radioAudio.pause();
      });
    } else {
      playWithFadeIn().catch(() => {
        autoplayBlocked = true;
        updateMusicUI();
      });
    }
  }
  updateMusicUI();
}

// Music controls: desktop click toggles mute/unmute & hover opens popover; touch tap opens popover
btnMusic.addEventListener('click', (e) => {
  e.stopPropagation();
  if (isTouchDevice()) {
    const next = !musicWrap.classList.contains('mobile-open');
    closeMobilePopovers(musicWrap);
    musicWrap.classList.toggle('mobile-open', next);
    return;
  }
  toggleMusicMute();
});

btnMusicMobileMute.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleMusicMute();
});

musicPopover.addEventListener('click', (e) => e.stopPropagation());

musicVolumeInput.addEventListener('input', () => {
  cancelAudioFade();
  localVolume = Number(musicVolumeInput.value) / 100;
  musicVolumePct.textContent = `${Math.round(localVolume * 100)}%`;
  if (localVolume > 0 && localMuted) {
    localMuted = false;
    if (state?.music?.stationId) {
      radioAudio.volume = localVolume;
      radioAudio.play().catch(() => {});
    }
  } else if (localVolume === 0) {
    localMuted = true;
    radioAudio.pause();
  }
  radioAudio.volume = localMuted ? 0 : localVolume;
  updateMusicUI();
});

// Timer popover & controls
btnTimer.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!isOwner(state, clientId)) return;
  timerPopoverOpen = !timerPopoverOpen;
  if (timerPopoverOpen && transferPopoverOpen) {
    transferPopoverOpen = false;
    renderTransferMenu();
  }
  if (timerPopoverOpen && state?.timer) {
    timerMinutesInput.value = String(Math.max(1, Math.round((state.timer.durationSec || 300) / 60)));
  }
  updateTimerUI();
});

timerPopover.addEventListener('click', (e) => e.stopPropagation());

timerPopover.querySelectorAll('.timer-preset').forEach((btn) => {
  btn.addEventListener('click', () => {
    timerMinutesInput.value = btn.dataset.minutes;
  });
});

btnTimerStart.addEventListener('click', () => {
  if (!isOwner(state, clientId)) return;
  clearTimeout(timerClearTimeoutId);
  const mins = Math.min(60, Math.max(1, parseInt(timerMinutesInput.value, 10) || 5));
  const durationSec = mins * 60;
  const now = Date.now();

  timerPopoverOpen = false;
  lastTimerUpdatedAt = now;
  setLocalReady(false);

  commitLocalChange((s) => {
    s.timer = {
      endAt: now + durationSec * 1000,
      durationSec,
      autoReveal: false,
      updatedAt: now,
      by: clientId,
    };
  });
  updateTimerUI();
  showToast(`Timer started for ${mins}m`);
});

btnTimerAdd1m.addEventListener('click', () => {
  if (!isOwner(state, clientId) || !isTimerRunning()) return;
  const now = Date.now();
  lastTimerUpdatedAt = now;

  commitLocalChange((s) => {
    s.timer = {
      ...(s.timer || { durationSec: 300, autoReveal: false }),
      endAt: s.timer.endAt + 60 * 1000,
      durationSec: (s.timer.durationSec || 300) + 60,
      updatedAt: now,
      by: clientId,
    };
  });
  updateTimerUI();
  showToast('+1m added to timer');
});

btnTimerStop.addEventListener('click', () => {
  if (!isOwner(state, clientId)) return;
  clearTimeout(timerClearTimeoutId);
  const now = Date.now();
  timerPopoverOpen = false;
  lastTimerUpdatedAt = now;

  commitLocalChange((s) => {
    s.timer = {
      ...(s.timer || { durationSec: 300, autoReveal: false }),
      endAt: null,
      updatedAt: now,
      by: clientId,
    };
  });
  updateTimerUI();
  showToast('Timer ended');
});

// Ready button
btnReady.addEventListener('click', () => {
  setLocalReady(!isReady);
  checkAllReady();
});

// Landing forms
createBoardForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const boardTitle = createBoardTitleInput.value.trim() || 'Team Retro';
  const userName = landingUserNameInput.value.trim();
  if (!userName) {
    showToast('Please enter your name');
    landingUserNameInput.focus();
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
  const userName = landingUserNameInput.value.trim();
  if (!code) {
    showToast('Please enter a valid board code (at least 4 characters)');
    joinBoardCodeInput.focus();
    return;
  }

  // If the user already has a cached name for this board, keep their original name
  const existingName = getSavedBoardName(code);
  if (!existingName) {
    if (!userName) {
      showToast('Please enter your name');
      landingUserNameInput.focus();
      return;
    }
    saveBoardName(code, userName);
  }

  setRoomHash(code, true);
  joinBoard(code, { isCreator: false });
});

// Name modal submission (when joining via direct share link)
nameModalForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = nameModalInput.value.trim();
  if (!name) {
    nameModalInput.focus();
    return;
  }
  const existingName = getSavedBoardName(roomId);
  const finalName = existingName || name;
  if (!existingName) {
    saveBoardName(roomId, finalName);
  }
  authorNameEl.textContent = finalName;
  closeNameModal();
  renderPresenceList();
  if (roomSync) {
    roomSync.broadcastProfile(getSelfProfile());
  }
});

// Wire topbar events
titleInput.addEventListener('input', () => {
  if (!isOwner(state, clientId)) return;
  const value = titleInput.value;
  commitLocalChange((s) => {
    s.title = { value, updatedAt: Date.now(), by: clientId };
  });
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
  showToast(state.hideNames.value ? 'Author names hidden on all cards' : 'Author names shown on cards');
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
              : { ...card, text: '[Hidden until revealed]', authorName: '', reactions: {} },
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

btnClearBoard.addEventListener('click', () => {
  openClearModal();
});

// Native <dialog> close handling for Clear board confirmation
clearModal.addEventListener('close', () => {
  const choice = clearModal.returnValue;
  clearModal.returnValue = '';
  if (choice === 'confirm') {
    clearBoard();
  }
});

// Require a name before dismissing #name-modal (even where closedby="none" is unsupported)
nameModal.addEventListener('cancel', (e) => {
  e.preventDefault();
});

// Light-dismiss fallback for browsers without native <dialog closedby="any"> (e.g. Safari)
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutsideDialog = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  clearModal.addEventListener('pointerdown', (e) => {
    pressedOutside = isOutsideDialog(e, clearModal);
  });
  clearModal.addEventListener('pointerup', (e) => {
    if (pressedOutside && isOutsideDialog(e, clearModal)) {
      clearModal.close();
    }
  });
}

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

themeOptButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    applyTheme(btn.dataset.themeChoice);
    themeSwitcher.classList.remove('mobile-open');
  });
});

btnThemeCurrent.addEventListener('click', (e) => {
  if (isTouchDevice()) {
    e.stopPropagation();
    const next = !themeSwitcher.classList.contains('mobile-open');
    closeMobilePopovers(themeSwitcher);
    themeSwitcher.classList.toggle('mobile-open', next);
    return;
  }
  const order = ['auto', 'light', 'dark'];
  const next = order[(order.indexOf(themePreference) + 1) % order.length];
  applyTheme(next);
});

window.addEventListener('hashchange', () => {
  const hashId = getRoomIdFromHash();
  if (!hashId) {
    showLandingScreen();
  } else if (hashId !== roomId) {
    joinBoard(hashId, { isCreator: false });
  }
});

// Ensure music is always muted if tab is closed/reopened or restored from bfcache
window.addEventListener('pagehide', () => {
  localMuted = true;
  radioAudio.muted = true;
  stopAudioPlayback({ immediate: true });
});

window.addEventListener('pageshow', (e) => {
  if (e.persisted) {
    localMuted = true;
    radioAudio.muted = true;
    stopAudioPlayback({ immediate: true });
    updateMusicUI();
  }
});

// Boot
initTheme();
buildColumnsSkeleton();
timerIntervalId = setInterval(handleTimerTick, 250);

const existingHash = getRoomIdFromHash();
if (existingHash) {
  joinBoard(existingHash, { isCreator: false });
} else {
  showLandingScreen();
}
