// AI-Brancher Side Panel Script

const branchListEl = document.getElementById('branch-list');
const searchInput = document.getElementById('search-input');
const toggleSideCards = document.getElementById('toggle-side-cards');
const selectTargetWindow = document.getElementById('select-target-window');

let allBranches = [];

async function loadWindows(preferredWindowId) {
  const resp = await chrome.runtime.sendMessage({ type: 'GET_WINDOWS' }).catch(() => null);
  if (!resp || !resp.ok) return;
  const currentVal = preferredWindowId !== undefined ? preferredWindowId : selectTargetWindow.value;
  selectTargetWindow.innerHTML = '<option value="">自动（当前窗口）</option>';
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
      q ? '没有匹配的分支记录' : '暂无分支记录。在 ChatGPT 或 Gemini 中划词并点击 Branch 即可创建。'
    }</div>`;
    return;
  }

  branchListEl.innerHTML = '';
  filtered.forEach((b) => {
    const card = document.createElement('div');
    card.className = 'sp-branch-card';

    const platform = b.targetPlatform === 'gemini' ? 'gemini' : 'chatgpt';
    const platformLabel = platform === 'gemini' ? 'Gemini' : 'ChatGPT';
    const statusText = b.isTabOpen ? '● 标签页运行中' : '○ 已关闭 (点击唤起)';
    const title = b.askText || b.tabTitle || `${platformLabel} 分支`;

    card.innerHTML = `
      <div class="sp-card-top">
        <div class="sp-badges">
          <span class="sp-badge sp-badge-${platform}">${platformLabel}</span>
          <span class="sp-status ${b.isTabOpen ? 'open' : ''}">${statusText}</span>
        </div>
        <button class="sp-delete-btn" title="删除分支">🗑</button>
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

if (chrome.windows) {
  chrome.windows.onCreated.addListener(() => loadWindows());
  chrome.windows.onRemoved.addListener(() => loadWindows());
}

searchInput.addEventListener('input', renderBranches);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.branches || changes.settings)) {
    loadData();
  }
});

loadData();
