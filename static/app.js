/**
 * AI Studio & Autonomous System Agent
 * Uses Google Gemini for Agent and Chat modes.
 * Document / File Attachments (+), Tool Execution Terminal Cards, Real-Time SSE Streaming.
 */

// Application State
const state = {
  chats: [],
  currentChatId: null,
  model: "gemini-4-hydrogen-high",
  mode: "agent", // 'agent' or 'chat'
  systemPrompt: "",
  temperature: 0.5,
  maxSteps: 10,
  isUnlimitedSteps: false,
  apiKey: "", // Google Gemini API Key
  gcpProject: "", // Google Cloud Project ID (Vertex AI)
  pendingAttachments: [], // [{ name, size, type, content, is_text }]
  isStreaming: false,
  abortController: null,
  theme: "dark",
  availableTools: [],
};

// DOM Elements
const elements = {
  sidebar: document.getElementById("sidebar"),
  sidebarToggle: document.getElementById("sidebarToggle"),
  newChatBtn: document.getElementById("newChatBtn"),
  chatHistoryList: document.getElementById("chatHistoryList"),
  searchHistory: document.getElementById("searchHistory"),
  apiStatusBadge: document.getElementById("apiStatusBadge"),
  apiStatusText: document.getElementById("apiStatusText"),
  osPill: document.getElementById("osPill"),
  toolsPill: document.getElementById("toolsPill"),
  modeAgentBtn: document.getElementById("modeAgentBtn"),
  modeChatBtn: document.getElementById("modeChatBtn"),
  modelSelector: document.getElementById("modelSelector"),
  viewToolsBtn: document.getElementById("viewToolsBtn"),
  themeToggleBtn: document.getElementById("themeToggleBtn"),
  settingsBtn: document.getElementById("settingsBtn"),
  exportChatBtn: document.getElementById("exportChatBtn"),
  chatViewport: document.getElementById("chatViewport"),
  welcomeScreen: document.getElementById("welcomeScreen"),
  messagesList: document.getElementById("messagesList"),
  agentStepBanner: document.getElementById("agentStepBanner"),
  agentStepText: document.getElementById("agentStepText"),
  chatInputArea: document.getElementById("chatInputArea"),
  attachmentsPreviewContainer: document.getElementById("attachmentsPreviewContainer"),
  attachBtn: document.getElementById("attachBtn"),
  fileAttachmentInput: document.getElementById("fileAttachmentInput"),
  chatInput: document.getElementById("chatInput"),
  sendBtn: document.getElementById("sendBtn"),
  stopBtn: document.getElementById("stopBtn"),
  voiceInputBtn: document.getElementById("voiceInputBtn"),
  inputHintText: document.getElementById("inputHintText"),
  // Tools Modal
  toolsModal: document.getElementById("toolsModal"),
  closeToolsBtn: document.getElementById("closeToolsBtn"),
  closeToolsFooterBtn: document.getElementById("closeToolsFooterBtn"),
  toolsGrid: document.getElementById("toolsGrid"),
  // Settings Modal
  settingsModal: document.getElementById("settingsModal"),
  closeSettingsBtn: document.getElementById("closeSettingsBtn"),
  apiKeyInput: document.getElementById("apiKeyInput"),
  toggleApiKeyVisibility: document.getElementById("toggleApiKeyVisibility"),
  gcpProjectInput: document.getElementById("gcpProjectInput"),
  systemPromptInput: document.getElementById("systemPromptInput"),
  unlimitedStepsCheckbox: document.getElementById("unlimitedStepsCheckbox"),
  maxStepsSlider: document.getElementById("maxStepsSlider"),
  maxStepsValueBadge: document.getElementById("maxStepsValueBadge"),
  temperatureSlider: document.getElementById("temperatureSlider"),
  tempValueBadge: document.getElementById("tempValueBadge"),
  saveSettingsBtn: document.getElementById("saveSettingsBtn"),
  clearDataBtn: document.getElementById("clearDataBtn"),
  toastContainer: document.getElementById("toastContainer"),
};

// Tool icon lookup
const TOOL_ICONS = {
  execute_command: "💻",
  read_file: "📖",
  write_file: "✍️",
  list_directory: "📁",
  search_files: "🔍",
  grep_search: "🔎",
  system_info: "📊",
  manage_processes: "⚡",
  launch_application: "🚀",
  fetch_web_content: "🌐",
};

// Initialize Application
document.addEventListener("DOMContentLoaded", () => {
  loadSettings();
  loadChatsFromLocalStorage();
  setupEventListeners();
  fetchSystemStatus();
  fetchRegisteredTools();

  // Configure marked.js options
  if (window.marked) {
    marked.setOptions({
      highlight: function (code, lang) {
        if (window.hljs && hljs.getLanguage(lang)) {
          return hljs.highlight(code, { language: lang }).value;
        }
        return window.hljs ? hljs.highlightAuto(code).value : code;
      },
      breaks: true,
      gfm: true,
    });
  }

  elements.chatInput.focus();
});

