const activeToggle = document.getElementById('activeToggle');
const scriptNameEl = document.getElementById('scriptName');
const scriptIdEl = document.getElementById('scriptId');
const lastSyncEl = document.getElementById('lastSync');
const captureStatusEl = document.getElementById('captureStatus');
const githubTokenInput = document.getElementById('githubToken');
const githubOwnerInput = document.getElementById('githubOwner');
const githubRepoInput = document.getElementById('githubRepo');
const geminiApiKeyInput = document.getElementById('geminiApiKey');
const saveConfigBtn = document.getElementById('saveConfigBtn');
const activeScriptDetails = document.getElementById('activeScriptDetails');
const emptyScriptState = document.getElementById('emptyScriptState');
const forceSyncBtn = document.getElementById('forceSyncBtn');

let isConfigLocked = false;

function updateStatusBadge(status) {
  captureStatusEl.textContent = status || 'Idle';
  captureStatusEl.className = 'badge';
  
  if (status === 'Old Captured') {
    captureStatusEl.classList.add('badge-blue');
  } else if (status === 'New Synced') {
    captureStatusEl.classList.add('badge-green');
  } else if (status === 'Syncing...') {
    captureStatusEl.classList.add('badge-blue');
  } else if (status?.includes('Failed') || status?.includes('Error') || status?.includes('Missing')) {
    captureStatusEl.classList.add('badge-gray');
    captureStatusEl.style.background = '#fee2e2';
    captureStatusEl.style.color = '#991b1b';
  } else {
    captureStatusEl.classList.add('badge-gray');
  }
}

function updateEmptyState(scriptId) {
  if (scriptId && scriptId !== 'None') {
    activeScriptDetails.style.display = 'block';
    emptyScriptState.style.display = 'none';
  } else {
    activeScriptDetails.style.display = 'none';
    emptyScriptState.style.display = 'block';
  }
}

function setConfigUIState(locked) {
  isConfigLocked = locked;
  if (locked) {
    githubTokenInput.readOnly = true;
    githubOwnerInput.readOnly = true;
    githubRepoInput.readOnly = true;
    geminiApiKeyInput.readOnly = true;
    saveConfigBtn.textContent = 'Edit Settings';
    saveConfigBtn.className = 'webhook-btn webhook-btn-secondary';
  } else {
    githubTokenInput.readOnly = false;
    githubOwnerInput.readOnly = false;
    githubRepoInput.readOnly = false;
    geminiApiKeyInput.readOnly = false;
    saveConfigBtn.textContent = 'Save Settings';
    saveConfigBtn.className = 'webhook-btn webhook-btn-primary';
    githubTokenInput.focus();
  }
}

// Load initial state
chrome.storage.local.get(['deluluActive', 'lastSyncTime', 'lastScriptName', 'lastStatus', 'githubToken', 'githubOwner', 'githubRepo', 'geminiApiKey', 'lastScriptId'], (result) => {
  activeToggle.checked = result.deluluActive !== false; // Default to true
  scriptNameEl.textContent = result.lastScriptName || 'None';
  scriptIdEl.textContent = result.lastScriptId || 'None';
  githubTokenInput.value = result.githubToken || '';
  githubOwnerInput.value = result.githubOwner || '';
  githubRepoInput.value = result.githubRepo || '';
  geminiApiKeyInput.value = result.geminiApiKey || '';
  
  if (result.githubToken && result.githubOwner && result.githubRepo) {
    setConfigUIState(true);
  } else {
    setConfigUIState(false);
  }

  updateEmptyState(result.lastScriptId);
  updateStatusBadge(result.lastStatus);
  if (result.lastSyncTime) {
    lastSyncEl.textContent = new Date(result.lastSyncTime).toLocaleTimeString();
  }
  
  // Request fresh state for current tab
  chrome.runtime.sendMessage({ action: "GET_CURRENT_STATE" }, (response) => {
    if (response && response.state) {
      const state = response.state;
      scriptNameEl.textContent = state.scriptName || 'Unknown';
      scriptIdEl.textContent = state.scriptId || 'None';
      updateEmptyState(state.scriptId);
      updateStatusBadge(state.status);
      if (state.lastSyncTime) {
        lastSyncEl.textContent = new Date(state.lastSyncTime).toLocaleTimeString();
      }
    }
  });
});

// Handle toggle changes
activeToggle.addEventListener('change', () => {
  const isActive = activeToggle.checked;
  chrome.storage.local.set({ deluluActive: isActive }, () => {
    console.log('DeluluDocu: Active state set to', isActive);
  });
});

// Handle Configuration save
saveConfigBtn.addEventListener('click', () => {
  if (isConfigLocked) {
    // Switch to edit mode
    setConfigUIState(false);
    return;
  }

  const token = githubTokenInput.value.trim();
  const owner = githubOwnerInput.value.trim();
  const repo = githubRepoInput.value.trim();
  const gemini = geminiApiKeyInput.value.trim();
  
  chrome.storage.local.set({ githubToken: token, githubOwner: owner, githubRepo: repo, geminiApiKey: gemini }, () => {
    saveConfigBtn.textContent = 'Saved!';
    saveConfigBtn.classList.add('success');
    
    setTimeout(() => {
      saveConfigBtn.classList.remove('success');
      setConfigUIState(true); // Lock it upon successful save
    }, 1500);
  });
});

// Handle Force Sync
if (forceSyncBtn) {
  forceSyncBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: "FORCE_SYNC" });
    const originalContent = forceSyncBtn.innerHTML;
    forceSyncBtn.textContent = 'Syncing...';
    setTimeout(() => {
      forceSyncBtn.innerHTML = originalContent;
    }, 1500);
  });
}

// Listen for updates from background
chrome.runtime.onMessage.addListener((message) => {
  if (message.action === 'STATE_UPDATED') {
    const state = message.state;
    scriptNameEl.textContent = state.scriptName || 'Unknown';
    scriptIdEl.textContent = state.scriptId || 'None';
    updateEmptyState(state.scriptId);
    updateStatusBadge(state.status);
    if (state.lastSyncTime) {
      lastSyncEl.textContent = new Date(state.lastSyncTime).toLocaleTimeString();
    }
  }
});
