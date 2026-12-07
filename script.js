/**
 * Golden Valley Heights RWS — Complete Scalable Election Portal Logic
 * Features: Sheet1!K1 "Live" Switch, 12s Timeout Protection, Separated Online/Offline Voter Status, Tower/Wing Filters, Auto-Refresh
 * Paste your deployed Google Apps Script Web App URL (/exec) below.
 */
const API_URL = 'https://script.google.com/macros/s/AKfycbxvUSQZW9bGIvXoUCTXKB9JhwVmmCD6w2fiIDO87aaCKPBlkpQJDjNgo9gP0cdrMm3M/exec';

const DEFAULT_OFFLINE_MESSAGE = "NO ELECTIONS ARE CONDUCTED in the near future. That's why the site is not LIVE";

let appData = null;
let activeVoter = null;
let selections = {};
let latestVoterStatus = null;

let availableTowers = [];
let towerLabel = 'Tower / Wing';

let adminPasswordSession = '';
let pendingHeaderImage = '';
let currentVotingMode = 'online_offline';

// Auto-refresh interval in milliseconds (3000 = 3s; use 8000-15000 for 200+ concurrent viewers)
const AUTO_REFRESH_MS = 3000;
let resultsPollTimer = null;
let isRefreshingResults = false;
let lastResultsSignature = '';

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('tabVote').addEventListener('click', () => switchTab('vote'));
  document.getElementById('tabResults').addEventListener('click', () => switchTab('results'));
  document.getElementById('tabStatus').addEventListener('click', () => switchTab('status'));
  document.getElementById('tabAdmin').addEventListener('click', () => switchTab('admin'));

  document.getElementById('loginTowerSelect').addEventListener('change', handleLoginFlatFilters);
  document.getElementById('flatSearchInput').addEventListener('input', handleLoginFlatFilters);
  document.getElementById('loginForm').addEventListener('submit', handleLogin);
  document.getElementById('logoutBtn').addEventListener('click', logoutVoter);
  document.getElementById('reviewBtn').addEventListener('click', openReviewModal);
  document.getElementById('closeModalBtn').addEventListener('click', closeReviewModal);
  document.getElementById('confirmSubmitBtn').addEventListener('click', confirmSubmitVote);

  document.getElementById('refreshBtn').addEventListener('click', () => refreshResults(false));
  document.getElementById('statusRefreshBtn').addEventListener('click', () => refreshResults(false));
  document.getElementById('viewResultsAfterVoteBtn').addEventListener('click', () => switchTab('results'));
  document.getElementById('bannerToResultsBtn').addEventListener('click', () => switchTab('results'));

  document.getElementById('statusTowerFilter').addEventListener('change', () => {
    if (latestVoterStatus) renderVoterStatus(latestVoterStatus, currentVotingMode);
  });
  document.getElementById('statusSearchInput').addEventListener('input', () => {
    if (latestVoterStatus) renderVoterStatus(latestVoterStatus, currentVotingMode);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopResultsAutoRefresh();
    } else if (isLiveViewActive() && appData) {
      refreshResults(true);
    }
  });

  document.getElementById('adminLoginForm').addEventListener('submit', handleAdminLogin);
  document.getElementById('adminLogoutBtn').addEventListener('click', handleAdminLogout);
  document.getElementById('headerImageInput').addEventListener('change', handleImageSelect);
  document.getElementById('removeImageBtn').addEventListener('click', resetAdminImage);
  document.getElementById('clearScheduleBtn').addEventListener('click', () => {
    document.getElementById('pollStartInput').value = '';
    document.getElementById('pollEndInput').value = '';
  });

  document.getElementById('modeOnlineOnly').addEventListener('change', () => {
    toggleOfflineAdminSections('online');
    saveAdminSettings();
  });
  document.getElementById('modeOnlineOffline').addEventListener('change', () => {
    toggleOfflineAdminSections('online_offline');
    saveAdminSettings();
  });

  document.getElementById('editFooterTextColor').addEventListener('input', (e) => {
    document.getElementById('footerColorHex').textContent = e.target.value.toUpperCase();
  });

  document.getElementById('resetColorsBtn').addEventListener('click', () => {
    document.getElementById('editHeaderTitleColor').value = '#C25913';
    document.getElementById('editHeaderSubtitleColor').value = '#000000';
    document.getElementById('editFooterTextColor').value = '#000000';
    document.getElementById('footerColorHex').textContent = '#000000';
  });

  document.getElementById('offlineTowerFilter').addEventListener('change', handleOfflineFlatFilters);
  document.getElementById('offlineFlatSearchInput').addEventListener('input', handleOfflineFlatFilters);
  document.getElementById('saveAdminSettingsBtn').addEventListener('click', saveAdminSettings);
  document.getElementById('clearOfflineFlatsBtn').addEventListener('click', clearOfflineFlats);
  document.getElementById('clearOfflineCountsBtn').addEventListener('click', clearOfflineCounts);
  document.getElementById('saveOfflineBtn').addEventListener('click', () => saveOfflineControls());
  document.getElementById('exportExcelBtn').addEventListener('click', exportResultsToExcel);

  if (!API_URL || API_URL.includes('PASTE_YOUR_GOOGLE_APPS_SCRIPT')) {
    showPortalApp();
    showAlert('loginAlert', 'Setup required: Open script.js and paste your deployed Google Apps Script Web App URL into API_URL.', 'error');
    document.getElementById('headerTurnout').textContent = 'API URL not configured';
    document.getElementById('headerSchedule').textContent = 'Not connected';
    return;
  }

  loadInitialData();
});

/* ==================== MASTER K1 LIVE / OFFLINE GATE ==================== */

function showSiteOffline(message) {
  stopResultsAutoRefresh();
  document.getElementById('siteLoadingScreen').classList.add('hidden');
  document.getElementById('portalApp').classList.add('hidden');
  document.getElementById('siteOfflineMessage').textContent = message || DEFAULT_OFFLINE_MESSAGE;
  document.getElementById('siteOfflineScreen').classList.remove('hidden');
  document.title = 'Site Not Live';
}

function showPortalApp() {
  document.getElementById('siteLoadingScreen').classList.add('hidden');
  document.getElementById('siteOfflineScreen').classList.add('hidden');
  document.getElementById('portalApp').classList.remove('hidden');
}