// Setup Event Listeners
function setupEventListeners() {
  // Sidebar Toggle
  elements.sidebarToggle.addEventListener("click", () => {
    elements.sidebar.classList.toggle("collapsed");
  });

  // Mode Selection
  elements.modeAgentBtn.addEventListener("click", () => setMode("agent"));
  elements.modeChatBtn.addEventListener("click", () => setMode("chat"));

  // Model Selection
  elements.modelSelector.addEventListener("change", (e) => {
    state.model = e.target.value;
    updateTemperatureRange();
    saveSettings();
    fetchSystemStatus();
  });

  // Status Badge Click -> Open Settings
  if (elements.apiStatusBadge) {
    elements.apiStatusBadge.style.cursor = "pointer";
    elements.apiStatusBadge.title = "Click to configure API keys";
    elements.apiStatusBadge.addEventListener("click", openSettingsModal);
  }

  // Document Attachment (+) Button
  if (elements.attachBtn && elements.fileAttachmentInput) {
    elements.attachBtn.addEventListener("click", () => {
      elements.fileAttachmentInput.click();
    });

    elements.fileAttachmentInput.addEventListener("change", (e) => {
      handleFilesSelected(e.target.files);
    });
  }

  // Drag and Drop files onto chat area
  const dropTarget = elements.chatInputArea || elements.chatViewport;
  if (dropTarget) {
    ["dragenter", "dragover"].forEach((evt) => {
      dropTarget.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (elements.chatInputArea) elements.chatInputArea.classList.add("drag-over");
      });
    });

    ["dragleave", "drop"].forEach((evt) => {
      dropTarget.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (elements.chatInputArea) elements.chatInputArea.classList.remove("drag-over");
      });
    });

    dropTarget.addEventListener("drop", (e) => {
      const dt = e.dataTransfer;
      if (dt && dt.files && dt.files.length > 0) {
        handleFilesSelected(dt.files);
      }
    });
  }

  // Paste files (e.g. screenshots or copied files)
  elements.chatInput.addEventListener("paste", (e) => {
    if (e.clipboardData && e.clipboardData.files && e.clipboardData.files.length > 0) {
      e.preventDefault();
      handleFilesSelected(e.clipboardData.files);
    }
  });

  // Tools Modal
  elements.viewToolsBtn.addEventListener("click", openToolsModal);
  elements.closeToolsBtn.addEventListener("click", closeToolsModal);
  elements.closeToolsFooterBtn.addEventListener("click", closeToolsModal);
  elements.toolsModal.addEventListener("click", (e) => {
    if (e.target === elements.toolsModal) closeToolsModal();
  });

  // New Chat
  elements.newChatBtn.addEventListener("click", createNewChat);

  // Search History
  elements.searchHistory.addEventListener("input", (e) => {
    renderHistoryList(e.target.value);
  });

  // Theme Toggle
  elements.themeToggleBtn.addEventListener("click", toggleTheme);

  // Export Chat
  elements.exportChatBtn.addEventListener("click", exportCurrentChat);

  // Settings Modal
  elements.settingsBtn.addEventListener("click", openSettingsModal);
  elements.closeSettingsBtn.addEventListener("click", closeSettingsModal);
  elements.settingsModal.addEventListener("click", (e) => {
    if (e.target === elements.settingsModal) closeSettingsModal();
  });

  // Toggle API Key Visibilities
  elements.toggleApiKeyVisibility.addEventListener("click", () => {
    const isPass = elements.apiKeyInput.type === "password";
    elements.apiKeyInput.type = isPass ? "text" : "password";
    elements.toggleApiKeyVisibility.textContent = isPass ? "Hide" : "Show";
  });

  elements.maxStepsSlider.addEventListener("input", (e) => {
    elements.maxStepsValueBadge.textContent = `${e.target.value} steps`;
  });

  if (elements.unlimitedStepsCheckbox) {
    elements.unlimitedStepsCheckbox.addEventListener("change", (e) => {
      const isUnlimited = e.target.checked;
      elements.maxStepsSlider.disabled = isUnlimited;
      elements.maxStepsValueBadge.textContent = isUnlimited
        ? "♾️ Unlimited"
        : `${elements.maxStepsSlider.value} steps`;
    });
  }

  elements.temperatureSlider.addEventListener("input", (e) => {
    elements.tempValueBadge.textContent = Number(e.target.value).toFixed(2);
  });

  elements.saveSettingsBtn.addEventListener("click", () => {
    saveSettingsFromModal();
    closeSettingsModal();
    showToast("Settings saved successfully!");
  });

  elements.clearDataBtn.addEventListener("click", () => {
    if (confirm("Are you sure you want to clear all chat sessions?")) {
      state.chats = [];
      state.currentChatId = null;
      saveChatsToLocalStorage();
      createNewChat();
      closeSettingsModal();
      showToast("All conversations deleted.");
    }
  });

  // Chat Input Handling
  elements.chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  elements.chatInput.addEventListener("input", autoResizeTextarea);

  elements.sendBtn.addEventListener("click", () => sendMessage());

  elements.stopBtn.addEventListener("click", () => {
    if (state.abortController) {
      state.abortController.abort();
    }
  });

  // Starter Prompt Chips
  document.querySelectorAll(".chip-card").forEach((chip) => {
    chip.addEventListener("click", () => {
      const prompt = chip.getAttribute("data-prompt");
      if (prompt) {
        elements.chatInput.value = prompt;
        autoResizeTextarea();
        sendMessage(prompt);
      }
    });
  });

  // Voice Input (Web Speech API)
  setupVoiceRecognition();
}

// ============================================================================
// File & Document Attachment Handling
// ============================================================================

function getFileIcon(type = "", name = "") {
  const ext = name.toLowerCase().split(".").pop();
  if (type.startsWith("image/")) return "🖼️";
  if (type === "application/pdf" || ext === "pdf") return "📄";
  if (["py", "js", "ts", "html", "css", "json", "yaml", "yml", "xml", "sh", "ps1", "sql", "md", "txt"].includes(ext)) {
    return "📝";
  }
  if (["csv", "tsv", "xlsx", "xls"].includes(ext)) return "📊";
  return "📎";
}

