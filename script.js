/**
 * Golden Valley Heights RWS — Frontend Logic + Admin Panel + Confidential Excel Export
 * Paste your deployed Google Apps Script Web App URL (/exec) below.
 */
const API_URL = 'https://script.google.com/macros/s/AKfycbxjk5BCAI14xFve6e9ZWKXKERIsg1KXsoJe_CYpLBFc6cUppcWhf523RPVKb399fAx8/exec';

let appData = null;
let activeVoter = null;
let selections = {};

let adminPasswordSession = '';
let pendingHeaderImage = '';

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('tabVote').addEventListener('click', () => switchTab('vote'));
  document.getElementById('tabResults').addEventListener('click', () => switchTab('results'));
  document.getElementById('tabAdmin').addEventListener('click', () => switchTab('admin'));

  document.getElementById('loginForm').addEventListener('submit', handleLogin);
  document.getElementById('logoutBtn').addEventListener('click', logoutVoter);
  document.getElementById('reviewBtn').addEventListener('click', openReviewModal);
  document.getElementById('closeModalBtn').addEventListener('click', closeReviewModal);
  document.getElementById('confirmSubmitBtn').addEventListener('click', confirmSubmitVote);
  document.getElementById('refreshBtn').addEventListener('click', refreshResults);
  document.getElementById('viewResultsAfterVoteBtn').addEventListener('click', () => switchTab('results'));
  document.getElementById('bannerToResultsBtn').addEventListener('click', () => switchTab('results'));

  document.getElementById('adminLoginForm').addEventListener('submit', handleAdminLogin);
  document.getElementById('adminLogoutBtn').addEventListener('click', handleAdminLogout);
  document.getElementById('headerImageInput').addEventListener('change', handleImageSelect);
  document.getElementById('removeImageBtn').addEventListener('click', resetAdminImage);
  document.getElementById('clearScheduleBtn').addEventListener('click', () => {
    document.getElementById('pollStartInput').value = '';
    document.getElementById('pollEndInput').value = '';
  });
  document.getElementById('saveAdminSettingsBtn').addEventListener('click', saveAdminSettings);
  document.getElementById('exportExcelBtn').addEventListener('click', exportResultsToExcel);

  if (!API_URL || API_URL.includes('PASTE_YOUR_GOOGLE_APPS_SCRIPT')) {
    showAlert('loginAlert', 'Setup required: Open script.js and paste your deployed Google Apps Script Web App URL into API_URL.', 'error');
    document.getElementById('headerTurnout').textContent = 'API URL not configured';
    document.getElementById('headerSchedule').textContent = 'Not connected';
    return;
  }

  loadInitialData();
});