async function apiGet(action) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${API_URL}?action=${encodeURIComponent(action)}&_t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'follow',
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function apiPost(payload) {
  const res = await fetch(API_URL, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function localInputToIso(localStr) {
  if (!localStr) return '';
  const d = new Date(localStr);
  return isNaN(d.getTime()) ? '' : d.toISOString();
}

function isoToLocalInput(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatFlatLabel(tower, flatNo) {
  return tower ? `${tower} · Flat ${flatNo}` : `Flat ${flatNo}`;
}

async function loadInitialData() {
  try {
    const data = await apiGet('init');
    if (data.siteLive === false) {
      showSiteOffline(data.offlineMessage || data.message);
      return;
    }

    showPortalApp();

    if (!data.ok) {
      showAlert('loginAlert', data.message || 'Failed to load election data.', 'error');
      return;
    }

    appData = data;
    currentVotingMode = data.votingMode || (data.settings && data.settings.votingMode) || 'online_offline';
    latestVoterStatus = data.voterStatus || null;

    applyTowerConfig(data.towers || [], data.towerLabel || 'Tower / Wing');
    populateFlatDropdown(data.flats, '', 'all');
    applyBranding(data.settings);
    applyPollStatus(data.pollStatus);
    renderResults(data.results, data.summary, currentVotingMode);
    if (latestVoterStatus) renderVoterStatus(latestVoterStatus, currentVotingMode);

    lastResultsSignature = JSON.stringify({
      results: data.results,
      summary: data.summary,
      voterStatus: data.voterStatus,
      towers: data.towers,
      towerLabel: data.towerLabel,
      votingMode: currentVotingMode,
      pollStatus: data.pollStatus,
      settings: data.settings
    });
    updateLiveSyncStatus('ok');
    if (isLiveViewActive()) startResultsAutoRefresh();
  } catch (err) {
    const msg = err.name === 'AbortError'
      ? 'Connection timed out. Check your Apps Script Web App URL (API_URL) and deployment access ("Anyone").'
      : 'Could not connect to Google Sheet API: ' + err.message;
    const loader = document.querySelector('#siteLoadingScreen .site-loading-text');
    if (loader) loader.textContent = msg;
    console.error('Portal init failed:', err);
  }
}

/* ==================== TOWER / WING CONFIGURATION ==================== */

function applyTowerConfig(towers, label) {
  availableTowers = Array.isArray(towers) ? towers : [];
  towerLabel = label || 'Tower / Wing';
  const hasTowers = availableTowers.length > 0;

  document.getElementById('loginTowerGroup').classList.toggle('hidden', !hasTowers);
  document.getElementById('loginTowerLabel').textContent = towerLabel;
  document.getElementById('statusTowerFilter').classList.toggle('hidden', !hasTowers);
  document.getElementById('offlineTowerFilter').classList.toggle('hidden', !hasTowers);

  document.querySelectorAll('[data-tower-head]').forEach((th) => {
    th.textContent = towerLabel;
    th.classList.toggle('hidden', !hasTowers);
  });

  ['loginTowerSelect', 'statusTowerFilter', 'offlineTowerFilter'].forEach((id) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prev = sel.value || 'all';
    sel.innerHTML = `<option value="all">All (${escapeHtml(towerLabel)})</option>`;
    availableTowers.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t;
      opt.textContent = t;
      sel.appendChild(opt);
    });
    sel.value = availableTowers.includes(prev) ? prev : 'all';
  });
}

/* ==================== BRANDING & APPEARANCE ==================== */

function applyBranding(settings) {
  if (!settings) return;
  applyHeaderImage(settings.headerImage);

  const titleEl = document.getElementById('headerTitleText');
  const subEl = document.getElementById('headerSubtitleText');
  const portalEl = document.getElementById('portalTitleText');

  if (settings.headerTitle !== undefined) {
    titleEl.textContent = settings.headerTitle || 'GOLDEN VALLEY HEIGHTS';
    document.title = `${titleEl.textContent} — Election Portal`;
  }
  if (settings.headerTitleColor) titleEl.style.color = settings.headerTitleColor;

  if (settings.headerSubtitle !== undefined) {
    subEl.textContent = settings.headerSubtitle;
    subEl.classList.toggle('hidden', !settings.headerSubtitle);
  }
  if (settings.headerSubtitleColor) subEl.style.color = settings.headerSubtitleColor;

  if (settings.portalTitle !== undefined) {
    portalEl.textContent = settings.portalTitle || 'Committee Election & Live Polling Portal';
  }

  const footerInner = document.getElementById('footerInner');
  const addrEl = document.getElementById('footerAddressText');
  const emailRow = document.getElementById('footerEmailRow');
  const emailLink = document.getElementById('footerEmailLink');
  const sanWrap = document.getElementById('footerSanWrap');
  const sanText = document.getElementById('footerSanText');
  const regWrap = document.getElementById('footerRegWrap');
  const regText = document.getElementById('footerRegText');

  if (settings.footerTextColor) {
    footerInner.style.color = settings.footerTextColor;
    footerInner.style.borderTopColor = settings.footerTextColor;
  }

  if (settings.footerAddress !== undefined) {
    addrEl.textContent = settings.footerAddress;
    addrEl.classList.toggle('hidden', !settings.footerAddress);
  }

  if (settings.footerEmail !== undefined) {
    emailLink.textContent = settings.footerEmail;
    emailLink.href = settings.footerEmail ? `mailto:${settings.footerEmail}` : '#';
    emailRow.classList.toggle('hidden', !settings.footerEmail);
  }

  if (settings.footerSan !== undefined) {
    sanText.textContent = settings.footerSan;
    sanWrap.classList.toggle('hidden', !settings.footerSan);
  }

  if (settings.footerReg !== undefined) {
    regText.textContent = settings.footerReg;
    regWrap.classList.toggle('hidden', !settings.footerReg);
  }
}

function applyHeaderImage(dataUrl) {
  const img = document.getElementById('headerBuildingImg');
  const fallback = document.getElementById('buildingFallback');

  if (dataUrl) {
    img.src = dataUrl;
    img.classList.remove('hidden');
    fallback.classList.add('hidden');
  } else {
    img.removeAttribute('src');
    img.classList.add('hidden');
    fallback.classList.remove('hidden');
  }
}

function applyPollStatus(pollStatus) {
  if (!pollStatus) return;
  const pill = document.getElementById('headerSchedule');
  pill.textContent = pollStatus.message;
  pill.className = `schedule-pill ${pollStatus.state || 'open'}`;

  const banner = document.getElementById('pollWindowBanner');
  const loginCard = document.getElementById('loginCard');

  if (!pollStatus.isOpen) {
    document.getElementById('pollWindowTitle').textContent =
      pollStatus.state === 'upcoming' ? 'Polling Has Not Started Yet' : 'Polling Is Closed';
    document.getElementById('pollWindowMsg').textContent = pollStatus.message;
    banner.classList.remove('hidden');
    loginCard.classList.add('hidden');
  } else {
    banner.classList.add('hidden');
    if (!activeVoter && document.getElementById('successCard').classList.contains('hidden')) {
      loginCard.classList.remove('hidden');
    }
  }
}