function formatFileSize(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

async function handleFilesSelected(fileList) {
  if (!fileList || fileList.length === 0) return;

  const files = Array.from(fileList);
  for (const file of files) {
    const isImage = file.type.startsWith("image/");
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    const extension = file.name.toLowerCase().split(".").pop();
    const isText = file.type.startsWith("text/") ||
      ["py", "js", "ts", "html", "css", "json", "yaml", "yml", "xml", "sh", "ps1", "sql", "md", "txt", "csv", "tsv"].includes(extension);
    const alreadyAttachedBytes = state.pendingAttachments.reduce((total, attachment) => total + attachment.size, 0);

    if (!isImage && !isPdf && !isText) {
      showToast(`Unsupported file type: ${file.name}`, true);
      continue;
    }
    if (state.pendingAttachments.length >= 5) {
      showToast("You can attach up to 5 files per message.", true);
      break;
    }
    if (file.size > 5 * 1024 * 1024 || alreadyAttachedBytes + file.size > 8 * 1024 * 1024) {
      showToast("Attachments are limited to 5 MB each and 8 MB total.", true);
      continue;
    }

    try {
      const content = await readFileContent(file, isText);
      state.pendingAttachments.push({
        name: file.name,
        type: file.type || (isPdf ? "application/pdf" : "text/plain"),
        size: file.size,
        content: content,
        is_text: isText,
      });
      showToast(`Attached ${file.name}`);
    } catch (err) {
      console.error("Failed to read attachment", file.name, err);
      showToast(`Failed to attach ${file.name}`, true);
    }
  }

  renderAttachmentsPreview();
  if (elements.fileAttachmentInput) {
    elements.fileAttachmentInput.value = "";
  }
}

function readFileContent(file, asText) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = (err) => reject(err);
    if (asText) {
      reader.readAsText(file);
    } else {
      reader.readAsDataURL(file);
    }
  });
}

function renderAttachmentsPreview() {
  const container = elements.attachmentsPreviewContainer;
  if (!container) return;

  if (state.pendingAttachments.length === 0) {
    container.classList.add("hidden");
    container.innerHTML = "";
    return;
  }

  container.classList.remove("hidden");
  container.innerHTML = "";

  state.pendingAttachments.forEach((att, idx) => {
    const chip = document.createElement("div");
    chip.className = "attachment-chip";
    const icon = getFileIcon(att.type, att.name);
    chip.innerHTML = `
      <span class="attachment-chip-icon">${icon}</span>
      <span class="attachment-chip-name" title="${escapeHtml(att.name)}">${escapeHtml(att.name)}</span>
      <span class="attachment-chip-size">${formatFileSize(att.size)}</span>
      <button class="attachment-chip-remove" type="button" title="Remove attachment">✕</button>
    `;

    chip.querySelector(".attachment-chip-remove").addEventListener("click", () => {
      state.pendingAttachments.splice(idx, 1);
      renderAttachmentsPreview();
    });

    container.appendChild(chip);
  });
}

// Mode Management
function setMode(mode) {
  state.mode = mode;
  if (mode === "agent") {
    elements.modeAgentBtn.classList.add("active");
    elements.modeChatBtn.classList.remove("active");
    elements.chatInput.placeholder = "Issue a command to the agent... or attach documents/code with [+]";
    elements.inputHintText.textContent = "⚡ Autonomous Agent Mode active • Direct system tools & PowerShell execution enabled";
  } else {
    elements.modeChatBtn.classList.add("active");
    elements.modeAgentBtn.classList.remove("active");
    elements.chatInput.placeholder = "Ask anything... or attach files with [+] to analyze";
    elements.inputHintText.textContent = "💬 Chat Mode active • Conversational assistant";
  }
}

function updateTemperatureRange() {
  const maxTemperature = 1.5;
  elements.temperatureSlider.max = String(maxTemperature);
  if (state.temperature > maxTemperature) {
    state.temperature = maxTemperature;
  }
  elements.temperatureSlider.value = state.temperature;
  elements.tempValueBadge.textContent = Number(state.temperature).toFixed(2);
}

// System Status & Tools
async function fetchSystemStatus() {
  try {
    const res = await fetch("/api/status");
    const data = await res.json();
    const dot = elements.apiStatusBadge.querySelector(".status-dot");

    const hasKey = Boolean(data.has_server_api_key || state.apiKey || state.gcpProject);

    if (hasKey || data.has_antigravity) {
      dot.classList.add("connected");
      elements.apiStatusText.textContent = hasKey
        ? "Gemini Active"
        : "Antigravity Active";
    } else {
      dot.classList.remove("connected");
      elements.apiStatusText.textContent = "Gemini Key Needed";
    }

      if (data.tools_count) {
      elements.toolsPill.textContent = `🛠️ ${data.tools_count} Tools`;
      elements.viewToolsBtn.innerHTML = `<span>🛠️ Tools (${data.tools_count})</span>`;
    }
  } catch (err) {
    elements.apiStatusText.textContent = "Offline Mode";
  }
}

async function fetchRegisteredTools() {
  try {
    const res = await fetch("/api/agent/tools");
    const data = await res.json();
    state.availableTools = data.tools || [];
    renderToolsModal();
  } catch (err) {
    console.error("Could not load tools:", err);
  }
}

