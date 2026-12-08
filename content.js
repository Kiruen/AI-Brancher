// AI-Brancher Content Script

(() => {
  const Adapters = window.AIBrancherAdapters;
  if (!Adapters) return;

  const t = (k, s) => (chrome.i18n && chrome.i18n.getMessage(k, s)) || k;

  let floatingBtn = null;
  let activeModal = null;
  let lastSelectionText = '';
  let lastSelectionRange = null;

  let pageBranches = [];
  let settings = { showSideCardsByDefault: true };
  const openCardIds = new Set();
  const collapsedCardIds = new Set();
  const customCardPositions = new Map();
  let cardSizes = {};
  let connectorSvg = null;
  const cardElements = new Map();

  function isOwnElement(node) {
    if (!node) return false;
    const el = node.nodeType === 1 ? node : node.parentElement;
    return !!(
      el &&
      el.closest('.aib-floating-btn, .aib-modal-backdrop, .aib-side-card, .aib-connector-svg, .aib-context-menu')
    );
  }

  function removeFloatingBtn() {
    if (floatingBtn) {
      floatingBtn.remove();
      floatingBtn = null;
    }
  }

  function showFloatingBtn(rect) {
    removeFloatingBtn();
    floatingBtn = document.createElement('button');
    floatingBtn.className = 'aib-floating-btn';
    floatingBtn.innerHTML = `<span>🌿</span><span>Branch</span>`;
    const top = Math.max(8, rect.top - 40);
    const left = Math.min(window.innerWidth - 110, Math.max(8, rect.left + rect.width / 2 - 44));
    floatingBtn.style.top = `${top}px`;
    floatingBtn.style.left = `${left}px`;
    floatingBtn.style.opacity = String((settings.branchBtnOpacity ?? 100) / 100);

    floatingBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    floatingBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      removeFloatingBtn();
      openBranchModal(lastSelectionText, lastSelectionRange);
    });

    document.body.appendChild(floatingBtn);
  }

  document.addEventListener('mouseup', (e) => {
    if (isOwnElement(e.target)) return;
    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        removeFloatingBtn();
        return;
      }
      const text = sel.toString().trim();
      if (!text || text.length < 2) {
        removeFloatingBtn();
        return;
      }
      const range = sel.getRangeAt(0);
      if (isOwnElement(range.commonAncestorContainer)) return;

      lastSelectionText = text;
      lastSelectionRange = range.cloneRange();
      const rect = range.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        showFloatingBtn(rect);
      }
    }, 15);
  });

  document.addEventListener('mousedown', (e) => {
    if (floatingBtn && !floatingBtn.contains(e.target)) {
      removeFloatingBtn();
    }
  });

  async function openBranchModal(selectedText, selectionRange) {
    if (activeModal) activeModal.remove();

    const [tabsResp, winsResp] = await Promise.all([
      chrome.runtime.sendMessage({ type: 'GET_AI_TABS' }).catch(() => ({ tabs: [] })),
      chrome.runtime.sendMessage({ type: 'GET_WINDOWS' }).catch(() => ({ windows: [] }))
    ]);
    const openAiTabs = (tabsResp && tabsResp.tabs ? tabsResp.tabs : []).filter((t) => !t.isCurrent);
    const openWindows = winsResp && winsResp.windows ? winsResp.windows : [];

    const targets = [
      {
        key: 'new-gemini',
        targetType: 'new',
        targetPlatform: 'gemini',
        label: t('newGemini'),
        badge: 'Gemini',
        badgeClass: 'aib-badge-gemini'
      },
      {
        key: 'new-chatgpt',
        targetType: 'new',
        targetPlatform: 'chatgpt',
        label: t('newChatgpt'),
        badge: 'ChatGPT',
        badgeClass: 'aib-badge-chatgpt'
      },
      ...openAiTabs.map((t) => ({
        key: `tab-${t.id}`,
        targetType: 'existing-tab',
        targetPlatform: t.platform,
        targetTabId: t.id,
        targetTabUrl: t.url,
        label: t.title || t.url,
        badge: t.platform === 'gemini' ? 'Gemini Tab' : 'ChatGPT Tab',
        badgeClass: t.platform === 'gemini' ? 'aib-badge-gemini' : 'aib-badge-chatgpt'
      }))
    ];

    let selectedTarget = targets[0];

    const backdrop = document.createElement('div');
    backdrop.className = 'aib-modal-backdrop';
    activeModal = backdrop;

    const modal = document.createElement('div');
    modal.className = 'aib-modal';
    modal.innerHTML = `
      <div class="aib-modal-header">
        <div class="aib-modal-title"><span>🌿</span><span>${t('modalTitle')}</span></div>
        <button class="aib-modal-close" title="${t('close')}">×</button>
      </div>
      <div class="aib-quote-box"></div>
      <div>
        <label class="aib-field-label">${t('askLabel')}</label>
        <textarea class="aib-textarea" placeholder="${t('askPlaceholder')}"></textarea>
      </div>
      <div>
        <label class="aib-field-label">${t('targetLabel')}</label>
        <div class="aib-target-list"></div>
      </div>
      <div class="aib-window-row">
        <label class="aib-field-label">${t('spTargetWindow')}</label>
        <select class="aib-window-select">
          <option value="">${t('spWindowAuto')}</option>
        </select>
      </div>
      <div class="aib-modal-actions">
        <button class="aib-btn-secondary" data-action="cancel">${t('cancel')}</button>
        <button class="aib-btn-primary" data-action="submit">${t('submitTarget')}</button>
      </div>
    `;

    modal.querySelector('.aib-quote-box').textContent = selectedText;
    const textarea = modal.querySelector('.aib-textarea');
    const targetListEl = modal.querySelector('.aib-target-list');
    const windowRow = modal.querySelector('.aib-window-row');
    const windowSelect = modal.querySelector('.aib-window-select');

    openWindows.forEach((w) => {
      const opt = document.createElement('option');
      opt.value = String(w.id);
      opt.textContent = w.label;
      windowSelect.appendChild(opt);
    });
    if (settings.preferredWindowId) {
      windowSelect.value = String(settings.preferredWindowId);
    }

    function renderTargets() {
      targetListEl.innerHTML = '';
      windowRow.style.display = selectedTarget.targetType === 'new' ? 'flex' : 'none';
      targets.forEach((t) => {
        const item = document.createElement('div');
        item.className = `aib-target-item ${selectedTarget.key === t.key ? 'selected' : ''}`;
        item.innerHTML = `
          <span class="aib-target-badge ${t.badgeClass}">${t.badge}</span>
          <span class="aib-target-title"></span>
        `;
        item.querySelector('.aib-target-title').textContent = t.label;
        item.addEventListener('click', () => {
          selectedTarget = t;
          renderTargets();
        });
        targetListEl.appendChild(item);
      });
    }
    renderTargets();

    let cancelled = false;
    const closeModal = () => {
      cancelled = true;
      backdrop.remove();
      activeModal = null;
    };

    modal.querySelector('.aib-modal-close').addEventListener('click', closeModal);
    modal.querySelector('[data-action="cancel"]').addEventListener('click', closeModal);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });

    modal.querySelector('[data-action="submit"]').addEventListener('click', async () => {
      const submitBtn = modal.querySelector('[data-action="submit"]');
      submitBtn.disabled = true;
      submitBtn.textContent = t('submitting');

      const askText = textarea.value.trim();
      const fullContext = Adapters.getFullContext();

      const resp = await chrome.runtime.sendMessage({
        type: 'BRANCH_CREATE',
        payload: {
          parentUrl: location.href,
          parentTitle: document.title,
          parentPlatform: Adapters.detectPlatform(),
          selectedText,
          fullContext,
          askText,
          targetType: selectedTarget.targetType,
          targetPlatform: selectedTarget.targetPlatform,
          targetTabId: selectedTarget.targetTabId,
          targetTabUrl: selectedTarget.targetTabUrl,
          targetWindowId: windowSelect.value ? Number(windowSelect.value) : null
        }
      }).catch(() => null);

      const wasCancelled = cancelled;
      closeModal();

      if (!wasCancelled && resp && resp.ok && resp.branch) {
        pageBranches.unshift(resp.branch);
        if (selectionRange) {
          wrapRangeWithHighlight(selectionRange, resp.branch);
        } else {
          highlightTextInPage(resp.branch);
        }
        if (settings.showSideCardsByDefault) {
          openCardIds.add(resp.branch.id);
        }
        renderSideCards();
      }
    });

    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
    textarea.focus();
  }

  function wrapRangeWithHighlight(range, branch) {
    try {
      const span = document.createElement('span');
      span.className = 'aib-highlight';
      span.dataset.branchId = branch.id;
      span.dataset.platform = branch.targetPlatform || 'chatgpt';
      span.title = `Branch: ${branch.tabTitle || branch.targetPlatform}`;
      const contents = range.extractContents();
      span.appendChild(contents);
      range.insertNode(span);
      attachHighlightClick(span, branch.id);
    } catch (_) {
      highlightTextInPage(branch);
    }
  }

  let activeContextMenu = null;

  function closeContextMenu() {
    if (activeContextMenu) {
      activeContextMenu.remove();
      activeContextMenu = null;
    }
  }

  document.addEventListener('mousedown', (e) => {
    if (activeContextMenu && !activeContextMenu.contains(e.target)) {
      closeContextMenu();
    }
  });

  function showHighlightContextMenu(x, y, branchId) {
    closeContextMenu();
    const branch = pageBranches.find((b) => b.id === branchId);
    if (!branch) return;

    const menu = document.createElement('div');
    menu.className = 'aib-context-menu';
    menu.style.left = `${Math.min(x, window.innerWidth - 210)}px`;
    menu.style.top = `${Math.min(y, window.innerHeight - 210)}px`;

    const isCardOpen = openCardIds.has(branchId);
    menu.innerHTML = `
      <button class="aib-ctx-item" data-act="rebranch">${t('ctxRebranch')}</button>
      <button class="aib-ctx-item" data-act="jump">${t('ctxJump')}</button>
      <button class="aib-ctx-item" data-act="copy">${t('ctxCopy')}</button>
      <button class="aib-ctx-item" data-act="toggle-card">${isCardOpen ? t('ctxHideCard') : t('ctxShowCard')}</button>
      <div class="aib-ctx-sep"></div>
      <button class="aib-ctx-item danger" data-act="delete">${t('ctxDelete')}</button>
    `;

    menu.querySelector('[data-act="rebranch"]').addEventListener('click', () => {
      closeContextMenu();
      openBranchModal(branch.selectedText || '', null);
    });

    menu.querySelector('[data-act="jump"]').addEventListener('click', () => {
      closeContextMenu();
      chrome.runtime.sendMessage({ type: 'SWITCH_TO_BRANCH_TAB', branchId: branch.id });
    });

    menu.querySelector('[data-act="copy"]').addEventListener('click', async () => {
      closeContextMenu();
      const fullContext = Adapters.getFullContext();
      const parts = [];
      if (fullContext && fullContext.trim()) parts.push(fullContext.trim());
      if (branch.selectedText && branch.selectedText.trim()) parts.push(branch.selectedText.trim());
      const payload = parts.join('\n\n');
      if (payload) await navigator.clipboard.writeText(payload).catch(() => {});
    });

    menu.querySelector('[data-act="toggle-card"]').addEventListener('click', () => {
      closeContextMenu();
      if (openCardIds.has(branchId)) openCardIds.delete(branchId);
      else {
        openCardIds.add(branchId);
        collapsedCardIds.delete(branchId);
      }
      renderSideCards();
    });

    menu.querySelector('[data-act="delete"]').addEventListener('click', async () => {
      closeContextMenu();
      await chrome.runtime.sendMessage({ type: 'DELETE_BRANCH', branchId: branch.id });
      openCardIds.delete(branch.id);
      pageBranches = pageBranches.filter((b) => b.id !== branch.id);
      const hl = document.querySelector(`.aib-highlight[data-branch-id="${branch.id}"]`);
      if (hl) {
        const parent = hl.parentNode;
        while (hl.firstChild) parent.insertBefore(hl.firstChild, hl);
        parent.removeChild(hl);
      }
      renderSideCards();
    });

    document.body.appendChild(menu);
    activeContextMenu = menu;
  }

  function attachHighlightClick(span, branchId) {
    span.addEventListener('click', (e) => {
      e.stopPropagation();
      closeContextMenu();
      if (openCardIds.has(branchId)) {
        openCardIds.delete(branchId);
      } else {
        openCardIds.add(branchId);
        collapsedCardIds.delete(branchId);
      }
      renderSideCards();
    });

    span.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showHighlightContextMenu(e.clientX, e.clientY, branchId);
    });
  }

  function highlightTextInPage(branch) {
    if (!branch || !branch.selectedText) return;
    if (document.querySelector(`.aib-highlight[data-branch-id="${branch.id}"]`)) return;

    const target = branch.selectedText.trim();
    if (target.length < 2) return;
    // Match first line or up to 80 chars for reliable DOM text node matching
    const searchStr = target.split('\n')[0].trim().slice(0, 80);
    if (!searchStr) return;

    const root = document.querySelector('main') || document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (isOwnElement(node)) return NodeFilter.FILTER_REJECT;
        if (node.parentElement && node.parentElement.closest('.aib-highlight')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let node;
    while ((node = walker.nextNode())) {
      const idx = node.nodeValue.indexOf(searchStr);
      if (idx !== -1) {
        try {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, Math.min(node.nodeValue.length, idx + searchStr.length));
          wrapRangeWithHighlight(range, branch);
          break;
        } catch (_) {}
      }
    }
  }

  function ensureConnectorSvg() {
    if (!connectorSvg) {
      connectorSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      connectorSvg.setAttribute('class', 'aib-connector-svg');
      document.body.appendChild(connectorSvg);
    }
    return connectorSvg;
  }

  function computeConnectorPoints(hlRect, cardRect) {
    const hlCenterY = hlRect.top + hlRect.height / 2;
    const cardAnchorY = cardRect.top + 18;
    if (cardRect.right <= hlRect.left) {
      // Card is to the left of highlight
      return { x1: hlRect.left - 4, y1: hlCenterY, x2: cardRect.right, y2: cardAnchorY };
    }
    if (cardRect.left >= hlRect.right) {
      // Card is to the right of highlight
      return { x1: hlRect.right + 4, y1: hlCenterY, x2: cardRect.left, y2: cardAnchorY };
    }
    // Horizontally overlapping: connect center-to-center vertically
    const hlCenterX = hlRect.left + hlRect.width / 2;
    const cardCenterX = cardRect.left + cardRect.width / 2;
    if (cardRect.top >= hlRect.bottom) {
      return { x1: hlCenterX, y1: hlRect.bottom + 2, x2: cardCenterX, y2: cardRect.top };
    }
    return { x1: hlCenterX, y1: hlRect.top - 2, x2: cardCenterX, y2: cardRect.bottom };
  }

  function findHighlightForBranch(branch) {
    let hl = document.querySelector(`.aib-highlight[data-branch-id="${branch.id}"]`);
    if (!hl && branch.selectedText) {
      const probe = branch.selectedText.trim().slice(0, 20);
      if (probe) {
        hl = Array.from(document.querySelectorAll('.aib-highlight')).find((el) =>
          (el.textContent || '').includes(probe)
        );
      }
    }
    return hl || null;
  }

  function renderSideCards() {
    // Clear existing cards
    cardElements.forEach((el) => el.remove());
    cardElements.clear();
    const svg = ensureConnectorSvg();
    svg.innerHTML = '';

    const visibleBranches = pageBranches.filter((b) => openCardIds.has(b.id));
    if (visibleBranches.length === 0) return;

    // Sort by vertical position of their highlight on screen
    const positioned = visibleBranches
      .map((b) => {
        const hl = findHighlightForBranch(b);
        const rect = hl ? hl.getBoundingClientRect() : null;
        return { branch: b, hl, rect, desiredTop: rect ? Math.max(70, rect.top - 10) : 90 };
      })
      .sort((a, b) => a.desiredTop - b.desiredTop);

    let nextMinTop = 70;

    positioned.forEach(({ branch, rect, desiredTop }) => {
      const customPos = customCardPositions.get(branch.id);
      const cardTop = customPos ? Math.min(customPos.top, Math.max(8, window.innerHeight - 120)) : Math.max(desiredTop, nextMinTop);
      const isCollapsed = collapsedCardIds.has(branch.id);

      const card = document.createElement('div');
      card.className = 'aib-side-card';
      card.dataset.platform = branch.targetPlatform || 'chatgpt';
      card.style.top = `${cardTop}px`;
      if (customPos) {
        const clampedLeft = Math.min(customPos.left, Math.max(8, window.innerWidth - 288));
        card.style.left = `${clampedLeft}px`;
        card.style.right = 'auto';
      }
      const savedSize = cardSizes[branch.id];
      if (!isCollapsed && savedSize) {
        if (savedSize.width) card.style.width = `${savedSize.width}px`;
        if (savedSize.height) card.style.height = `${savedSize.height}px`;
      }

      const platformLabel = branch.targetPlatform === 'gemini' ? 'Gemini' : 'ChatGPT';
      const titleText = branch.tabTitle || `${platformLabel} 分支`;

      card.innerHTML = `
        <div class="aib-side-card-header">
          <span class="aib-side-card-title" title="${titleText.replace(/"/g, '&quot;')}">🌿 ${titleText}</span>
          <div class="aib-side-card-btns">
            <button class="aib-icon-btn" data-act="copy" title="${t('copyTitle')}">📋</button>
            <button class="aib-icon-btn" data-act="locate" title="${t('locateTitle')}">⌖</button>
            <button class="aib-icon-btn" data-act="jump" title="${t('jumpTitle')}">↗</button>
            <button class="aib-icon-btn" data-act="toggle" title="${isCollapsed ? t('expandTitle') : t('collapseTitle')}">${isCollapsed ? '+' : '−'}</button>
            <button class="aib-icon-btn" data-act="close" title="${t('hideCardTitle')}">×</button>
          </div>
        </div>
        ${
          isCollapsed
            ? ''
            : `
        <div class="aib-side-card-body">
          <div class="aib-side-card-meta">${t('targetMeta', [platformLabel, new Date(branch.createdAt).toLocaleTimeString()])}</div>
          ${branch.selectedText ? `<div class="aib-side-card-quote"></div>` : ''}
          ${branch.askText ? `<div class="aib-side-card-ask"></div>` : ''}
          <div class="aib-append-row">
            <input class="aib-append-input" type="text" placeholder="${t('appendPlaceholder')}" />
            <button class="aib-append-send">${t('send')}</button>
          </div>
        </div>
        <div class="aib-resize-handle aib-resize-handle-bl" title="${t('resizeTitle')}"></div>
        <div class="aib-resize-handle aib-resize-handle-br" title="${t('resizeTitle')}"></div>`
        }
      `;

      if (!isCollapsed && branch.selectedText) {
        const quoteEl = card.querySelector('.aib-side-card-quote');
        quoteEl.textContent = branch.selectedText;
        quoteEl.title = branch.selectedText;
      }
      if (!isCollapsed && branch.askText) {
        card.querySelector('.aib-side-card-ask').textContent = branch.askText;
      }

      const copyBtn = card.querySelector('[data-act="copy"]');
      copyBtn.addEventListener('click', async () => {
        const fullContext = Adapters.getFullContext();
        const parts = [];
        if (fullContext && fullContext.trim()) parts.push(fullContext.trim());
        if (branch.selectedText && branch.selectedText.trim()) parts.push(branch.selectedText.trim());
        const payload = parts.join('\n\n');
        if (!payload) return;
        try {
          await navigator.clipboard.writeText(payload);
          copyBtn.textContent = '✓';
          setTimeout(() => {
            copyBtn.textContent = '📋';
          }, 1200);
        } catch (_) {}
      });

      card.querySelector('[data-act="locate"]').addEventListener('click', () => {
        const hl = findHighlightForBranch(branch);
        if (hl) {
          hl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          hl.classList.remove('aib-highlight-flash');
          void hl.offsetWidth;
          hl.classList.add('aib-highlight-flash');
          setTimeout(() => hl.classList.remove('aib-highlight-flash'), 1600);
        }
      });

      card.querySelector('[data-act="jump"]').addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'SWITCH_TO_BRANCH_TAB', branchId: branch.id });
      });

      card.querySelector('[data-act="toggle"]').addEventListener('click', () => {
        if (collapsedCardIds.has(branch.id)) collapsedCardIds.delete(branch.id);
        else collapsedCardIds.add(branch.id);
        renderSideCards();
      });

      card.querySelector('[data-act="close"]').addEventListener('click', () => {
        openCardIds.delete(branch.id);
        renderSideCards();
      });

      if (!isCollapsed) {
        const input = card.querySelector('.aib-append-input');
        const sendBtn = card.querySelector('.aib-append-send');
        const doAppend = async (autoSend = false) => {
          const q = input.value.trim();
          if (!q) return;
          input.value = '';
          await chrome.runtime.sendMessage({
            type: 'APPEND_TO_BRANCH',
            branchId: branch.id,
            questionText: q,
            currentContext: Adapters.getFullContext(),
            autoSend
          });
        };
        sendBtn.addEventListener('click', () => doAppend(false));
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            doAppend(e.ctrlKey || e.metaKey);
          }
        });

        const bindCornerResize = (selector, isLeft) => {
          const handle = card.querySelector(selector);
          if (!handle) return;
          handle.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const startRect = card.getBoundingClientRect();
            const startX = e.clientX;
            const startY = e.clientY;

            const onResizeMove = (moveEvt) => {
              const dx = moveEvt.clientX - startX;
              const dy = moveEvt.clientY - startY;
              const rawW = isLeft ? startRect.width - dx : startRect.width + dx;
              const nextW = Math.min(600, Math.max(140, rawW));
              const nextH = Math.min(500, Math.max(76, startRect.height + dy));
              card.style.width = `${nextW}px`;
              card.style.height = `${nextH}px`;
              if (isLeft) {
                const nextLeft = Math.max(8, startRect.right - nextW);
                card.style.left = `${nextLeft}px`;
                card.style.right = 'auto';
                customCardPositions.set(branch.id, { left: nextLeft, top: startRect.top });
              }
              cardSizes[branch.id] = { width: Math.round(nextW), height: Math.round(nextH) };
              if (line && rect && rect.width > 0) {
                const pts = computeConnectorPoints(rect, card.getBoundingClientRect());
                line.setAttribute('x1', String(pts.x1));
                line.setAttribute('y1', String(pts.y1));
                line.setAttribute('x2', String(pts.x2));
                line.setAttribute('y2', String(pts.y2));
              }
            };

            const onResizeUp = () => {
              document.removeEventListener('mousemove', onResizeMove);
              document.removeEventListener('mouseup', onResizeUp);
              chrome.storage.local.set({ cardSizes });
              renderSideCards();
            };

            document.addEventListener('mousemove', onResizeMove);
            document.addEventListener('mouseup', onResizeUp);
          });
        };

        bindCornerResize('.aib-resize-handle-br', false);
        bindCornerResize('.aib-resize-handle-bl', true);
      }

      document.body.appendChild(card);
      cardElements.set(branch.id, card);

      const header = card.querySelector('.aib-side-card-header');
      header.addEventListener('mousedown', (e) => {
        if (e.target.closest('.aib-icon-btn')) return;
        e.preventDefault();
        const startRect = card.getBoundingClientRect();
        const offsetX = e.clientX - startRect.left;
        const offsetY = e.clientY - startRect.top;
        card.style.transition = 'none';

        const onMouseMove = (moveEvt) => {
          const maxLeft = Math.max(8, window.innerWidth - startRect.width - 8);
          const maxTop = Math.max(8, window.innerHeight - startRect.height - 8);
          const nextLeft = Math.min(maxLeft, Math.max(8, moveEvt.clientX - offsetX));
          const nextTop = Math.min(maxTop, Math.max(8, moveEvt.clientY - offsetY));
          card.style.left = `${nextLeft}px`;
          card.style.right = 'auto';
          card.style.top = `${nextTop}px`;
          customCardPositions.set(branch.id, { left: nextLeft, top: nextTop });
          if (line && rect && rect.width > 0) {
            const pts = computeConnectorPoints(rect, card.getBoundingClientRect());
            line.setAttribute('x1', String(pts.x1));
            line.setAttribute('y1', String(pts.y1));
            line.setAttribute('x2', String(pts.x2));
            line.setAttribute('y2', String(pts.y2));
          }
        };

        const onMouseUp = () => {
          document.removeEventListener('mousemove', onMouseMove);
          document.removeEventListener('mouseup', onMouseUp);
          renderSideCards();
        };

        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
      });

      const cardRect = card.getBoundingClientRect();
      if (!customPos) {
        nextMinTop = cardTop + cardRect.height + 12;
      }

      // Draw dashed connector line from highlight to card
      let line = null;
      if (rect && rect.width > 0) {
        const pts = computeConnectorPoints(rect, cardRect);
        line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('class', 'aib-connector-line');
        line.setAttribute('x1', String(pts.x1));
        line.setAttribute('y1', String(pts.y1));
        line.setAttribute('x2', String(pts.x2));
        line.setAttribute('y2', String(pts.y2));
        line.setAttribute('stroke', branch.targetPlatform === 'gemini' ? '#14b8a6' : '#3b82f6');
        line.setAttribute('stroke-width', '2');
        line.setAttribute('stroke-dasharray', '5,4');
        svg.appendChild(line);

        const setLineActive = (active) => line.classList.toggle('active', active);
        card.addEventListener('mouseenter', () => setLineActive(true));
        card.addEventListener('mouseleave', () => setLineActive(false));
        const hlEl = document.querySelector(`.aib-highlight[data-branch-id="${branch.id}"]`);
        if (hlEl) {
          hlEl.addEventListener('mouseenter', () => setLineActive(true));
          hlEl.addEventListener('mouseleave', () => setLineActive(false));
        }
      }
    });
  }

  async function loadPageBranches() {
    const stored = await chrome.storage.local.get(['cardSizes']).catch(() => ({}));
    cardSizes = stored.cardSizes || {};
    const resp = await chrome.runtime
      .sendMessage({ type: 'GET_BRANCHES_FOR_URL', url: location.href })
      .catch(() => null);
    if (!resp || !resp.ok) return;

    pageBranches = resp.branches || [];
    settings = resp.settings || { showSideCardsByDefault: true };

    pageBranches.forEach((b) => {
      highlightTextInPage(b);
      if (settings.showSideCardsByDefault) {
        openCardIds.add(b.id);
      }
    });
    renderSideCards();
  }

  // Listen for prompt injection from background
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'INJECT_PROMPT') {
      Adapters.injectPromptIntoInput(message.text, Boolean(message.autoSend)).then((ok) => {
        sendResponse({ ok });
      });
      return true;
    }
  });

  // React to settings or branch changes from Side Panel
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) {
      settings = changes.settings.newValue || { showSideCardsByDefault: true, branchBtnOpacity: 100 };
      if (floatingBtn) {
        floatingBtn.style.opacity = String((settings.branchBtnOpacity ?? 100) / 100);
      }
      if (settings.showSideCardsByDefault) {
        pageBranches.forEach((b) => openCardIds.add(b.id));
      } else {
        openCardIds.clear();
      }
      renderSideCards();
    }
    if (changes.branches) {
      loadPageBranches();
    }
  });

  document.addEventListener('scroll', () => renderSideCards(), { passive: true, capture: true });
  window.addEventListener('resize', () => renderSideCards(), { passive: true });

  // Initial load & SPA URL change watcher
  let lastUrl = location.href;
  setTimeout(loadPageBranches, 800);
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      openCardIds.clear();
      setTimeout(loadPageBranches, 800);
    } else {
      pageBranches.forEach((b) => highlightTextInPage(b));
    }
  }, 1500);
})();