function populateFlatDropdown(flats, filterQuery = '', selectedTower = 'all') {
  const select = document.getElementById('flatSelect');
  const prevVal = select.value;
  const q = filterQuery.trim().toLowerCase();
  const hasTowerFilter = selectedTower && selectedTower !== 'all';

  const filtered = flats.filter((f) => {
    if (hasTowerFilter && String(f.tower || '') !== selectedTower) return false;
    if (!q) return true;
    return String(f.flatNo).toLowerCase().includes(q) ||
      String(f.memberName).toLowerCase().includes(q) ||
      String(f.tower || '').toLowerCase().includes(q);
  });

  select.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = filtered.length === 0
    ? 'No matching flats found'
    : `-- Select Your Flat (${filtered.length} ${(q || hasTowerFilter) ? 'matching' : 'total'}) --`;
  select.appendChild(placeholder);

  filtered.forEach((f) => {
    const opt = document.createElement('option');
    const val = f.flatId || f.flatNo;
    opt.value = val;
    opt.textContent = `${formatFlatLabel(f.tower, f.flatNo)} — ${f.memberName}`;
    select.appendChild(opt);
  });

  if ((q || hasTowerFilter) && filtered.length === 1) {
    select.value = filtered[0].flatId || filtered[0].flatNo;
  } else if (filtered.some((f) => String(f.flatId || f.flatNo) === String(prevVal))) {
    select.value = prevVal;
  }
}

function handleLoginFlatFilters() {
  if (!appData || !appData.flats) return;
  const q = document.getElementById('flatSearchInput').value;
  const tower = document.getElementById('loginTowerSelect').value || 'all';
  populateFlatDropdown(appData.flats, q, tower);
}

/* ==================== TAB SWITCHING & AUTO-REFRESH ==================== */

function isLiveViewActive() {
  const appVisible = !document.getElementById('portalApp').classList.contains('hidden');
  if (!appVisible) return false;
  const resultsOpen = !document.getElementById('resultsSection').classList.contains('hidden');
  const statusOpen = !document.getElementById('statusSection').classList.contains('hidden');
  return resultsOpen || statusOpen;
}

function startResultsAutoRefresh() {
  stopResultsAutoRefresh();
  if (!isLiveViewActive() || document.hidden || !appData) return;
  resultsPollTimer = setTimeout(() => {
    refreshResults(true);
  }, AUTO_REFRESH_MS);
}

function stopResultsAutoRefresh() {
  if (resultsPollTimer) {
    clearTimeout(resultsPollTimer);
    resultsPollTimer = null;
  }
}

function updateLiveSyncStatus(state) {
  const msg = state === 'error'
    ? 'Auto-refresh: retrying...'
    : `Auto-refresh (${AUTO_REFRESH_MS / 1000}s) · Updated ${new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      })}`;

  ['liveSyncStatus', 'statusSyncStatus'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.textContent = msg;
  });
}

function switchTab(tab) {
  document.getElementById('tabVote').classList.toggle('active', tab === 'vote');
  document.getElementById('tabResults').classList.toggle('active', tab === 'results');
  document.getElementById('tabStatus').classList.toggle('active', tab === 'status');
  document.getElementById('tabAdmin').classList.toggle('active', tab === 'admin');

  document.getElementById('voteSection').classList.toggle('hidden', tab !== 'vote');
  document.getElementById('resultsSection').classList.toggle('hidden', tab !== 'results');
  document.getElementById('statusSection').classList.toggle('hidden', tab !== 'status');
  document.getElementById('adminSection').classList.toggle('hidden', tab !== 'admin');

  if ((tab === 'results' || tab === 'status') && appData) {
    refreshResults(false);
  } else {
    stopResultsAutoRefresh();
  }
}

/* ==================== CANDIDATE PHOTO HELPERS ==================== */