function renderToolsModal() {
  elements.toolsGrid.innerHTML = "";
  state.availableTools.forEach((tool) => {
    const card = document.createElement("div");
    card.className = "tool-grid-card";
    card.innerHTML = `
      <div class="tool-grid-title">
        <span>${tool.icon || "🛠️"}</span>
        <span>${tool.name}</span>
      </div>
      <div class="tool-grid-desc">${tool.description}</div>
    `;
    elements.toolsGrid.appendChild(card);
  });
}

function openToolsModal() {
  elements.toolsModal.classList.add("active");
}

function closeToolsModal() {
  elements.toolsModal.classList.remove("active");
}

// Chat Session Management
function createNewChat() {
  const newChat = {
    id: "chat_" + Date.now(),
    title: "New Operation",
    createdAt: new Date().toISOString(),
    messages: [],
  };
  state.chats.unshift(newChat);
  state.currentChatId = newChat.id;
  saveChatsToLocalStorage();
  renderHistoryList();
  renderCurrentChat();
  elements.chatInput.focus();
}

function loadChat(chatId) {
  state.currentChatId = chatId;
  renderHistoryList();
  renderCurrentChat();
}

function deleteChat(chatId, event) {
  event.stopPropagation();
  state.chats = state.chats.filter((c) => c.id !== chatId);
  if (state.currentChatId === chatId) {
    state.currentChatId = state.chats.length > 0 ? state.chats[0].id : null;
  }
  saveChatsToLocalStorage();
  if (!state.currentChatId) {
    createNewChat();
  } else {
    renderHistoryList();
    renderCurrentChat();
  }
}

function getCurrentChat() {
  return state.chats.find((c) => c.id === state.currentChatId);
}

function renderHistoryList(filterQuery = "") {
  elements.chatHistoryList.innerHTML = "";
  const filtered = state.chats.filter((c) =>
    c.title.toLowerCase().includes(filterQuery.toLowerCase())
  );

  if (filtered.length === 0) {
    elements.chatHistoryList.innerHTML = `<div style="color:var(--text-muted);font-size:0.8rem;text-align:center;padding:16px;">No sessions found</div>`;
    return;
  }

  filtered.forEach((chat) => {
    const item = document.createElement("div");
    item.className = `history-item ${chat.id === state.currentChatId ? "active" : ""}`;
    item.onclick = () => loadChat(chat.id);

    const titleSpan = document.createElement("span");
    titleSpan.className = "history-title";
    titleSpan.textContent = chat.title;

    const delBtn = document.createElement("button");
    delBtn.className = "history-delete-btn";
    delBtn.title = "Delete session";
    delBtn.innerHTML = "✕";
    delBtn.onclick = (e) => deleteChat(chat.id, e);

    item.appendChild(titleSpan);
    item.appendChild(delBtn);
    elements.chatHistoryList.appendChild(item);
  });
}

function renderCurrentChat() {
  const currentChat = getCurrentChat();
  elements.messagesList.innerHTML = "";

  if (!currentChat || currentChat.messages.length === 0) {
    elements.welcomeScreen.classList.remove("hidden");
  } else {
    elements.welcomeScreen.classList.add("hidden");
    currentChat.messages.forEach((msg) => {
      appendMessageToDOM(msg.role, msg.content, false, msg.toolCalls, msg.attachments);
    });
    scrollToBottom();
  }
}

// Tool Card Element Builder
function createToolCardElement(callData) {
  const card = document.createElement("div");
  card.className = "tool-card";
  card.id = `tool-card-${callData.step || Date.now()}-${callData.name}`;

  const icon = TOOL_ICONS[callData.name] || "🛠️";
  let argPreview = "";
  if (callData.args) {
    if (callData.name === "execute_command" && callData.args.command) {
      argPreview = callData.args.command;
    } else if (callData.name === "read_file" && callData.args.path) {
      argPreview = callData.args.path;
    } else if (callData.name === "write_file" && callData.args.path) {
      argPreview = callData.args.path;
    } else if (callData.name === "list_directory" && callData.args.path) {
      argPreview = callData.args.path;
    } else if (callData.name === "search_files" && callData.args.pattern) {
      argPreview = callData.args.pattern;
    } else if (callData.name === "launch_application" && callData.args.app) {
      argPreview = callData.args.app;
    } else {
      argPreview = JSON.stringify(callData.args);
    }
  }

  card.innerHTML = `
    <div class="tool-header">
      <div class="tool-header-left">
        <span>${icon}</span>
        <span class="tool-name-text">${escapeHtml(callData.name)}</span>
        ${argPreview ? `<span class="tool-cmd-badge" title="${escapeHtml(argPreview)}">${escapeHtml(argPreview)}</span>` : ""}
      </div>
      <div class="tool-header-right">
        <span class="tool-status-pill running">
          <span class="step-spinner" style="width:10px;height:10px;border-width:1.5px;"></span>
          <span>Running</span>
        </span>
        <span class="tool-duration"></span>
        <span class="tool-toggle-icon">▼</span>
      </div>
    </div>
    <div class="tool-body">
      <div class="tool-body-actions">
        <button class="copy-code-btn" style="font-size:0.75rem;padding:2px 8px;">Copy Output</button>
      </div>
      <div class="tool-output-text">Executing tool on host system...</div>
    </div>
  `;

  // Toggle Collapse
  const header = card.querySelector(".tool-header");
  header.addEventListener("click", () => {
    card.classList.toggle("collapsed");
  });

  // Copy output button
  const copyBtn = card.querySelector(".copy-code-btn");
  copyBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    const outText = card.querySelector(".tool-output-text").textContent;
    try {
      await navigator.clipboard.writeText(outText);
      showToast("Tool output copied!");
    } catch {
      showToast("Could not copy", true);
    }
  });

  return card;
}

