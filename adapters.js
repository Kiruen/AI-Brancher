// AI-Brancher Platform Adapters
// Handles context extraction and reliable rich-text input injection for ChatGPT & Gemini.

window.AIBrancherAdapters = (() => {
  function detectPlatform(url = location.href) {
    if (url.includes('gemini.google.com')) return 'gemini';
    if (url.includes('chatgpt.com') || url.includes('chat.openai.com')) return 'chatgpt';
    return 'unknown';
  }

  function getFullContext() {
    const platform = detectPlatform();
    const lines = [];

    if (platform === 'chatgpt') {
      const turns = document.querySelectorAll('[data-message-author-role]');
      if (turns.length > 0) {
        turns.forEach((el) => {
          const role = el.getAttribute('data-message-author-role') === 'user' ? 'User' : 'Assistant';
          const text = (el.innerText || '').trim();
          if (text) lines.push(`[${role}]:\n${text}`);
        });
      }
    } else if (platform === 'gemini') {
      const queries = document.querySelectorAll('user-query, .user-query-container, [data-test-id="user-query"]');
      const responses = document.querySelectorAll('model-response, .model-response-container, message-content');
      if (queries.length > 0 || responses.length > 0) {
        const all = Array.from(
          document.querySelectorAll('user-query, model-response')
        );
        if (all.length > 0) {
          all.forEach((el) => {
            const isUser = el.tagName.toLowerCase() === 'user-query';
            const text = (el.innerText || '').trim();
            if (text) lines.push(`[${isUser ? 'User' : 'Assistant'}]:\n${text}`);
          });
        }
      }
    }

    if (lines.length === 0) {
      const main = document.querySelector('main') || document.body;
      return (main.innerText || '').trim().slice(0, 12000);
    }
    return lines.join('\n\n---\n\n');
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

    // Try simulated paste first (works great with ProseMirror & Quill)
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt
      });
      const notCancelled = el.dispatchEvent(pasteEvent);
      // Check if editor actually received the text
      if (el.innerText && el.innerText.trim().length > 0) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      }
      if (!notCancelled) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      }
    } catch (_) {
      // Fallback below
    }

    // Fallback: build <p> paragraphs directly for ProseMirror / Quill
    const existing = (el.innerText || '').trim();
    const combined = existing ? `${existing}\n\n${text}` : text;
    const lines = combined.split('\n');
    el.innerHTML = '';
    for (const line of lines) {
      const p = document.createElement('p');
      if (line.length === 0) {
        p.appendChild(document.createElement('br'));
      } else {
        p.textContent = line;
      }
      el.appendChild(p);
    }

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

  async function injectPromptIntoInput(text) {
    const platform = detectPlatform();
    const maxWaitMs = 8000;
    const start = Date.now();

    while (Date.now() - start < maxWaitMs) {
      const el = findInputElement(platform);
      if (el) {
        if (el.tagName === 'TEXTAREA') {
          el.focus();
          const existing = el.value ? el.value.trim() : '';
          const nextVal = existing ? `${existing}\n\n${text}` : text;
          setNativeTextareaValue(el, nextVal);
          return true;
        } else {
          return insertIntoContentEditable(el, text);
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  }

  return {
    detectPlatform,
    getFullContext,
    injectPromptIntoInput
  };
})();