function getInitials(name) {
  return String(name || '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => (part[0] ? part[0].toUpperCase() : ''))
    .join('');
}

function handleCandidateImgError(img, candName) {
  const clean = String(candName || '').trim();
  const enc = encodeURIComponent(clean);
  const candidates = [
    `Photos/${enc}.png`,
    `Photos/${enc}.JPG`,
    `Photos/${enc}.PNG`,
    `Photos/${enc}.jpeg`,
    `Photos/${enc}.webp`,
    `photos/${enc}.jpg`,
    `photos/${enc}.png`,
    `photos/${enc}.JPG`
  ];
  const step = Number(img.dataset.step || 0);
  if (step < candidates.length) {
    img.dataset.step = step + 1;
    img.src = candidates[step];
  } else {
    img.style.display = 'none';
    const fallback = img.nextElementSibling;
    if (fallback) fallback.style.display = 'flex';
  }
}

function createCandidateAvatarNodes(candName, imgClass, fallbackClass) {
  const clean = String(candName || '').trim();
  const img = document.createElement('img');
  img.className = imgClass;
  img.alt = clean;
  img.src = `Photos/${encodeURIComponent(clean)}.jpg`;
  img.addEventListener('error', () => handleCandidateImgError(img, clean));

  const avatar = document.createElement('span');
  avatar.className = fallbackClass;
  avatar.textContent = getInitials(clean);

  return { img, avatar };
}

/* ==================== VOTER FLOW ==================== */

async function handleLogin(e) {
  e.preventDefault();
  hideAlert('loginAlert');

  const flatKey = document.getElementById('flatSelect').value;
  const password = document.getElementById('passwordInput').value;
  const btn = document.getElementById('loginBtn');

  btn.disabled = true;
  btn.textContent = 'Verifying...';

  try {
    const res = await apiPost({ action: 'verify', flatNo: flatKey, password });
    if (res.siteLive === false) {
      showSiteOffline(res.message);
      return;
    }
    if (!res.ok) {
      showAlert('loginAlert', res.message, 'error');
      return;
    }

    activeVoter = {
      flatId: res.flatId || res.flatNo,
      flatNo: res.flatNo,
      tower: res.tower || '',
      memberName: res.memberName,
      password
    };
    selections = {};
    renderBallot();
    document.getElementById('loginCard').classList.add('hidden');
    document.getElementById('successCard').classList.add('hidden');
    document.getElementById('ballotContainer').classList.remove('hidden');
  } catch (err) {
    showAlert('loginAlert', 'Verification failed: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Verify & Unlock Ballot';
  }
}

function renderBallot() {
  document.getElementById('voterIdentity').textContent =
    `${formatFlatLabel(activeVoter.tower, activeVoter.flatNo)} — ${activeVoter.memberName}`;
  document.getElementById('ballotSubtitle').textContent =
    `Select one candidate for each of the ${appData.posts.length} committee post${appData.posts.length === 1 ? '' : 's'}.`;
  updateProgress();

  const container = document.getElementById('ballotPosts');
  container.innerHTML = '';

  appData.posts.forEach((post, idx) => {
    const candidates = appData.candidatesByPost[post] || [];
    const block = document.createElement('div');
    block.className = 'post-block';
    block.innerHTML = `
      <div class="post-header">
        <h3>${idx + 1}. ${escapeHtml(post)}</h3>
        <span class="post-badge" id="badge-${idx}">Not Selected</span>
      </div>
      <div class="candidate-grid" id="grid-${idx}"></div>
    `;

    const grid = block.querySelector(`#grid-${idx}`);
    candidates.forEach((cand) => {
      const label = document.createElement('label');
      label.className = 'candidate-option';

      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = `post-${idx}`;
      radio.value = cand.name;

      const { img, avatar } = createCandidateAvatarNodes(cand.name, 'candidate-photo', 'candidate-avatar-fallback');

      const nameSpan = document.createElement('span');
      nameSpan.textContent = cand.name;

      label.appendChild(radio);
      label.appendChild(img);
      label.appendChild(avatar);
      label.appendChild(nameSpan);

      radio.addEventListener('change', () => {
        selections[post] = cand.name;
        grid.querySelectorAll('.candidate-option').forEach((el) => el.classList.remove('selected'));
        label.classList.add('selected');
        const badge = document.getElementById(`badge-${idx}`);
        badge.textContent = 'Selected';
        badge.classList.add('done');
        updateProgress();
      });

      grid.appendChild(label);
    });

    container.appendChild(block);
  });
}

function updateProgress() {
  const count = Object.keys(selections).length;
  document.getElementById('progressText').textContent = `${count} / ${appData.posts.length} Selected`;
}

function openReviewModal() {
  hideAlert('ballotAlert');
  const missing = appData.posts.filter((p) => !selections[p]);
  if (missing.length > 0) {
    showAlert('ballotAlert', `Please select a candidate for: ${missing.join(', ')}`, 'error');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  document.getElementById('reviewList').innerHTML = appData.posts
    .map((post) => `<li><span style="color:var(--muted);">${escapeHtml(post)}</span><strong>${escapeHtml(selections[post])}</strong></li>`)
    .join('');

  document.getElementById('reviewModal').classList.add('open');
}

function closeReviewModal() {
  document.getElementById('reviewModal').classList.remove('open');
}

async function confirmSubmitVote() {
  const btn = document.getElementById('confirmSubmitBtn');
  btn.disabled = true;
  btn.textContent = 'Submitting...';

  try {
    const res = await apiPost({
      action: 'vote',
      flatNo: activeVoter.flatId,
      password: activeVoter.password,
      selections
    });

    closeReviewModal();

    if (res.siteLive === false) {
      showSiteOffline(res.message);
      return;
    }

    if (!res.ok) {
      showAlert('ballotAlert', res.message, 'error');
      return;
    }

    activeVoter = null;
    selections = {};
    document.getElementById('passwordInput').value = '';
    document.getElementById('ballotContainer').classList.add('hidden');
    document.getElementById('successMessage').textContent = res.message;
    document.getElementById('successCard').classList.remove('hidden');

    currentVotingMode = res.votingMode || currentVotingMode;
    if (res.posts && appData) appData.posts = res.posts;
    latestVoterStatus = res.voterStatus || latestVoterStatus;
    lastResultsSignature = '';

    renderResults(res.results, res.summary, currentVotingMode);
    if (latestVoterStatus) renderVoterStatus(latestVoterStatus, currentVotingMode);
  } catch (err) {
    closeReviewModal();
    showAlert('ballotAlert', 'Submission error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Confirm & Lock Vote';
  }
}

function logoutVoter() {
  activeVoter = null;
  selections = {};
  document.getElementById('passwordInput').value = '';
  document.getElementById('ballotContainer').classList.add('hidden');
  document.getElementById('loginCard').classList.remove('hidden');
}

/* ==================== VOTER PARTICIPATION STATUS (SEPARATE ONLINE / OFFLINE COLUMNS) ==================== */

function renderStatusRows(tbodyId, rows, hasTowers, emptyText) {
  const tbody = document.getElementById(tbodyId);
  const colSpan = hasTowers ? 3 : 2;
  if (!rows || rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-cell">${escapeHtml(emptyText)}</td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map((item) => {
    const towerCell = hasTowers
      ? `<td><span class="tower-tag">${escapeHtml(item.tower || '—')}</span></td>`
      : '';
    return `
      <tr>
        ${towerCell}
        <td><strong>Flat ${escapeHtml(item.flatNo)}</strong></td>
        <td>${escapeHtml(item.memberName)}</td>
      </tr>
    `;
  }).join('');
}

function renderVoterStatus(voterStatus, votingMode) {
  if (!voterStatus) return;
  const mode = votingMode || currentVotingMode || 'online_offline';
  const isOnlineOnly = (mode === 'online');
  const hasTowers = availableTowers.length > 0;

  // Toggle Offline KPI card, Offline table column, and grid column count
  document.getElementById('statusKpiOfflineCard').classList.toggle('hidden', isOnlineOnly);
  document.getElementById('offlineVotedCard').classList.toggle('hidden', isOnlineOnly);
  document.getElementById('voterStatusGrid').classList.toggle('two-col', isOnlineOnly);

  const towerVal = hasTowers ? (document.getElementById('statusTowerFilter').value || 'all') : 'all';
  const searchVal = (document.getElementById('statusSearchInput').value || '').trim().toLowerCase();

  const allOnline = voterStatus.onlineVoted || [];
  const allOffline = isOnlineOnly ? [] : (voterStatus.offlineVoted || []);
  const allPending = voterStatus.notVoted || [];

  const filterByTower = (list) => (towerVal === 'all' ? list : list.filter((x) => String(x.tower || '') === towerVal));
  const filterBySearch = (list) => {
    if (!searchVal) return list;
    return list.filter((item) =>
      String(item.flatNo).toLowerCase().includes(searchVal) ||
      String(item.memberName).toLowerCase().includes(searchVal) ||
      String(item.tower || '').toLowerCase().includes(searchVal)
    );
  };

  const scopedOnline = filterByTower(allOnline);
  const scopedOffline = filterByTower(allOffline);
  const scopedPending = filterByTower(allPending);

  document.getElementById('statusKpiTotal').textContent = scopedOnline.length + scopedOffline.length + scopedPending.length;
  document.getElementById('statusKpiVoted').textContent = scopedOnline.length + scopedOffline.length;
  document.getElementById('statusKpiOnline').textContent = scopedOnline.length;
  document.getElementById('statusKpiOffline').textContent = scopedOffline.length;
  document.getElementById('statusKpiPending').textContent = scopedPending.length;

  const filteredOnline = filterBySearch(scopedOnline);
  const filteredOffline = filterBySearch(scopedOffline);
  const filteredPending = filterBySearch(scopedPending);

  const isFiltered = Boolean(searchVal || towerVal !== 'all');

  document.getElementById('onlineVotedCountBadge').textContent = isFiltered
    ? `${filteredOnline.length} / ${allOnline.length}`
    : `${allOnline.length}`;

  document.getElementById('offlineVotedCountBadge').textContent = isFiltered
    ? `${filteredOffline.length} / ${allOffline.length}`
    : `${allOffline.length}`;

  document.getElementById('notVotedCountBadge').textContent = isFiltered
    ? `${filteredPending.length} / ${allPending.length}`
    : `${allPending.length}`;

  renderStatusRows('onlineVotedListBody', filteredOnline, hasTowers, 'No online votes yet.');
  renderStatusRows('offlineVotedListBody', filteredOffline, hasTowers, 'No offline votes marked.');
  renderStatusRows('notVotedListBody', filteredPending, hasTowers, 'No pending flats matching your filter.');
}

/* ==================== ADMIN PANEL & OFFLINE CONTROLS ==================== */

function toggleOfflineAdminSections(mode) {
  const isOffline = mode === 'online_offline';
  document.getElementById('offlineAdminWrapper').classList.toggle('hidden', !isOffline);
  document.getElementById('offlineDisabledNote').classList.toggle('hidden', isOffline);
}

function updateOfflineSelectedBadge() {
  const count = document.querySelectorAll('#offlineFlatsGrid input:checked').length;
  const el = document.getElementById('offlineSelectedCount');
  if (el) el.textContent = `${count} marked offline`;
}

function handleOfflineFlatFilters() {
  const q = (document.getElementById('offlineFlatSearchInput').value || '').trim().toLowerCase();
  const tower = document.getElementById('offlineTowerFilter').value || 'all';

  document.querySelectorAll('#offlineFlatsGrid .offline-flat-item').forEach((label) => {
    const itemTower = label.dataset.tower || '';
    const text = label.textContent.toLowerCase();
    const matchesTower = (tower === 'all') || (itemTower === tower);
    const matchesQuery = (q === '') || text.includes(q);
    label.classList.toggle('hidden', !(matchesTower && matchesQuery));
  });
}

async function handleAdminLogin(e) {
  e.preventDefault();
  hideAlert('adminLoginAlert');

  const pwd = document.getElementById('adminPasswordInput').value;
  const btn = document.getElementById('adminLoginBtn');
  btn.disabled = true;
  btn.textContent = 'Verifying...';

  try {
    const res = await apiPost({ action: 'adminLogin', adminPassword: pwd });
    if (res.siteLive === false) {
      showSiteOffline(res.message);
      return;
    }
    if (!res.ok) {
      showAlert('adminLoginAlert', res.message, 'error');
      return;
    }

    adminPasswordSession = pwd;
    document.getElementById('adminPasswordInput').value = '';
    document.getElementById('adminLoginCard').classList.add('hidden');
    document.getElementById('adminDashboard').classList.remove('hidden');

    if (res.towers) applyTowerConfig(res.towers, res.towerLabel || towerLabel);

    const s = res.settings || {};
    currentVotingMode = s.votingMode || 'online_offline';

    document.getElementById('modeOnlineOnly').checked = (currentVotingMode === 'online');
    document.getElementById('modeOnlineOffline').checked = (currentVotingMode !== 'online');
    toggleOfflineAdminSections(currentVotingMode);

    document.getElementById('pollStartInput').value = isoToLocalInput(s.pollStart);
    document.getElementById('pollEndInput').value = isoToLocalInput(s.pollEnd);
    pendingHeaderImage = s.headerImage || '';
    updateAdminImagePreview(pendingHeaderImage);

    document.getElementById('editHeaderTitle').value = s.headerTitle || '';
    document.getElementById('editHeaderTitleColor').value = s.headerTitleColor || '#C25913';
    document.getElementById('editHeaderSubtitle').value = s.headerSubtitle || '';
    document.getElementById('editHeaderSubtitleColor').value = s.headerSubtitleColor || '#000000';
    document.getElementById('editPortalTitle').value = s.portalTitle || '';
    document.getElementById('editFooterAddress').value = s.footerAddress || '';
    document.getElementById('editFooterEmail').value = s.footerEmail || '';
    document.getElementById('editFooterSan').value = s.footerSan || '';
    document.getElementById('editFooterReg').value = s.footerReg || '';
    const fColor = s.footerTextColor || '#000000';
    document.getElementById('editFooterTextColor').value = fColor;
    document.getElementById('footerColorHex').textContent = fColor.toUpperCase();

    const flatsList = res.flats || (appData ? appData.flats : []);
    const postsList = res.posts || (appData ? appData.posts : []);
    const candsMap = res.candidatesByPost || (appData ? appData.candidatesByPost : {});

    document.getElementById('offlineFlatSearchInput').value = '';
    document.getElementById('offlineTowerFilter').value = 'all';
    renderOfflineFlatsUI(flatsList, res.offlineFlats || []);
    renderOfflineCountsUI(postsList, candsMap, res.offlineCounts || {});
  } catch (err) {
    showAlert('adminLoginAlert', 'Admin login error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Unlock Admin Panel';
  }
}

function renderOfflineFlatsUI(flatsList, selectedFlats) {
  const grid = document.getElementById('offlineFlatsGrid');
  grid.innerHTML = '';
  const selectedSet = new Set(selectedFlats.map(String));

  const frag = document.createDocumentFragment();
  flatsList.forEach((f) => {
    const val = String(f.flatId || f.flatNo);
    const isChecked = selectedSet.has(val);
    const label = document.createElement('label');
    label.className = 'offline-flat-item' + (isChecked ? ' checked' : '');
    label.dataset.tower = f.tower || '';
    label.innerHTML = `
      <input type="checkbox" value="${escapeHtml(val)}" ${isChecked ? 'checked' : ''} />
      <span>${escapeHtml(formatFlatLabel(f.tower, f.flatNo))} — ${escapeHtml(f.memberName)}</span>
    `;
    label.querySelector('input').addEventListener('change', (ev) => {
      label.classList.toggle('checked', ev.target.checked);
      updateOfflineSelectedBadge();
    });
    frag.appendChild(label);
  });

  grid.appendChild(frag);
  updateOfflineSelectedBadge();
}

function renderOfflineCountsUI(postsList, candsMap, savedCounts) {
  const grid = document.getElementById('offlineCountsGrid');
  grid.innerHTML = '';

  postsList.forEach((post) => {
    const box = document.createElement('div');
    box.className = 'offline-post-box';
    box.innerHTML = `<h4>${escapeHtml(post)}</h4>`;

    (candsMap[post] || []).forEach((cand) => {
      const val = (savedCounts[post] && savedCounts[post][cand.name]) || 0;
      const row = document.createElement('div');
      row.className = 'offline-cand-row';
      row.innerHTML = `
        <span>${escapeHtml(cand.name)}</span>
        <input type="number" min="0" step="1" data-post="${escapeHtml(post)}" data-cand="${escapeHtml(cand.name)}" value="${val}" />
      `;
      box.appendChild(row);
    });

    grid.appendChild(box);
  });
}

function clearOfflineFlats() {
  const checkedBoxes = document.querySelectorAll('#offlineFlatsGrid input:checked');
  if (checkedBoxes.length === 0) {
    showAlert('adminSaveAlert', 'No offline flat members are currently selected.', 'success');
    return;
  }
  if (!confirm(`Clear all ${checkedBoxes.length} selected offline flat member(s) and save immediately?`)) return;

  checkedBoxes.forEach((cb) => {
    cb.checked = false;
    const label = cb.closest('.offline-flat-item');
    if (label) label.classList.remove('checked');
  });
  updateOfflineSelectedBadge();
  saveOfflineControls('All selected offline flat members have been cleared.');
}

function clearOfflineCounts() {
  const inputs = document.querySelectorAll('#offlineCountsGrid input[type="number"]');
  const hasNonZero = Array.from(inputs).some((inp) => (parseInt(inp.value, 10) || 0) > 0);
  if (!hasNonZero) {
    showAlert('adminSaveAlert', 'All manual offline vote counts are already 0.', 'success');
    return;
  }
  if (!confirm('Reset all manual offline vote counts to 0 across all posts and save immediately?')) return;

  inputs.forEach((inp) => {
    inp.value = '0';
  });
  saveOfflineControls('All manual offline vote counts have been reset to 0.');
}

async function saveOfflineControls(customSuccessMsg) {
  hideAlert('adminSaveAlert');
  const btn = document.getElementById('saveOfflineBtn');
  const clearFlatsBtn = document.getElementById('clearOfflineFlatsBtn');
  const clearCountsBtn = document.getElementById('clearOfflineCountsBtn');

  btn.disabled = true;
  btn.textContent = 'Saving...';
  if (clearFlatsBtn) clearFlatsBtn.disabled = true;
  if (clearCountsBtn) clearCountsBtn.disabled = true;

  const offlineFlats = Array.from(document.querySelectorAll('#offlineFlatsGrid input:checked')).map((el) => el.value);
  const offlineCounts = {};
  document.querySelectorAll('#offlineCountsGrid input[type="number"]').forEach((input) => {
    const post = input.dataset.post;
    const cand = input.dataset.cand;
    const num = Math.max(0, parseInt(input.value, 10) || 0);
    if (!offlineCounts[post]) offlineCounts[post] = {};
    offlineCounts[post][cand] = num;
  });

  try {
    const res = await apiPost({
      action: 'adminSaveOffline',
      adminPassword: adminPasswordSession,
      offlineFlats,
      offlineCounts
    });
    if (res.siteLive === false) {
      showSiteOffline(res.message);
      return;
    }
    if (!res.ok) {
      showAlert('adminSaveAlert', res.message, 'error');
      return;
    }
    const successText = (typeof customSuccessMsg === 'string' && customSuccessMsg) ? customSuccessMsg : res.message;
    showAlert('adminSaveAlert', successText, 'success');
    currentVotingMode = res.votingMode || currentVotingMode;
    latestVoterStatus = res.voterStatus || latestVoterStatus;
    lastResultsSignature = '';

    renderResults(res.results, res.summary, currentVotingMode);
    if (latestVoterStatus) renderVoterStatus(latestVoterStatus, currentVotingMode);
  } catch (err) {
    showAlert('adminSaveAlert', 'Error saving offline votes: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save Offline Voters & Counts';
    if (clearFlatsBtn) clearFlatsBtn.disabled = false;
    if (clearCountsBtn) clearCountsBtn.disabled = false;
  }
}
function handleAdminLogout() {
  adminPasswordSession = '';
  document.getElementById('adminDashboard').classList.add('hidden');
  document.getElementById('adminLoginCard').classList.remove('hidden');
  hideAlert('adminSaveAlert');
}

function handleImageSelect(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      const maxHeight = 160;
      const scale = Math.min(1, maxHeight / img.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);

      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      pendingHeaderImage = canvas.toDataURL('image/jpeg', 0.82);
      updateAdminImagePreview(pendingHeaderImage);
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

function resetAdminImage() {
  pendingHeaderImage = '';
  document.getElementById('headerImageInput').value = '';
  updateAdminImagePreview('');
}

function updateAdminImagePreview(dataUrl) {
  const preview = document.getElementById('adminImagePreview');
  const empty = document.getElementById('adminPreviewEmpty');
  if (dataUrl) {
    preview.src = dataUrl;
    preview.classList.remove('hidden');
    empty.classList.add('hidden');
  } else {
    preview.removeAttribute('src');
    preview.classList.add('hidden');
    empty.classList.remove('hidden');
  }
}

async function saveAdminSettings() {
  if (!adminPasswordSession) return;
  hideAlert('adminSaveAlert');
  const btn = document.getElementById('saveAdminSettingsBtn');
  btn.disabled = true;
  btn.textContent = 'Saving...';

  const selectedMode = document.getElementById('modeOnlineOnly').checked ? 'online' : 'online_offline';

  const payload = {
    action: 'adminSaveSettings',
    adminPassword: adminPasswordSession,
    settings: {
      votingMode: selectedMode,
      pollStart: localInputToIso(document.getElementById('pollStartInput').value),
      pollEnd: localInputToIso(document.getElementById('pollEndInput').value),
      headerImage: pendingHeaderImage,
      headerTitle: document.getElementById('editHeaderTitle').value,
      headerTitleColor: document.getElementById('editHeaderTitleColor').value,
      headerSubtitle: document.getElementById('editHeaderSubtitle').value,
      headerSubtitleColor: document.getElementById('editHeaderSubtitleColor').value,
      portalTitle: document.getElementById('editPortalTitle').value,
      footerAddress: document.getElementById('editFooterAddress').value,
      footerEmail: document.getElementById('editFooterEmail').value,
      footerSan: document.getElementById('editFooterSan').value,
      footerReg: document.getElementById('editFooterReg').value,
      footerTextColor: document.getElementById('editFooterTextColor').value
    }
  };

  try {
    const res = await apiPost(payload);
    if (res.siteLive === false) {
      showSiteOffline(res.message);
      return;
    }
    if (!res.ok) {
      showAlert('adminSaveAlert', res.message, 'error');
      return;
    }

    currentVotingMode = res.votingMode || selectedMode;
    if (appData) {
      appData.settings = res.settings;
      if (res.posts) appData.posts = res.posts;
    }
    latestVoterStatus = res.voterStatus || latestVoterStatus;
    lastResultsSignature = '';

    showAlert('adminSaveAlert', res.message, 'success');
    applyBranding(res.settings);
    applyPollStatus(res.pollStatus);
    toggleOfflineAdminSections(currentVotingMode);
    if (res.results && res.summary) renderResults(res.results, res.summary, currentVotingMode);
    if (latestVoterStatus) renderVoterStatus(latestVoterStatus, currentVotingMode);
  } catch (err) {
    showAlert('adminSaveAlert', 'Error saving settings: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save Mode, Schedule & Appearance';
  }
}

async function exportResultsToExcel() {
  hideAlert('adminSaveAlert');
  if (typeof XLSX === 'undefined') {
    showAlert('adminSaveAlert', 'Excel library failed to load. Please check your internet connection and refresh.', 'error');
    return;
  }

  const btn = document.getElementById('exportExcelBtn');
  btn.disabled = true;
  btn.textContent = 'Generating Excel...';

  try {
    const data = await apiPost({ action: 'adminExport', adminPassword: adminPasswordSession });
    if (data.siteLive === false) {
      showSiteOffline(data.message);
      return;
    }
    if (!data.ok) {
      showAlert('adminSaveAlert', data.message || 'Export failed.', 'error');
      return;
    }

    const mode = data.votingMode || currentVotingMode || 'online_offline';
    const isOnlineOnly = (mode === 'online');
    const hasTowers = Array.isArray(data.towers) && data.towers.length > 0;
    const tLabel = data.towerLabel || towerLabel || 'Tower / Wing';
    const wb = XLSX.utils.book_new();

    // Sheet 1: Election Results
    const summaryRows = [
      [`${data.societyTitle || 'Golden Valley Heights'} — Election Results`],
      ['Exported At', data.exportedAt],
      ['Voting Mode', isOnlineOnly ? 'Online Only' : 'Online + Offline'],
      [],
      ['Total Flats', data.summary.totalFlats],
      ['Votes Cast', data.summary.votedCount],
      ['Pending Flats', data.summary.pendingCount],
      ['Turnout (%)', `${data.summary.turnoutPercent}%`],
      []
    ];

    if (isOnlineOnly) {
      summaryRows.push(['Post', 'Candidate Name', 'Online Votes', 'Vote Share (%)', 'Result Status']);
    } else {
      summaryRows.push(['Post', 'Candidate Name', 'Online Votes', 'Offline Votes', 'Total Votes', 'Vote Share (%)', 'Result Status']);
    }

    data.posts.forEach((post) => {
      const rows = [...(data.results[post] || [])].sort((a, b) => b.votes - a.votes);
      const totalPostVotes = rows.reduce((sum, r) => sum + (isOnlineOnly ? (r.onlineVotes ?? r.votes) : r.votes), 0);
      rows.forEach((r) => {
        const onV = r.onlineVotes !== undefined ? r.onlineVotes : r.votes;
        const offV = r.offlineVotes !== undefined ? r.offlineVotes : 0;
        const valForPct = isOnlineOnly ? onV : r.votes;
        const pct = totalPostVotes > 0 ? Math.round((valForPct / totalPostVotes) * 100) : 0;
        if (isOnlineOnly) {
          summaryRows.push([post, r.candidate, onV, `${pct}%`, r.status || '']);
        } else {
          summaryRows.push([post, r.candidate, onV, offV, r.votes, `${pct}%`, r.status || '']);
        }
      });
    });

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary['!cols'] = isOnlineOnly
      ? [{ wch: 20 }, { wch: 24 }, { wch: 15 }, { wch: 16 }, { wch: 14 }]
      : [{ wch: 20 }, { wch: 24 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Election Results');

    // Sheet 2: Confidential Voter Participation (Separated Online, Offline, Pending; NO candidate choices)
    if (data.voterStatus) {
      const partRows = [
        ['Voter Participation Log (Candidate Choices Strictly Excluded)'],
        ['Exported At', data.exportedAt],
        [],
        hasTowers
          ? [tLabel, 'Flat No.', 'Member Name', 'Participation Status', 'Voting Source']
          : ['Flat No.', 'Member Name', 'Participation Status', 'Voting Source']
      ];
      (data.voterStatus.onlineVoted || []).forEach((v) => {
        partRows.push(hasTowers
          ? [v.tower || '', v.flatNo, v.memberName, 'Voted', 'Online']
          : [v.flatNo, v.memberName, 'Voted', 'Online']);
      });
      if (!isOnlineOnly) {
        (data.voterStatus.offlineVoted || []).forEach((v) => {
          partRows.push(hasTowers
            ? [v.tower || '', v.flatNo, v.memberName, 'Voted', 'Offline']
            : [v.flatNo, v.memberName, 'Voted', 'Offline']);
        });
      }
      (data.voterStatus.notVoted || []).forEach((v) => {
        partRows.push(hasTowers
          ? [v.tower || '', v.flatNo, v.memberName, 'Not Voted', '—']
          : [v.flatNo, v.memberName, 'Not Voted', '—']);
      });
      const wsPart = XLSX.utils.aoa_to_sheet(partRows);
      wsPart['!cols'] = hasTowers
        ? [{ wch: 16 }, { wch: 14 }, { wch: 28 }, { wch: 20 }, { wch: 16 }]
        : [{ wch: 14 }, { wch: 28 }, { wch: 20 }, { wch: 16 }];
      XLSX.utils.book_append_sheet(wb, wsPart, 'Voter Participation');
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `Election_Results_${dateStamp}.xlsx`);
    showAlert('adminSaveAlert', 'Confidential Election Results (.xlsx) downloaded successfully.', 'success');
  } catch (err) {
    showAlert('adminSaveAlert', 'Export error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Export Results (.xlsx)';
  }
}

/* ==================== LIVE RESULTS (AUTO-REFRESH + MODE-AWARE) ==================== */

async function refreshResults(isAuto = false) {
  if (isRefreshingResults) return;
  isRefreshingResults = true;
  stopResultsAutoRefresh();

  const btn1 = document.getElementById('refreshBtn');
  const btn2 = document.getElementById('statusRefreshBtn');
  if (!isAuto) {
    if (btn1) { btn1.disabled = true; btn1.textContent = 'Refreshing...'; }
    if (btn2) { btn2.disabled = true; btn2.textContent = 'Refreshing...'; }
  }

  try {
    const data = await apiGet('results');
    if (data.siteLive === false) {
      showSiteOffline(data.offlineMessage || data.message);
      return;
    }

    if (data.ok) {
      const nextMode = data.votingMode || currentVotingMode;
      const signature = JSON.stringify({
        results: data.results,
        summary: data.summary,
        voterStatus: data.voterStatus,
        towers: data.towers,
        towerLabel: data.towerLabel,
        votingMode: nextMode,
        pollStatus: data.pollStatus,
        settings: data.settings
      });

      if (!isAuto || signature !== lastResultsSignature) {
        lastResultsSignature = signature;
        currentVotingMode = nextMode;
        if (data.posts && appData) appData.posts = data.posts;
        if (data.towers) applyTowerConfig(data.towers, data.towerLabel || towerLabel);
        if (data.settings) applyBranding(data.settings);
        latestVoterStatus = data.voterStatus || latestVoterStatus;
        renderResults(data.results, data.summary, currentVotingMode);
        if (latestVoterStatus) renderVoterStatus(latestVoterStatus, currentVotingMode);
        applyPollStatus(data.pollStatus);
      }
      updateLiveSyncStatus('ok');
    } else {
      updateLiveSyncStatus('error');
    }
  } catch (err) {
    console.error('Refresh error:', err);
    updateLiveSyncStatus('error');
  } finally {
    isRefreshingResults = false;
    if (!isAuto) {
      if (btn1) { btn1.disabled = false; btn1.textContent = 'Refresh Results'; }
      if (btn2) { btn2.disabled = false; btn2.textContent = 'Refresh'; }
    }
    if (isLiveViewActive() && !document.hidden) {
      startResultsAutoRefresh();
    }
  }
}

function renderResults(results, summary, votingMode) {
  const mode = votingMode || currentVotingMode || 'online_offline';
  const isOnlineOnly = (mode === 'online');

  document.getElementById('headerTurnout').textContent =
    `Turnout: ${summary.votedCount} / ${summary.totalFlats} Flats (${summary.turnoutPercent}%)`;

  document.getElementById('kpiTotal').textContent = summary.totalFlats;
  document.getElementById('kpiVoted').textContent = summary.votedCount;
  document.getElementById('kpiPending').textContent = summary.pendingCount;
  document.getElementById('kpiTurnout').textContent = `${summary.turnoutPercent}%`;

  const grid = document.getElementById('resultsGrid');
  grid.innerHTML = '';

  const postsList = (appData && appData.posts) ? appData.posts : Object.keys(results);

  postsList.forEach((post) => {
    const rows = [...(results[post] || [])].sort((a, b) => {
      const aVal = isOnlineOnly ? (a.onlineVotes !== undefined ? a.onlineVotes : a.votes) : a.votes;
      const bVal = isOnlineOnly ? (b.onlineVotes !== undefined ? b.onlineVotes : b.votes) : b.votes;
      return bVal - aVal;
    });
    const totalPostVotes = rows.reduce((sum, r) => {
      const val = isOnlineOnly ? (r.onlineVotes !== undefined ? r.onlineVotes : r.votes) : r.votes;
      return sum + val;
    }, 0);

    const card = document.createElement('div');
    card.className = 'card result-card';

    const title = document.createElement('h3');
    title.textContent = post;
    card.appendChild(title);

    rows.forEach((r) => {
      const onlineV = r.onlineVotes !== undefined ? r.onlineVotes : r.votes;
      const offlineV = r.offlineVotes !== undefined ? r.offlineVotes : 0;
      const displayedTotal = isOnlineOnly ? onlineV : r.votes;
      const pct = totalPostVotes > 0 ? Math.round((displayedTotal / totalPostVotes) * 100) : 0;

      let barClass = '';
      if (displayedTotal > 0 && r.status === 'Leading') barClass = 'leading';
      else if (displayedTotal > 0 && r.status === 'Tie') barClass = 'tie';

      const rowDiv = document.createElement('div');
      rowDiv.className = 'result-row';

      const meta = document.createElement('div');
      meta.className = 'result-meta';

      const candInfo = document.createElement('div');
      candInfo.className = 'result-cand-info';

      const { img, avatar } = createCandidateAvatarNodes(r.candidate, 'result-photo', 'result-avatar-fallback');
      candInfo.appendChild(img);
      candInfo.appendChild(avatar);

      const nameWrap = document.createElement('span');
      nameWrap.textContent = r.candidate;
      if (displayedTotal > 0 && r.status === 'Leading') {
        nameWrap.innerHTML += '<span class="status-chip status-leading">Leading</span>';
      } else if (displayedTotal > 0 && r.status === 'Tie') {
        nameWrap.innerHTML += '<span class="status-chip status-tie">Tie</span>';
      }
      candInfo.appendChild(nameWrap);

      const countWrap = document.createElement('div');
      countWrap.className = 'result-counts';

      if (isOnlineOnly) {
        countWrap.innerHTML = `
          <strong>${onlineV} (${pct}%)</strong>
          <span class="vote-split">Online: ${onlineV}</span>
        `;
      } else {
        countWrap.innerHTML = `
          <strong>${r.votes} (${pct}%)</strong>
          <span class="vote-split">Online: ${onlineV} &middot; Offline: ${offlineV}</span>
        `;
      }

      meta.appendChild(candInfo);
      meta.appendChild(countWrap);

      const track = document.createElement('div');
      track.className = 'bar-track';
      track.innerHTML = `<div class="bar-fill ${barClass}" style="width: ${pct}%;"></div>`;

      rowDiv.appendChild(meta);
      rowDiv.appendChild(track);
      card.appendChild(rowDiv);
    });

    grid.appendChild(card);
  });
}

function showAlert(id, msg, type) {
  const el = document.getElementById(id);
  el.textContent = msg;
  el.className = `alert show alert-${type}`;
}

function hideAlert(id) {
  document.getElementById(id).className = 'alert';
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