// Update Tool Card with Execution Result
function updateToolCardWithResult(card, resultData) {
  const statusPill = card.querySelector(".tool-status-pill");
  const durationSpan = card.querySelector(".tool-duration");
  const outDiv = card.querySelector(".tool-output-text");

  const isSuccess = resultData.status === "success";
  statusPill.className = `tool-status-pill ${isSuccess ? "success" : "failed"}`;
  statusPill.innerHTML = `<span>${isSuccess ? "✓ Success" : "✕ Failed"}</span>`;

  if (resultData.duration_ms) {
    durationSpan.textContent = `${resultData.duration_ms}ms`;
  }

  // Format Result Content
  let displayContent = "";
  const rawRes = resultData.result;

  if (typeof rawRes === "string") {
    displayContent = rawRes;
  } else if (rawRes && typeof rawRes === "object") {
    if (rawRes.stdout !== undefined || rawRes.stderr !== undefined) {
      if (rawRes.stdout) displayContent += rawRes.stdout + "\n";
      if (rawRes.stderr) displayContent += `[STDERR]\n${rawRes.stderr}\n`;
      if (!displayContent.trim()) {
        displayContent = `Process exited with code ${rawRes.exit_code || 0}`;
      }
    } else if (rawRes.content !== undefined) {
      displayContent = rawRes.content;
    } else if (rawRes.items !== undefined) {
      displayContent = rawRes.items.map((item) => `${item.is_dir ? "[DIR] " : ""}${item.relative_path || item.name}${item.size_bytes !== undefined ? ` (${item.size_bytes}B)` : ""}`).join("\n");
    } else if (rawRes.files !== undefined) {
      displayContent = rawRes.files.map((f) => `${f.name} (${f.size || 0}B)`).join("\n");
    } else if (rawRes.matches !== undefined) {
      displayContent = rawRes.matches.map((m) => {
        if (m.line_number !== undefined) {
          return `${m.file}:${m.line_number}: ${m.line_content || ""}`;
        }
        if (m.relative_path !== undefined || m.path !== undefined) {
          return `${m.relative_path || m.path}${m.size_bytes !== undefined ? ` (${m.size_bytes}B)` : ""}`;
        }
        return `${m.file || ""}:${m.line || ""}: ${m.text || ""}`;
      }).join("\n");
    } else if (rawRes.error) {
      displayContent = `Error: ${rawRes.error}`;
    } else {
      displayContent = JSON.stringify(rawRes, null, 2);
    }
  }

  outDiv.textContent = displayContent || "Command completed with no output.";
}

// DOM Message Appender
function appendMessageToDOM(role, content, isStreaming = false, pastToolCalls = null, attachments = null) {
  const row = document.createElement("div");
  row.className = `message-row ${role}`;

  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  avatar.textContent = role === "user" ? "👤" : (state.mode === "agent" ? "🤖" : "✨");

  const body = document.createElement("div");
  body.className = "message-body";

  const author = document.createElement("div");
  author.className = "message-author";
  const authorName = role === "user" ? "You" : (state.mode === "agent" ? "Autonomous Agent" : "AI Assistant");
  author.innerHTML = `<span>${authorName}</span>`;
  if (role === "assistant") {
    author.innerHTML += `<span class="message-model-tag">${state.model}</span>`;
  }

  // Render Attachments in User Message if present
  if (attachments && attachments.length > 0) {
    const attContainer = document.createElement("div");
    attContainer.className = "message-attachments";

    attachments.forEach((att) => {
      if (att.type && att.type.startsWith("image/") && att.content) {
        const img = document.createElement("img");
        img.className = "message-attachment-thumb";
        img.src = att.content;
        img.alt = att.name;
        attContainer.appendChild(img);
      } else {
        const item = document.createElement("div");
        item.className = "message-attachment-item";
        const icon = getFileIcon(att.type, att.name);
        item.innerHTML = `
          <span>${icon}</span>
          <strong>${escapeHtml(att.name)}</strong>
          <span>(${formatFileSize(att.size)})</span>
        `;
        attContainer.appendChild(item);
      }
    });

    body.appendChild(attContainer);
  }

  const toolContainer = document.createElement("div");
  toolContainer.className = "message-tools-container";

  // If restoring past tool calls
  if (pastToolCalls && Array.isArray(pastToolCalls)) {
    pastToolCalls.forEach((tc) => {
      const card = createToolCardElement(tc);
      updateToolCardWithResult(card, tc);
      card.classList.add("collapsed");
      toolContainer.appendChild(card);
    });
  }

  const contentDiv = document.createElement("div");
  contentDiv.className = "message-content";

  if (role === "user") {
    contentDiv.textContent = content;
  } else {
    contentDiv.innerHTML = formatMarkdown(content);
    attachCodeCopyButtons(contentDiv);
  }

  body.appendChild(author);
  body.appendChild(toolContainer);
  body.appendChild(contentDiv);
  row.appendChild(avatar);
  row.appendChild(body);

  elements.messagesList.appendChild(row);
  return { row, contentDiv, toolContainer };
}

