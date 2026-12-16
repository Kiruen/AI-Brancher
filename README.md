# AI-Brancher

**English** | [简体中文](README.zh-CN.md)

A Chrome / Edge (Manifest V3) extension for branching out from AI conversations (ChatGPT, Gemini, and extensible to more) without ever losing your place or hijacking your current tab.

## Features

- **Select & Branch**: Highlight any text in ChatGPT or Gemini and click **Branch**.
- **Optional Ask Box**: Leave the question blank to just send context + selection, or add a specific follow-up question.
- **Flexible Targets**:
  - Open a **New Gemini Conversation** (auto-pastes full page context + blank line + selected text, without auto-sending).
  - Open a **New ChatGPT Conversation** (auto-pastes full page context + blank line + selected text, without auto-sending).
  - **Existing AI Tabs**: Enumerates currently open ChatGPT/Gemini tabs, switches to the chosen tab (or reopens it if closed), and pastes the selected text.
- **Never Navigates Current Tab**: Always opens a new tab or switches to an existing tab.
- **Persistent Highlights & Side-Docked Cards**:
  - Keeps colored underlines/highlights on the original page.
  - Displays side-docked floating cards connected by dashed lines, with an inline **继续追问...** (follow-up) input box.
- **Side Panel Manager**:
  - Lists all branches and their tab status (open / closed, click to jump or reopen).
  - Includes a toggle switch to control whether page side-cards are shown by default.

## Installation (Developer Mode)

1. Open `chrome://extensions/` (or `edge://extensions/`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `AI-Brancher` folder.
