// AI-Brancher Platform Adapters
// Handles context extraction and reliable rich-text input injection for ChatGPT & Gemini.

window.AIBrancherAdapters = (() => {
  function detectPlatform(url = location.href) {
    if (url.includes('gemini.google.com')) return 'gemini';
    if (url.includes('chatgpt.com') || url.includes('chat.openai.com')) return 'chatgpt';
    return 'unknown';
  }

  function compactText(str = '') {
    return str
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function getFullContext() {
    const platform = detectPlatform();
    const lines = [];

    if (platform === 'chatgpt') {
      const turns = document.querySelectorAll('[data-message-author-role]');
      if (turns.length > 0) {
        turns.forEach((el) => {
          const role = el.getAttribute('data-message-author-role') === 'user' ? 'User' : 'Assistant';
          const text = compactText(el.innerText || '');
          if (text) lines.push(`[${role}]: ${text}`);
        });
      }
    } else if (platform === 'gemini') {
      const all = Array.from(document.querySelectorAll('user-query, model-response'));
      if (all.length > 0) {
        all.forEach((el) => {
          const isUser = el.tagName.toLowerCase() === 'user-query';
          const text = compactText(el.innerText || '');
          if (text) lines.push(`[${isUser ? 'User' : 'Assistant'}]: ${text}`);
        });
      }
    }

    if (lines.length === 0) {
      const main = document.querySelector('main') || document.body;
      return compactText(main.innerText || '');
    }
    return lines.join(' \n ');
  }

  function findInputElement(platform) {
    if (platform === 'chatgpt') {
      return (
        document.querySelector('#prompt-textarea') ||
        document.querySelector('div[contenteditable="true"][id="prompt-textarea"]') ||
        document.querySelector('textarea[data-id="root"]') ||
        document.querySelector('form div[contenteditable="true"]')
      );
    }
    if (platform === 'gemini') {
      return (
        document.querySelector('rich-textarea .ql-editor[contenteditable="true"]') ||
        document.querySelector('.ql-editor[contenteditable="true"]') ||
        document.querySelector('div[contenteditable="true"][role="textbox"]')
      );
    }
    return document.querySelector('div[contenteditable="true"], textarea');
  }

  function setNativeTextareaValue(textarea, value) {
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(textarea, value);
    } else {
      textarea.value = value;
    }
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function insertIntoContentEditable(el, text) {
    el.focus();

    const beforeText = (el.innerText || '').trim();
    const toInsert = beforeText ? `\n\n${text}` : text;

    // Move caret to end before inserting
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (_) {}

    // 1. For short text (< 500 chars), execCommand('insertText') is instant & native
    if (toInsert.length < 500) {
      try {
        document.execCommand('insertText', false, toInsert);
        const probe = text.slice(0, Math.min(20, text.length));
        if ((el.innerText || '').includes(probe)) {
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }
      } catch (_) {}
    }

    // 2. For long context (or fallback): keep minimal <p> blocks (1 per paragraph) so Quill/ProseMirror never freezes
    const combined = beforeText ? `${beforeText}\n\n${text}` : text;
    const blocks = combined.split(/\n{2,}/);
    const frag = document.createDocumentFragment();
    blocks.forEach((block, idx) => {
      const p = document.createElement('p');
      p.textContent = compactText(block);
      frag.appendChild(p);
      if (idx < blocks.length - 1) {
        const emptyP = document.createElement('p');
        emptyP.appendChild(document.createElement('br'));
        frag.appendChild(emptyP);
      }
    });
    el.innerHTML = '';
    el.appendChild(frag);

    // Move caret to end
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (_) {}

    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function clickSendButton(platform) {
    let btn = null;
    if (platform === 'chatgpt') {
      btn =
        document.querySelector('button[data-testid="send-button"]') ||
        document.querySelector('button[aria-label*="Send"]');
    } else if (platform === 'gemini') {
      btn =
        document.querySelector('button.send-button') ||
        document.querySelector('button[aria-label*="Send"]') ||
        document.querySelector('button[aria-label*="发送"]');
    }
    if (btn && !btn.disabled) {
      btn.click();
      return true;
    }
    return false;
  }

  async function injectPromptIntoInput(text, autoSend = false) {
    const platform = detectPlatform();
    const maxWaitMs = 15000;
    const start = Date.now();

    while (Date.now() - start < maxWaitMs) {
      const el = findInputElement(platform);
      if (el) {
        let ok = false;
        if (el.tagName === 'TEXTAREA') {
          el.focus();
          const existing = el.value ? el.value.trim() : '';
          const nextVal = existing ? `${existing}\n\n${text}` : text;
          setNativeTextareaValue(el, nextVal);
          ok = true;
        } else {
          ok = insertIntoContentEditable(el, text);
        }
        if (ok && autoSend) {
          await new Promise((r) => setTimeout(r, 150));
          clickSendButton(platform);
        }
        return ok;
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    return false;
  }

  return {
    detectPlatform,
    getFullContext,
    injectPromptIntoInput
  };
})();