// Markdown formatting helper
function formatMarkdown(rawText) {
  if (!rawText) return "";
  if (window.marked && window.DOMPurify) {
    return window.DOMPurify.sanitize(window.marked.parse(rawText));
  }
  return escapeHtml(rawText).replace(/\n/g, "<br>");
}

// Wrap code blocks with copy header
function attachCodeCopyButtons(container) {
  const codeBlocks = container.querySelectorAll("pre code");
  codeBlocks.forEach((codeBlock) => {
    const pre = codeBlock.parentElement;
    if (pre.parentElement.classList.contains("code-container")) return;

    const wrapper = document.createElement("div");
    wrapper.className = "code-container";

    let lang = "code";
    codeBlock.classList.forEach((cls) => {
      if (cls.startsWith("language-")) {
        lang = cls.replace("language-", "");
      }
    });

    const header = document.createElement("div");
    header.className = "code-header";
    header.innerHTML = `
      <span>${escapeHtml(lang)}</span>
      <button class="copy-code-btn" title="Copy code">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
        </svg>
        <span>Copy</span>
      </button>
    `;

    const copyBtn = header.querySelector(".copy-code-btn");
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(codeBlock.innerText);
        copyBtn.innerHTML = `<span>✓ Copied!</span>`;
        showToast("Code copied to clipboard!");
        setTimeout(() => {
          copyBtn.innerHTML = `
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
            </svg>
            <span>Copy</span>
          `;
        }, 2000);
      } catch (err) {
        showToast("Failed to copy code", true);
      }
    };

    pre.parentNode.insertBefore(wrapper, pre);
    wrapper.appendChild(header);
    wrapper.appendChild(pre);
  });
}

function scrollToBottom() {
  elements.chatViewport.scrollTop = elements.chatViewport.scrollHeight;
}

// Send Message Flow
async function sendMessage(overrideText = null) {
  if (state.isStreaming) return;

  const text = (overrideText || elements.chatInput.value).trim();
  const hasAttachments = state.pendingAttachments.length > 0;
  if (!text && !hasAttachments) return;

  const currentChat = getCurrentChat();
  if (!currentChat) return;

  const attachmentsToSend = [...state.pendingAttachments];
  state.pendingAttachments = [];
  renderAttachmentsPreview();

  // Clear input and hide welcome
  elements.chatInput.value = "";
  autoResizeTextarea();
  elements.welcomeScreen.classList.add("hidden");

  // Set title from first message
  if (currentChat.messages.length === 0) {
    const titleSource = text || (attachmentsToSend[0] ? `Attached: ${attachmentsToSend[0].name}` : "New Task");
    currentChat.title = titleSource.slice(0, 32) + (titleSource.length > 32 ? "..." : "");
    renderHistoryList();
  }

  // Append user message with attachments
  currentChat.messages.push({
    role: "user",
    content: text || `[Attached ${attachmentsToSend.length} document(s)]`,
    attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
  });
  appendMessageToDOM("user", text || `[Attached ${attachmentsToSend.length} document(s)]`, false, null, attachmentsToSend);
  saveChatsToLocalStorage();
  scrollToBottom();

  // Create stream placeholder for assistant
  state.isStreaming = true;
  updateControlsState();
  state.abortController = new AbortController();

  const { row, contentDiv, toolContainer } = appendMessageToDOM("assistant", "");
  const cursor = document.createElement("span");
  cursor.className = "typing-cursor";
  contentDiv.appendChild(cursor);
  scrollToBottom();

  // Show Agent Step Banner
  if (state.mode === "agent") {
    elements.agentStepBanner.classList.remove("hidden");
    elements.agentStepText.textContent = "Agent starting task...";
  }

  let accumulatedText = "";
  const recordedToolCalls = [];
  const activeToolCards = {};

  try {
    const payload = {
      messages: currentChat.messages.map((message) => ({
        role: message.role,
        content: message.content,
        attachments: message.attachments?.filter((attachment) => typeof attachment.content === "string"),
      })),
      model: state.model,
      mode: state.mode,
      system_instruction: state.systemPrompt || undefined,
      temperature: state.temperature,
      max_steps: state.isUnlimitedSteps ? 0 : state.maxSteps,
      api_key: state.apiKey || undefined,
      gcp_project: state.gcpProject || undefined,
    };

    const response = await fetch("/api/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: state.abortController.signal,
    });

    if (!response.ok) {
      let message = `Server error: ${response.status} ${response.statusText}`;
      try {
        const errorData = await response.json();
        if (errorData.detail) {
          message = typeof errorData.detail === "string"
            ? errorData.detail
            : JSON.stringify(errorData.detail);
        }
      } catch (parseError) {
        console.warn("Could not read server error response:", parseError);
      }
      throw new Error(message);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n\n");
      buffer = lines.pop();

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          try {
            const data = JSON.parse(line.slice(6));

            // 1. Status Update
            if (data.type === "status" && data.status) {
              elements.agentStepBanner.classList.remove("hidden");
              elements.agentStepText.textContent = data.status;
            }

            // 2. Tool Call
            if (data.type === "tool_call") {
              elements.agentStepBanner.classList.remove("hidden");
              elements.agentStepText.textContent = `Step ${data.step}: Calling ${data.name}...`;

              const toolCard = createToolCardElement(data);
              toolContainer.appendChild(toolCard);
              activeToolCards[data.step + "_" + data.name] = toolCard;
              recordedToolCalls.push({
                step: data.step,
                name: data.name,
                args: data.args,
                status: "running",
              });
              scrollToBottom();
            }

            // 3. Tool Result
            if (data.type === "tool_result") {
              const key = data.step + "_" + data.name;
              const card = activeToolCards[key];
              if (card) {
                updateToolCardWithResult(card, data);
              }
              const tc = recordedToolCalls.find((t) => t.step === data.step && t.name === data.name);
              if (tc) {
                tc.status = data.status;
                tc.result = data.result;
                tc.duration_ms = data.duration_ms;
              }
              scrollToBottom();
            }

            // 4. Text Stream Chunk
            if (data.type === "text" || data.text) {
              const chunk = data.text || "";
              accumulatedText += chunk;
              contentDiv.innerHTML = formatMarkdown(accumulatedText) + '<span class="typing-cursor"></span>';
              attachCodeCopyButtons(contentDiv);
              scrollToBottom();
            }

            // 5. Done event
            if (data.type === "done") {
              elements.agentStepBanner.classList.add("hidden");
            }
          } catch (e) {
            console.warn("Could not parse SSE JSON line:", line, e);
          }
        }
      }
    }

    // Finished stream: remove cursor and save
    const cur = contentDiv.querySelector(".typing-cursor");
    if (cur) cur.remove();
    contentDiv.innerHTML = formatMarkdown(accumulatedText);
    attachCodeCopyButtons(contentDiv);

    currentChat.messages.push({
      role: "assistant",
      content: accumulatedText,
      toolCalls: recordedToolCalls.length > 0 ? recordedToolCalls : undefined,
    });
    saveChatsToLocalStorage();
  } catch (err) {
    if (err.name === "AbortError") {
      showToast("Generation stopped");
    } else {
      console.error("Streaming error:", err);
      contentDiv.innerHTML = formatMarkdown(`\n\n❌ **Error:** ${err.message}`);
      showToast(err.message, true);
    }
  } finally {
    state.isStreaming = false;
    state.abortController = null;
    elements.agentStepBanner.classList.add("hidden");
    updateControlsState();
    scrollToBottom();
  }
}

