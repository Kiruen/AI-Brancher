// AI-Brancher Side Panel Script

const t = (k, s) => (chrome.i18n && chrome.i18n.getMessage(k, s)) || k;

function applyI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const msg = t(el.dataset.i18n);
    if (msg) el.textContent = msg;
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const msg = t(el.dataset.i18nPlaceholder);
    if (msg) el.placeholder = msg;
  });
}

const branchListEl = document.getElementById('branch-list');
const searchInput = document.getElementById('search-input');
const toggleSideCards = document.getElementById('toggle-side-cards');
const selectTargetWindow = document.getElementById('select-target-window');
const rangeBranchOpacity = document.getElementById('range-branch-opacity');
const labelBranchOpacity = document.getElementById('label-branch-opacity');

let allBranches = [];

async function loadWindows(preferredWindowId) {
  const resp = await chrome.runtime.sendMessage({ type: 'GET_WINDOWS' }).catch(() => null);
  if (!resp || !resp.ok) return;
  const currentVal = preferredWindowId !== undefined ? preferredWindowId : selectTargetWindow.value;
  selectTargetWindow.innerHTML = `<option value="">${t('spWindowAuto')}</option>`;
  (resp.windows || []).forEach((w) => {
    const opt = document.createElement('option');
    opt.value = String(w.id);
    opt.textContent = w.label;
    selectTargetWindow.appendChild(opt);
  });
  if (currentVal) {
    selectTargetWindow.value = String(currentVal);
  }
}

async function loadData() {
  const resp = await chrome.runtime.sendMessage({ type: 'GET_ALL_BRANCHES' }).catch(() => null);
  if (!resp || !resp.ok) return;
  allBranches = resp.branches || [];
  if (resp.settings) {
    toggleSideCards.checked = resp.settings.showSideCardsByDefault !== false;
    const opacity = resp.settings.branchBtnOpacity ?? 100;
    rangeBranchOpacity.value = String(opacity);
    labelBranchOpacity.textContent = `${opacity}%`;
    await loadWindows(resp.settings.preferredWindowId || '');
  } else {
    await loadWindows();
  }
  renderBranches();
}

function renderBranches() {
  const q = (searchInput.value || '').trim().toLowerCase();
  const filtered = allBranches.filter((b) => {
    if (!q) return true;
    return (
      (b.tabTitle || '').toLowerCase().includes(q) ||
      (b.selectedText || '').toLowerCase().includes(q) ||
      (b.askText || '').toLowerCase().includes(q) ||
      (b.targetPlatform || '').toLowerCase().includes(q)
    );
  });

  if (filtered.length === 0) {
    branchListEl.innerHTML = `<div class="sp-empty">${
      q ? t('spNoMatch') : t('spEmpty')
    }</div>`;
    return;
  }

  branchListEl.innerHTML = '';
  filtered.forEach((b) => {
    const card = document.createElement('div');
    card.className = 'sp-branch-card';

    const platform = b.targetPlatform === 'gemini' ? 'gemini' : 'chatgpt';
    const platformLabel = platform === 'gemini' ? 'Gemini' : 'ChatGPT';
    const statusText = b.isTabOpen ? t('spTabOpen') : t('spTabClosed');
    const title = b.askText || b.tabTitle || `${platformLabel} 分支`;

    card.innerHTML = `
      <div class="sp-card-top">
        <div class="sp-badges">
          <span class="sp-badge sp-badge-${platform}">${platformLabel}</span>
          <span class="sp-status ${b.isTabOpen ? 'open' : ''}">${statusText}</span>
        </div>
        <button class="sp-delete-btn" title="${t('spDeleteBranch')}">🗑</button>
      </div>
      <div class="sp-card-title"></div>
      <div class="sp-card-quote"></div>
    `;

    card.querySelector('.sp-card-title').textContent = title;
    card.querySelector('.sp-card-quote').textContent = b.selectedText || '';

    card.addEventListener('click', (e) => {
      if (e.target.closest('.sp-delete-btn')) return;
      chrome.runtime.sendMessage({ type: 'SWITCH_TO_BRANCH_TAB', branchId: b.id });
    });

    card.querySelector('.sp-delete-btn').addEventListener('click', async (e) => {
      e.stopPropagation();
      await chrome.runtime.sendMessage({ type: 'DELETE_BRANCH', branchId: b.id });
      applyI18n();
loadData();
    });

    branchListEl.appendChild(card);
  });
}

toggleSideCards.addEventListener('change', async () => {
  await chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    settings: { showSideCardsByDefault: toggleSideCards.checked }
  });
});

selectTargetWindow.addEventListener('change', async () => {
  const val = selectTargetWindow.value;
  await chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    settings: { preferredWindowId: val ? Number(val) : null }
  });
});

rangeBranchOpacity.addEventListener('input', () => {
  labelBranchOpacity.textContent = `${rangeBranchOpacity.value}%`;
});

rangeBranchOpacity.addEventListener('change', async () => {
  await chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    settings: { branchBtnOpacity: Number(rangeBranchOpacity.value) }
  });
});

if (chrome.windows) {
  chrome.windows.onCreated.addListener(() => loadWindows());
  chrome.windows.onRemoved.addListener(() => loadWindows());
}

searchInput.addEventListener('input', renderBranches);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.branches || changes.settings)) {
    applyI18n();
loadData();
  }
});

applyI18n();
loadData();
