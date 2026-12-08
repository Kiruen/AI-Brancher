// AI-Brancher Background Service Worker

const PLATFORM_URLS = {
  gemini: 'https://gemini.google.com/app',
  chatgpt: 'https://chatgpt.com/'
};

function detectPlatform(url = '') {
  if (url.includes('gemini.google.com')) return 'gemini';
  if (url.includes('chatgpt.com') || url.includes('chat.openai.com')) return 'chatgpt';
  return 'unknown';
}

function isSupportedAiUrl(url = '') {
  return detectPlatform(url) !== 'unknown';
}

// Open side panel on action click
if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

async function getStorage() {
  const data = await chrome.storage.local.get(['branches', 'settings']);
  return {
    branches: Array.isArray(data.branches) ? data.branches : [],
    settings: {
      showSideCardsByDefault: true,
      preferredWindowId: null,
      branchBtnOpacity: 100,
      ...(data.settings || {})
    }
  };
}

async function saveBranches(branches) {
  await chrome.storage.local.set({ branches });
}

function computeDeltaContext(prevContext = '', currentContext = '') {
  if (!prevContext || !currentContext || currentContext === prevContext) return '';
  if (currentContext.startsWith(prevContext)) {
    return currentContext.slice(prevContext.length).trim();
  }
  const tail = prevContext.slice(-100);
  if (tail.length >= 20) {
    const idx = currentContext.lastIndexOf(tail);
    if (idx !== -1) {
      return currentContext.slice(idx + tail.length).trim();
    }
  }
  return '';
}

function waitForTabReadyFast(tabId, maxWaitMs = 1500) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    const timer = setTimeout(finish, maxWaitMs);

    function listener(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        finish();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function sendInjectPrompt(tabId, text, autoSend = false) {
  console.log('[AI-Brancher] sendInjectPrompt -> tabId:', tabId, 'len:', text?.length, 'autoSend:', autoSend);
  try {
    const res = await chrome.tabs.sendMessage(tabId, {
      type: 'INJECT_PROMPT',
      text,
      autoSend
    });
    if (res && res.ok) return true;
  } catch (err) {
    console.warn('[AI-Brancher] sendMessage failed, trying scripting.executeScript:', err?.message);
  }

  // Fallback: inject adapters.js directly (handles tabs opened before extension reload)
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['adapters.js']
    });
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: (promptText, shouldSend) => window.AIBrancherAdapters?.injectPromptIntoInput(promptText, shouldSend),
      args: [text, autoSend]
    });
    console.log('[AI-Brancher] executeScript result:', results);
    return true;
  } catch (e) {
    console.error('[AI-Brancher] Failed to inject prompt into tab', tabId, e);
    return false;
  }
}

async function createTabInPreferredWindow(url, preferredWindowId) {
  const createOpts = { url, active: true };
  if (preferredWindowId) {
    try {
      const win = await chrome.windows.get(preferredWindowId);
      if (win) {
        createOpts.windowId = win.id;
      }
    } catch (_) {
      // Preferred window was closed; fall back to default
    }
  }
  const tab = await chrome.tabs.create(createOpts);
  if (tab.windowId) {
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }
  return tab;
}

async function activateOrReopenTab(tabId, fallbackUrl, preferredWindowId = null) {
  if (tabId) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab) {
        await chrome.tabs.update(tab.id, { active: true });
        if (tab.windowId) {
          await chrome.windows.update(tab.windowId, { focused: true });
        }
        return { tab, reopened: false };
      }
    } catch (_) {
      // Tab was closed
    }
  }
  const newTab = await createTabInPreferredWindow(fallbackUrl, preferredWindowId);
  await waitForTabReadyFast(newTab.id, 1500);
  return { tab: newTab, reopened: true };
}