// Update UI Controls (Send / Stop state)
function updateControlsState() {
  if (state.isStreaming) {
    elements.sendBtn.classList.add("hidden");
    elements.stopBtn.classList.remove("hidden");
    elements.chatInput.disabled = true;
  } else {
    elements.sendBtn.classList.remove("hidden");
    elements.stopBtn.classList.add("hidden");
    elements.chatInput.disabled = false;
  }
}

// Auto-resize textarea
function autoResizeTextarea() {
  const ta = elements.chatInput;
  ta.style.height = "auto";
  const newHeight = Math.min(ta.scrollHeight, 180);
  ta.style.height = (newHeight || 44) + "px";
}

// Settings Persistence
function saveSettingsFromModal() {
  state.apiKey = elements.apiKeyInput.value.trim();
  if (elements.gcpProjectInput) {
    state.gcpProject = elements.gcpProjectInput.value.trim();
  }
  state.systemPrompt = elements.systemPromptInput.value.trim();
  state.isUnlimitedSteps = elements.unlimitedStepsCheckbox ? elements.unlimitedStepsCheckbox.checked : false;
  state.maxSteps = parseInt(elements.maxStepsSlider.value) || 10;
  state.temperature = parseFloat(elements.temperatureSlider.value) || 0.5;

  saveSettings();
  fetchSystemStatus();
}

function openSettingsModal() {
  elements.apiKeyInput.value = state.apiKey || "";
  if (elements.gcpProjectInput) {
    elements.gcpProjectInput.value = state.gcpProject || "";
  }
  elements.systemPromptInput.value = state.systemPrompt || "";
  if (elements.unlimitedStepsCheckbox) {
    elements.unlimitedStepsCheckbox.checked = !!state.isUnlimitedSteps;
    elements.maxStepsSlider.disabled = !!state.isUnlimitedSteps;
  }
  elements.maxStepsSlider.value = state.maxSteps || 10;
  elements.maxStepsValueBadge.textContent = state.isUnlimitedSteps
    ? "♾️ Unlimited"
    : `${state.maxSteps || 10} steps`;
  elements.temperatureSlider.value = state.temperature || 0.5;
  elements.tempValueBadge.textContent = Number(state.temperature || 0.5).toFixed(2);

  elements.settingsModal.classList.add("active");
}

function closeSettingsModal() {
  elements.settingsModal.classList.remove("active");
}

function saveSettings() {
  localStorage.setItem(
    "gemini_studio_settings",
    JSON.stringify({
      apiKey: state.apiKey,
      gcpProject: state.gcpProject,
      isUnlimitedSteps: state.isUnlimitedSteps,
      model: state.model,
      mode: state.mode,
      systemPrompt: state.systemPrompt,
      temperature: state.temperature,
      maxSteps: state.maxSteps,
      theme: state.theme,
    })
  );
}