async function apiGet(action) {
  const res = await fetch(`${API_URL}?action=${encodeURIComponent(action)}`, {
    method: 'GET',
    redirect: 'follow'
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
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

async function loadInitialData() {
  try {
    const data = await apiGet('init');
    if (!data.ok) {
      showAlert('loginAlert', data.message || 'Failed to load election data.', 'error');
      return;
    }
    appData = data;
    populateFlatDropdown(data.flats);
    applyHeaderImage(data.settings && data.settings.headerImage);
    applyPollStatus(data.pollStatus);
    renderResults(data.results, data.summary);
  } catch (err) {
    showAlert('loginAlert', 'Could not connect to Google Sheet API: ' + err.message, 'error');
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

function populateFlatDropdown(flats) {
  const select = document.getElementById('flatSelect');
  select.innerHTML = '<option value="">-- Select Your Flat --</option>';
  flats.forEach((f) => {
    const opt = document.createElement('option');
    opt.value = f.flatNo;
    opt.textContent = `Flat ${f.flatNo} — ${f.memberName}`;
    select.appendChild(opt);
  });
}

function switchTab(tab) {
  document.getElementById('tabVote').classList.toggle('active', tab === 'vote');
  document.getElementById('tabResults').classList.toggle('active', tab === 'results');
  document.getElementById('tabAdmin').classList.toggle('active', tab === 'admin');

  document.getElementById('voteSection').classList.toggle('hidden', tab !== 'vote');
  document.getElementById('resultsSection').classList.toggle('hidden', tab !== 'results');
  document.getElementById('adminSection').classList.toggle('hidden', tab !== 'admin');

  if (tab === 'results' && appData) refreshResults();
}

/* ==================== VOTER FLOW & CANDIDATE PHOTOS ==================== */

async function handleLogin(e) {
  e.preventDefault();
  hideAlert('loginAlert');

  const flatNo = document.getElementById('flatSelect').value;
  const password = document.getElementById('passwordInput').value;
  const btn = document.getElementById('loginBtn');

  btn.disabled = true;
  btn.textContent = 'Verifying...';

  try {
    const res = await apiPost({ action: 'verify', flatNo, password });
    if (!res.ok) {
      showAlert('loginAlert', res.message, 'error');
      return;
    }

    activeVoter = { flatNo: res.flatNo, memberName: res.memberName, password };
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

function getInitials(name) {
  return String(name || '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => (part[0] ? part[0].toUpperCase() : ''))
    .join('');
}

function handleCandidateImgError(img, candName) {
  const step = Number(img.dataset.step || 0);
  const fallbackExts = ['png', 'jpeg', 'webp'];
  if (step < fallbackExts.length) {
    img.dataset.step = step + 1;
    img.src = `Photos/${encodeURIComponent(candName)}.${fallbackExts[step]}`;
  } else {
    img.style.display = 'none';
    const fallback = img.nextElementSibling;
    if (fallback) fallback.style.display = 'flex';
  }
}

function renderBallot() {
  document.getElementById('voterIdentity').textContent =
    `Flat ${activeVoter.flatNo} — ${activeVoter.memberName}`;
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

      const img = document.createElement('img');
      img.className = 'candidate-photo';
      img.alt = cand.name;
      img.src = `Photos/${encodeURIComponent(cand.name)}.jpg`;
      img.addEventListener('error', () => handleCandidateImgError(img, cand.name));

      const avatar = document.createElement('span');
      avatar.className = 'candidate-avatar-fallback';
      avatar.textContent = getInitials(cand.name);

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
      flatNo: activeVoter.flatNo,
      password: activeVoter.password,
      selections
    });

    closeReviewModal();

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
    renderResults(res.results, res.summary);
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

/* ==================== ADMIN PANEL & CONFIDENTIAL EXCEL EXPORT ==================== */

async function handleAdminLogin(e) {
  e.preventDefault();
  hideAlert('adminLoginAlert');

  const pwd = document.getElementById('adminPasswordInput').value;
  const btn = document.getElementById('adminLoginBtn');
  btn.disabled = true;
  btn.textContent = 'Verifying...';

  try {
    const res = await apiPost({ action: 'adminLogin', adminPassword: pwd });
    if (!res.ok) {
      showAlert('adminLoginAlert', res.message, 'error');
      return;
    }

    adminPasswordSession = pwd;
    document.getElementById('adminPasswordInput').value = '';
    document.getElementById('adminLoginCard').classList.add('hidden');
    document.getElementById('adminDashboard').classList.remove('hidden');

    document.getElementById('pollStartInput').value = isoToLocalInput(res.settings.pollStart);
    document.getElementById('pollEndInput').value = isoToLocalInput(res.settings.pollEnd);
    pendingHeaderImage = res.settings.headerImage || '';
    updateAdminImagePreview(pendingHeaderImage);
  } catch (err) {
    showAlert('adminLoginAlert', 'Admin login error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Unlock Admin Panel';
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
  hideAlert('adminSaveAlert');
  const btn = document.getElementById('saveAdminSettingsBtn');
  btn.disabled = true;
  btn.textContent = 'Saving...';

  const payload = {
    action: 'adminSaveSettings',
    adminPassword: adminPasswordSession,
    settings: {
      pollStart: localInputToIso(document.getElementById('pollStartInput').value),
      pollEnd: localInputToIso(document.getElementById('pollEndInput').value),
      headerImage: pendingHeaderImage
    }
  };

  try {
    const res = await apiPost(payload);
    if (!res.ok) {
      showAlert('adminSaveAlert', res.message, 'error');
      return;
    }

    showAlert('adminSaveAlert', res.message, 'success');
    applyHeaderImage(res.settings.headerImage);
    applyPollStatus(res.pollStatus);
  } catch (err) {
    showAlert('adminSaveAlert', 'Error saving settings: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save All Admin Settings';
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
    if (!data.ok) {
      showAlert('adminSaveAlert', data.message || 'Export failed.', 'error');
      return;
    }

    const wb = XLSX.utils.book_new();

    const summaryRows = [
      ['Golden Valley Heights Residential Welfare Society — Election Results'],
      ['Exported At', data.exportedAt],
      [],
      ['Total Flats', data.summary.totalFlats],
      ['Votes Cast', data.summary.votedCount],
      ['Pending Flats', data.summary.pendingCount],
      ['Turnout (%)', `${data.summary.turnoutPercent}%`],
      [],
      ['Post', 'Candidate Name', 'Votes Received', 'Vote Share (%)', 'Result Status']
    ];

    data.posts.forEach((post) => {
      const rows = [...(data.results[post] || [])].sort((a, b) => b.votes - a.votes);
      const totalPostVotes = rows.reduce((sum, r) => sum + r.votes, 0);
      rows.forEach((r) => {
        const pct = totalPostVotes > 0 ? Math.round((r.votes / totalPostVotes) * 100) : 0;
        summaryRows.push([post, r.candidate, r.votes, `${pct}%`, r.status || '']);
      });
    });

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary['!cols'] = [{ wch: 20 }, { wch: 24 }, { wch: 16 }, { wch: 16 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Election Results');

    const dateStamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `GVH_Election_Results_${dateStamp}.xlsx`);
    showAlert('adminSaveAlert', 'Confidential Election Results (.xlsx) downloaded successfully.', 'success');
  } catch (err) {
    showAlert('adminSaveAlert', 'Export error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Export Results (.xlsx)';
  }
}

/* ==================== LIVE RESULTS ==================== */

async function refreshResults() {
  const btn = document.getElementById('refreshBtn');
  btn.disabled = true;
  btn.textContent = 'Refreshing...';

  try {
    const data = await apiGet('results');
    if (data.ok) {
      renderResults(data.results, data.summary);
      applyPollStatus(data.pollStatus);
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Refresh Results';
  }
}

function renderResults(results, summary) {
  document.getElementById('headerTurnout').textContent =
    `Turnout: ${summary.votedCount} / ${summary.totalFlats} Flats (${summary.turnoutPercent}%)`;

  document.getElementById('kpiTotal').textContent = summary.totalFlats;
  document.getElementById('kpiVoted').textContent = summary.votedCount;
  document.getElementById('kpiPending').textContent = summary.pendingCount;
  document.getElementById('kpiTurnout').textContent = `${summary.turnoutPercent}%`;

  const grid = document.getElementById('resultsGrid');
  grid.innerHTML = '';

  appData.posts.forEach((post) => {
    const rows = [...(results[post] || [])].sort((a, b) => b.votes - a.votes);
    const totalPostVotes = rows.reduce((sum, r) => sum + r.votes, 0);

    const card = document.createElement('div');
    card.className = 'card result-card';

    let html = `<h3>${escapeHtml(post)}</h3>`;
    rows.forEach((r) => {
      const pct = totalPostVotes > 0 ? Math.round((r.votes / totalPostVotes) * 100) : 0;
      let badge = '';
      let barClass = '';

      if (r.votes > 0 && r.status === 'Leading') {
        badge = '<span class="status-chip status-leading">Leading</span>';
        barClass = 'leading';
      } else if (r.votes > 0 && r.status === 'Tie') {
        badge = '<span class="status-chip status-tie">Tie</span>';
        barClass = 'tie';
      }

      html += `
        <div class="result-row">
          <div class="result-meta">
            <span>${escapeHtml(r.candidate)}${badge}</span>
            <strong>${r.votes} (${pct}%)</strong>
          </div>
          <div class="bar-track">
            <div class="bar-fill ${barClass}" style="width: ${pct}%;"></div>
          </div>
        </div>
      `;
    });

    card.innerHTML = html;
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