// Keep branch tabUrl and tabTitle synced as the user navigates/chats in that tab
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!changeInfo.url && !changeInfo.title) return;
  const { branches } = await getStorage();
  let changed = false;
  for (const b of branches) {
    if (b.tabId === tabId) {
      if (changeInfo.url && b.tabUrl !== changeInfo.url) {
        b.tabUrl = changeInfo.url;
        changed = true;
      }
      if (changeInfo.title && b.tabTitle !== changeInfo.title) {
        b.tabTitle = changeInfo.title;
        changed = true;
      }
    }
  }
  if (changed) {
    await saveBranches(branches);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    switch (message.type) {
      case 'GET_AI_TABS': {
        const tabs = await chrome.tabs.query({});
        const currentTabId = sender.tab ? sender.tab.id : null;
        const aiTabs = tabs
          .filter((t) => isSupportedAiUrl(t.url))
          .map((t) => ({
            id: t.id,
            windowId: t.windowId,
            title: t.title || t.url,
            url: t.url,
            platform: detectPlatform(t.url),
            isCurrent: t.id === currentTabId
          }));
        sendResponse({ ok: true, tabs: aiTabs });
        break;
      }

      case 'BRANCH_CREATE': {
        const {
          parentUrl,
          parentTitle,
          parentPlatform,
          selectedText,
          fullContext,
          askText,
          targetType, // 'new' | 'existing-tab' | 'existing-branch'
          targetPlatform,
          targetTabId,
          targetTabUrl,
          targetBranchId,
          targetWindowId
        } = message.payload;

        const { branches, settings } = await getStorage();
        let finalTabId = targetTabId;
        let finalTabUrl = targetTabUrl;
        let finalTabTitle = '';
        let finalPlatform = targetPlatform;

        let injected = false;
        if (targetType === 'new') {
          const destUrl = PLATFORM_URLS[targetPlatform] || PLATFORM_URLS.chatgpt;
          const winId = targetWindowId !== undefined ? targetWindowId : settings.preferredWindowId;
          const newTab = await createTabInPreferredWindow(destUrl, winId);
          await waitForTabReadyFast(newTab.id, 1500);

          const parts = [];
          if (fullContext && fullContext.trim()) parts.push(fullContext.trim());
          if (selectedText && selectedText.trim()) parts.push(selectedText.trim());
          if (askText && askText.trim()) parts.push(askText.trim());
          const promptText = parts.join('\n\n');

          injected = await sendInjectPrompt(newTab.id, promptText);
          const refreshedTab = await chrome.tabs.get(newTab.id).catch(() => newTab);
          finalTabId = refreshedTab.id;
          finalTabUrl = refreshedTab.url || destUrl;
          finalTabTitle = refreshedTab.title || `${targetPlatform.toUpperCase()} New Chat`;
        } else {
          // Existing tab or existing branch
          let fallbackUrl = targetTabUrl || PLATFORM_URLS[targetPlatform] || PLATFORM_URLS.chatgpt;
          if (targetBranchId) {
            const existingB = branches.find((b) => b.id === targetBranchId);
            if (existingB) {
              finalTabId = existingB.tabId;
              fallbackUrl = existingB.tabUrl || fallbackUrl;
              finalPlatform = existingB.targetPlatform || finalPlatform;
            }
          }

          const { tab } = await activateOrReopenTab(finalTabId, fallbackUrl, settings.preferredWindowId);
          finalTabId = tab.id;
          finalTabUrl = tab.url || fallbackUrl;
          finalTabTitle = tab.title || finalTabUrl;
          finalPlatform = detectPlatform(finalTabUrl) !== 'unknown' ? detectPlatform(finalTabUrl) : finalPlatform;

          const parts = [];
          const existingForTab = branches.find(
            (b) => b.tabId === finalTabId && b.parentUrl === parentUrl && b.lastSyncedContext
          );
          if (existingForTab && fullContext) {
            const delta = computeDeltaContext(existingForTab.lastSyncedContext, fullContext);
            if (delta) {
              parts.push(`[New Context]:\n${delta}`);
              existingForTab.lastSyncedContext = fullContext;
            }
          }
          if (selectedText && selectedText.trim()) parts.push(selectedText.trim());
          if (askText && askText.trim()) parts.push(askText.trim());
          const promptText = parts.join('\n\n');

          injected = await sendInjectPrompt(finalTabId, promptText);
        }

        if (!injected) {
          sendResponse({ ok: false, error: 'Failed to inject prompt into target tab' });
          break;
        }

        const newBranch = {
          id: `br_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          parentUrl,
          parentTitle: parentTitle || parentUrl,
          parentPlatform: parentPlatform || detectPlatform(parentUrl),
          selectedText,
          askText: askText || '',
          lastSyncedContext: fullContext || '',
          targetPlatform: finalPlatform,
          tabId: finalTabId,
          tabUrl: finalTabUrl,
          tabTitle: finalTabTitle,
          createdAt: Date.now()
        };

        branches.unshift(newBranch);
        await saveBranches(branches);
        sendResponse({ ok: true, branch: newBranch });
        break;
      }

      case 'APPEND_TO_BRANCH': {
        const { branchId, questionText, currentContext, autoSend } = message;
        const { branches, settings } = await getStorage();
        const branch = branches.find((b) => b.id === branchId);
        if (!branch) {
          sendResponse({ ok: false, error: 'Branch not found' });
          break;
        }
        const { tab, reopened } = await activateOrReopenTab(
          branch.tabId,
          branch.tabUrl || PLATFORM_URLS[branch.targetPlatform] || PLATFORM_URLS.chatgpt,
          settings.preferredWindowId
        );
        let branchUpdated = false;
        if (reopened || branch.tabId !== tab.id) {
          branch.tabId = tab.id;
          branch.tabUrl = tab.url || branch.tabUrl;
          branch.tabTitle = tab.title || branch.tabTitle;
          branchUpdated = true;
        }
        let finalPrompt = questionText;
        if (currentContext && branch.lastSyncedContext) {
          const delta = computeDeltaContext(branch.lastSyncedContext, currentContext);
          if (delta) {
            finalPrompt = `[New Context]:\n${delta}\n\n${questionText}`;
            branch.lastSyncedContext = currentContext;
            branchUpdated = true;
          }
        } else if (currentContext && !branch.lastSyncedContext) {
          branch.lastSyncedContext = currentContext;
          branchUpdated = true;
        }
        if (branchUpdated) {
          await saveBranches(branches);
        }
        if (!reopened) {
          await new Promise((r) => setTimeout(r, 200));
        }
        await sendInjectPrompt(tab.id, finalPrompt, Boolean(autoSend));
        sendResponse({ ok: true, branch });
        break;
      }

      case 'SWITCH_TO_BRANCH_TAB': {
        const { branchId } = message;
        const { branches, settings } = await getStorage();
        const branch = branches.find((b) => b.id === branchId);
        if (!branch) {
          sendResponse({ ok: false, error: 'Branch not found' });
          break;
        }
        const { tab, reopened } = await activateOrReopenTab(
          branch.tabId,
          branch.tabUrl || PLATFORM_URLS[branch.targetPlatform] || PLATFORM_URLS.chatgpt,
          settings.preferredWindowId
        );
        if (reopened || branch.tabId !== tab.id) {
          branch.tabId = tab.id;
          branch.tabUrl = tab.url || branch.tabUrl;
          branch.tabTitle = tab.title || branch.tabTitle;
          await saveBranches(branches);
        }
        sendResponse({ ok: true, branch });
        break;
      }

      case 'GET_BRANCHES_FOR_URL': {
        const { branches, settings } = await getStorage();
        const url = message.url || (sender.tab ? sender.tab.url : '');
        const matching = branches.filter((b) => b.parentUrl === url);
        sendResponse({ ok: true, branches: matching, settings });
        break;
      }

      case 'GET_ALL_BRANCHES': {
        const { branches, settings } = await getStorage();
        const openTabs = await chrome.tabs.query({});
        const openTabIds = new Set(openTabs.map((t) => t.id));
        const enriched = branches.map((b) => ({
          ...b,
          isTabOpen: openTabIds.has(b.tabId)
        }));
        sendResponse({ ok: true, branches: enriched, settings });
        break;
      }

      case 'DELETE_BRANCH': {
        const { branches } = await getStorage();
        const filtered = branches.filter((b) => b.id !== message.branchId);
        await saveBranches(filtered);
        sendResponse({ ok: true });
        break;
      }

      case 'GET_WINDOWS': {
        const t = (k, s) => chrome.i18n.getMessage(k, s) || k;
        const windows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
        const list = windows.map((w, idx) => {
          const activeTab = (w.tabs || []).find((tab) => tab.active);
          const sampleTitle = activeTab && activeTab.title ? activeTab.title.slice(0, 22) : '';
          const winName = t('spWindowItem', [String(idx + 1)]);
          const curStr = w.focused ? t('spWindowCurrent') : '';
          const tabsStr = t('spWindowTabs', [String((w.tabs || []).length)]);
          return {
            id: w.id,
            focused: w.focused,
            tabCount: (w.tabs || []).length,
            label: `${winName}${curStr} · ${tabsStr}${sampleTitle ? ` · ${sampleTitle}` : ''}`
          };
        });
        sendResponse({ ok: true, windows: list });
        break;
      }

      case 'GET_SETTINGS': {
        const { settings } = await getStorage();
        sendResponse({ ok: true, settings });
        break;
      }

      case 'UPDATE_SETTINGS': {
        const { settings } = await getStorage();
        const nextSettings = { ...settings, ...(message.settings || {}) };
        await chrome.storage.local.set({ settings: nextSettings });
        sendResponse({ ok: true, settings: nextSettings });
        break;
      }

      default:
        sendResponse({ ok: false, error: 'Unknown message type' });
    }
  })();
  return true; // Keep channel open for async response
});