function loadSettings() {
  try {
    const raw = localStorage.getItem("gemini_studio_settings");
    if (raw) {
      const parsed = JSON.parse(raw);
      state.apiKey = parsed.apiKey || "";
      if (Object.prototype.hasOwnProperty.call(parsed, "claudeApiKey")) {
        delete parsed.claudeApiKey;
        localStorage.setItem("gemini_studio_settings", JSON.stringify(parsed));
      }
      state.gcpProject = parsed.gcpProject || "";
      state.isUnlimitedSteps = Boolean(parsed.isUnlimitedSteps);
      state.model = parsed.model || "gemini-4-hydrogen-high";
      state.mode = parsed.mode || "agent";
      state.systemPrompt = parsed.systemPrompt || "";
      state.temperature = parsed.temperature !== undefined ? parsed.temperature : 0.5;
      state.maxSteps = parsed.maxSteps || 10;
      state.theme = parsed.theme || "dark";
    }
  } catch (e) {
    console.error("Could not load settings", e);
  }

  const retiredModels = {
    "gemini-2.5-flash": "gemini-4-hydrogen-high",
    "gemini-2.5-pro": "gemini-4-hydrogen-xhigh",
    "gemini-2.5-flash-lite": "gemini-4-hydrogen-low",
    "gemini-3.5-flash-lite": "gemini-4-hydrogen-low",
    "gemini-3.5-flash": "gemini-4-hydrogen-medium",
    "gemini-3.1-pro-preview": "gemini-4-hydrogen-xhigh",
    "gemini-3.1-pro-high": "gemini-4-hydrogen-xhigh",
    "gemini-3.7-flash-high": "gemini-4-hydrogen-high",
    "gemini-3.8-flash": "gemini-4-hydrogen-high",
    "gemini-3.8-flash-high": "gemini-4-hydrogen-high",
    "claude-sonnet-4-6": "gemini-4-hydrogen-high",
  };
  state.model = retiredModels[state.model] || state.model;

  // Apply loaded state
  if (elements.modelSelector) {
    if (!Array.from(elements.modelSelector.options).some((option) => option.value === state.model)) {
      state.model = "gemini-4-hydrogen-high";
    }
    elements.modelSelector.value = state.model;
  }
  updateTemperatureRange();
  setMode(state.mode);
  applyTheme(state.theme);
}

// Local Storage for Chat Conversations
function saveChatsToLocalStorage() {
  try {
    const persistedChats = state.chats.map((chat) => ({
      ...chat,
      messages: chat.messages.map((message) => ({
        ...message,
        attachments: message.attachments?.map(({ name, type, size, is_text }) => ({
          name,
          type,
          size,
          is_text,
        })),
      })),
    }));
    localStorage.setItem("gemini_studio_chats", JSON.stringify(persistedChats));
  } catch (e) {
    console.warn("Storage quota exceeded", e);
  }
}

function loadChatsFromLocalStorage() {
  try {
    const raw = localStorage.getItem("gemini_studio_chats");
    if (raw) {
      state.chats = JSON.parse(raw);
      if (state.chats.length > 0) {
        state.currentChatId = state.chats[0].id;
      }
    }
  } catch (e) {
    console.error("Could not load chats", e);
  }

  if (!state.currentChatId) {
    createNewChat();
  } else {
    renderHistoryList();
    renderCurrentChat();
  }
}

// Theme Management
function toggleTheme() {
  const newTheme = state.theme === "dark" ? "light" : "dark";
  applyTheme(newTheme);
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute("data-theme", theme);
  saveSettings();
}

// Export Conversation to Markdown
function exportCurrentChat() {
  const chat = getCurrentChat();
  if (!chat || chat.messages.length === 0) {
    showToast("No messages to export", true);
    return;
  }

  let md = `# ${chat.title}\n*Exported on ${new Date().toLocaleString()}*\n\n---\n\n`;
  chat.messages.forEach((msg) => {
    const speaker = msg.role === "user" ? "### 👤 User" : "### 🤖 AI Agent";
    md += `${speaker}\n\n`;

    if (msg.attachments && msg.attachments.length > 0) {
      md += `> **Attached Documents**: ${msg.attachments.map((a) => a.name).join(", ")}\n\n`;
    }

    if (msg.toolCalls && msg.toolCalls.length > 0) {
      msg.toolCalls.forEach((tc) => {
        md += `> **🛠️ Tool Call**: \`${tc.name}\`\n`;
        if (tc.args) md += `> Args: \`${JSON.stringify(tc.args)}\`\n`;
        if (tc.result) md += `> Status: **${tc.status}**\n\n`;
      });
    }

    md += `${msg.content}\n\n---\n\n`;
  });

  const blob = new Blob([md], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${chat.title.replace(/[^a-zA-Z0-9_-]/g, "_")}.md`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Chat exported as Markdown!");
}

// Voice Recognition (Web Speech API)
function setupVoiceRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    elements.voiceInputBtn.style.display = "none";
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.lang = "en-US";

  let isListening = false;

  elements.voiceInputBtn.addEventListener("click", () => {
    if (isListening) {
      recognition.stop();
      return;
    }
    try {
      recognition.start();
      isListening = true;
      elements.voiceInputBtn.classList.add("recording");
      showToast("Listening... speak your instruction");
    } catch (e) {
      console.warn("Could not start speech recognition:", e);
    }
  });

  recognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    elements.chatInput.value = (elements.chatInput.value + " " + transcript).trim();
    autoResizeTextarea();
  };

  recognition.onend = () => {
    isListening = false;
    elements.voiceInputBtn.classList.remove("recording");
  };

  recognition.onerror = () => {
    isListening = false;
    elements.voiceInputBtn.classList.remove("recording");
    showToast("Voice recognition error", true);
  };
}

// Toast Notifications
function showToast(msg, isError = false) {
  const toast = document.createElement("div");
  toast.className = `toast ${isError ? "error" : ""}`;
  toast.textContent = msg;

  elements.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.classList.add("fade-out");
    setTimeout(() => toast.remove(), 300);
  }, 2800);
}

// Utilities
function escapeHtml(text) {
  if (!text) return "";
  const map = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  };
  return String(text).replace(/[&<>"']/g, (m) => map[m]);
}
