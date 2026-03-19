/**
 * background.js - Webhook sender for DeluluDocu with persistent state
 */

async function getCodeState(tabId) {
  const key = `tabState_${tabId}`;
  const result = await chrome.storage.local.get([key]);
  return result[key] || null;
}

async function setCodeState(tabId, state) {
  const key = `tabState_${tabId}`;
  await chrome.storage.local.set({ [key]: state });
}

async function getGithubConfig() {
  const result = await chrome.storage.local.get(['githubToken', 'githubOwner', 'githubRepo', 'geminiApiKey']);
  if (result.githubToken && result.githubOwner && result.githubRepo) {
    return result;
  }
  return null;
}

const GEMINI_TEMPLATE = `---
Function ID: "{{scriptId}}"
Name: {{scriptName}}
Revision Timestamp: {{timestamp}}
Status: Functional
---
**Postman Documentation:** [Link to API Collection Placeholder]

---

## Overview
[Provide a high-level description of the function's purpose, its trigger, and its overall role within the Cordulus ecosystem.]

## Technical Contract
- **Input:** [Identify the input parameters]
- **Output:** [Identify the return value or side effects]
- **Primary Entities:** [List the main Zoho modules or external entities involved]

## Dependency Map
This script orchestrates the following internal functions and external services:

| Function / Service | Purpose | Criticality |
| --- | --- | --- |
| [[Feature Aggregator]] | [Example Purpose] | [Example Criticality] |

## Logic Flow
[Describe the script's architectural logic using a Mermaid diagram.]

\`\`\`mermaid
graph TD
    Start([Trigger]) --> Val{Validate}
    Val -- Fail --> Error[Alert]
    Val -- Pass --> End([End])
\`\`\`

## Core Logic Sections
[Breakdown the script into its primary logical pillars or stages.]

### 1. [Logic Pillar Name]
[Detailed description]

## Developer Notes
[Identify potential weak points, performance risks, or logical edge cases in the script. Use GitHub Alerts appropriately.]

## Change Log
- **{{timestamp}}:** Initial creation of documentation via DeluluDocu.
`;

const GEMINI_SYSTEM_INSTRUCTION = `You are an expert at analyzing Zoho Deluge scripts.
I will provide you with a Deluge script and a specific Markdown template.
Please analyze what the script does, and fill out the provided Markdown template exactly as requested.

CRITICAL INSTRUCTIONS:
1. When listing 'Dependencies' or 'Functions Called' in the Dependency Map, you MUST format the names of other scripts using exact Obsidian WikiLink syntax: [[ExactTechnicalFunctionName]]. The script name I provide to you will be the technical name extracted from the Deluge code.
2. MERMAID SYNTAX: You must generate a valid Mermaid.js diagram. IMPORTANT: You MUST wrap all text labels within the Mermaid diagram in double quotes (e.g. A["Text with {braces}"]). This prevents syntax errors when the code contains special characters.
3. Keep the frontmatter exactly as defined in the template. Use the Technical Script Name for the title and filename references.
4. CALLOUT FORMATTING: If you use callouts like [!WARNING], [!IMPORTANT], [!CAUTION], [!NOTE], or [!TIP], you MUST use standard GitHub/Obsidian blockquote syntax. 
   - ALWAYS put a blank line before a callout block.
   - Use [!TIP] for successful results/solutions.
   - Syntax:
     > [!TYPE]
     > Content here...
   - Do NOT put callouts inside bullet points.
5. If updating an existing markdown file, ONLY update relevant sections based on the DIFF. Append to the Change Log, do NOT delete old change log entries.`;

async function callGeminiAPI(apiKey, promptText) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent`;
  
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'X-goog-api-key': apiKey 
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: promptText }] }],
        systemInstruction: { parts: [{ text: GEMINI_SYSTEM_INSTRUCTION }] }
      })
    });
    
    const responseText = await response.text();
    console.log("DeluluDocu: Raw Gemini API Response ->", responseText);

    if (!response.ok) {
      console.error("DeluluDocu: Gemini API Error ->", response.status, responseText);
      return null;
    }
    
    const data = JSON.parse(responseText);
    if (data.candidates && data.candidates.length > 0 && data.candidates[0].content && data.candidates[0].content.parts.length > 0) {
      return data.candidates[0].content.parts[0].text;
    } else {
      console.error("DeluluDocu: Unexpected Gemini response structure or empty output.", data);
      return null;
    }
  } catch (error) {
    console.error("DeluluDocu: Gemini Fetch Exception ->", error);
    return null;
  }
}

// Cleanup state on tab close
chrome.tabs.onRemoved.addListener((tabId) => {
  const key = `tabState_${tabId}`;
  chrome.storage.local.remove([key]);
});

// Execute the forceful sync logic for a specific tab
async function executeForceSync(tabId) {
  let state = await getCodeState(tabId);
  if (state && state.after !== undefined) {
    pushScriptToGitHub(tabId, state.url, "manual_sync");
  } else {
    chrome.tabs.sendMessage(tabId, {
      action: "SHOW_TOAST",
      message: `DeluluDocu: No script to Force Sync!`,
      type: 'warning'
    }).catch(() => { });
  }
}

// Global hotkeys
chrome.commands.onCommand.addListener((command) => {
  if (command === "force-sync") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) executeForceSync(tabs[0].id);
    });
  }
});

// Message listener
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "GET_CURRENT_STATE") {
    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      if (tabs[0]) {
        const state = await getCodeState(tabs[0].id);
        sendResponse({ state: state });
      } else {
        sendResponse({ state: null });
      }
    });
    return true; 
  }

  if (request.action === "CODE_INTERCEPTED") {
    const tabId = sender.tab.id;
    chrome.storage.local.get(['deluluActive'], async (result) => {
      if (result.deluluActive === false) return;

      let state = await getCodeState(tabId) || {
        scriptId: "", scriptName: "", lastSyncTime: null, before: "", after: "", url: "", path: [], originalCaptured: false, status: "Idle"
      };

      const isReset = request.scriptId === "" && request.code === "";
      if (isReset || (request.scriptId && state.scriptId && request.scriptId !== state.scriptId)) {
        state = { scriptId: "", scriptName: "", before: "", after: "", url: "", path: [], originalCaptured: false, status: "Idle" };
        if (isReset) {
          await setCodeState(tabId, state);
          chrome.runtime.sendMessage({ action: "STATE_UPDATED", state }).catch(() => { });
          return;
        }
      }

      state.scriptId = request.scriptId || state.scriptId;
      state.scriptName = request.scriptName || state.scriptName;
      state.url = request.url || state.url;
      state.path = request.path || state.path || [];

      if (request.code && request.code !== state.after) {
        if (!state.originalCaptured) {
          state.after = request.code;
          state.originalCaptured = true;
          state.status = "Old Captured";
          chrome.tabs.sendMessage(tabId, { action: "SHOW_TOAST", message: `DeluluDocu: Captured ${state.scriptName || 'Script'}`, type: 'info' }).catch(() => { });
        } else {
          state.before = state.after;
          state.after = request.code;
        }
      }

      await setCodeState(tabId, state);
      if (request.isSaveSuccess) pushScriptToGitHub(tabId, state.url, "auto_sync");
      chrome.runtime.sendMessage({ action: "STATE_UPDATED", state }).catch(() => { });
    });
  } else if (request.action === "FORCE_SYNC") {
    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      if (tabs[0]) await executeForceSync(tabs[0].id);
    });
  }
});

async function pushScriptToGitHub(tabId, requestUrl, eventType = "auto_sync") {
  let state = await getCodeState(tabId);
  const config = await getGithubConfig();
  if (!state || !config) {
    if (state && !config) {
      state.status = "Missing Config";
      await setCodeState(tabId, state);
      chrome.runtime.sendMessage({ action: "STATE_UPDATED", state }).catch(() => { });
      chrome.tabs.sendMessage(tabId, { action: "SHOW_TOAST", message: `DeluluDocu: Missing GitHub Config!`, type: 'warning' }).catch(() => { });
    }
    return;
  }

  state.status = "Syncing...";
  await setCodeState(tabId, state);
  chrome.runtime.sendMessage({ action: "STATE_UPDATED", state }).catch(() => { });
  chrome.tabs.sendMessage(tabId, { action: "SHOW_TOAST", message: `DeluluDocu: Discovering Repo Structure...`, type: 'info' }).catch(() => { });

  const { githubToken, githubOwner, githubRepo } = config;
  const safeScriptName = (state.scriptName || `script_${state.scriptId || Date.now()}`).replace(/[\/\:*?"<>|]/g, '_');
  const dsFilename = `${safeScriptName}.ds`;
  const mdFilename = `${safeScriptName}.md`;
  const apiUrlBase = `https://api.github.com/repos/${githubOwner}/${githubRepo}`;
  const apiContentsUrl = `${apiUrlBase}/contents`;

  try {
    const codeToPush = state.after;

    // 0. Recursive Discovery
    let folderPath = null;
    try {
      const treeRes = await fetch(`${apiUrlBase}/git/trees/main?recursive=1`, {
        headers: { "Authorization": `token ${githubToken}` }
      });
      if (treeRes.ok) {
        const treeData = await treeRes.json();
        // Case-insensitive search for the filename anywhere in the repo
        const existingFile = treeData.tree.find(item => {
          const pathLower = item.path.toLowerCase();
          const targetLower = dsFilename.toLowerCase();
          return pathLower.endsWith(`/${targetLower}`) || pathLower === targetLower;
        });
        if (existingFile && existingFile.path.includes('/')) {
          folderPath = existingFile.path.substring(0, existingFile.path.lastIndexOf('/'));
          console.log("DeluluDocu: Discovered existing script folder at:", folderPath);
        } else if (existingFile) {
          folderPath = ""; // Root directory
          console.log("DeluluDocu: Discovered existing script in root.");
        }
      }
    } catch (e) {
      console.warn("DeluluDocu: Discovery failed.", e);
    }

    if (folderPath === null) {
      const cleanPath = (state.path || []).map(p => p.replace(/[\/\:*?"<>|]/g, '_'));
      folderPath = ['scripts', ...cleanPath, safeScriptName].join('/');
    }

    const encodedDsPath = folderPath ? folderPath.split('/').map(encodeURIComponent).join('/') + '/' + encodeURIComponent(dsFilename) : encodeURIComponent(dsFilename);
    const encodedMdPath = folderPath ? folderPath.split('/').map(encodeURIComponent).join('/') + '/' + encodeURIComponent(mdFilename) : encodeURIComponent(mdFilename);

    // 0.1 Dynamic Template
    let activeTemplate = GEMINI_TEMPLATE;
    try {
      const templateRes = await fetch(`${apiContentsUrl}/${encodeURIComponent('Markdown template.md')}`, {
        headers: { "Authorization": `token ${githubToken}` }
      });
      if (templateRes.ok) {
        const templateData = await templateRes.json();
        activeTemplate = decodeURIComponent(escape(atob(templateData.content)));
      }
    } catch (e) {}

    // 1. & 2. Push .ds
    let dsSha = null;
    const dsGetRes = await fetch(`${apiContentsUrl}/${encodedDsPath}`, { headers: { "Authorization": `token ${githubToken}` } });
    if (dsGetRes.ok) dsSha = (await dsGetRes.json()).sha;

    const dsBase64 = btoa(unescape(encodeURIComponent(codeToPush)));
    const dsPutRes = await fetch(`${apiContentsUrl}/${encodedDsPath}`, {
      method: "PUT",
      headers: { "Authorization": `token ${githubToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: `Update ${dsFilename} via DeluluDocu`, content: dsBase64, sha: dsSha || undefined })
    });
    if (!dsPutRes.ok) throw new Error(`Pushing .ds failed`);

    // 3. AI Docs & Push .md
    let mdSha = null;
    let existingMarkdown = null;
    const mdGetRes = await fetch(`${apiContentsUrl}/${encodedMdPath}`, { headers: { "Authorization": `token ${githubToken}` } });
    if (mdGetRes.ok) {
      const mdData = await mdGetRes.json();
      mdSha = mdData.sha;
      existingMarkdown = decodeURIComponent(escape(atob(mdData.content)));
    }

    let finalMarkdownContent;
    const currentTimestamp = new Date().toISOString();
    
    if (config.geminiApiKey) {
      chrome.tabs.sendMessage(tabId, { action: "SHOW_TOAST", message: `DeluluDocu: Generating AI Docs...`, type: 'info' }).catch(() => { });
      let prompt;
      if (existingMarkdown) {
        prompt = `This is an update to an existing Zoho Deluge Script.\n\n=== OLD CODE ===\n${state.before || 'N/A'}\n\n=== NEW CODE ===\n${codeToPush}\n\n=== CURRENT MARKDOWN DOCUMENTATION ===\n${existingMarkdown}\n\nDetailed Revision Note: Append to the Change Log using this timestamp: ${currentTimestamp}. Note any added or fixed bugs in the Developer Notes section using the [!CAUTION] or [!TIP] alerts.`;
      } else {
        const templateFilled = activeTemplate.replace(/{{scriptId}}/g, state.scriptId || 'N/A').replace(/{{scriptName}}/g, state.scriptName || 'Unknown Script').replace(/{{timestamp}}/g, currentTimestamp);
        prompt = `Generate documentation for this new script using the provided template.\n\n=== NEW SCRIPT CODE ===\n${codeToPush}\n\n=== REQUIRED MARKDOWN TEMPLATE ===\n${templateFilled}`;
      }
      finalMarkdownContent = await callGeminiAPI(config.geminiApiKey, prompt);
      if (finalMarkdownContent) finalMarkdownContent = finalMarkdownContent.replace(/^\`\`\`markdown\n/i, '').replace(/\n\`\`\`$/i, '');
    }
    
    if (!finalMarkdownContent) {
      finalMarkdownContent = existingMarkdown || `# ${state.scriptName}\n\n- **Last Synced:** ${currentTimestamp}`;
    }

    const mdBase64 = btoa(unescape(encodeURIComponent(finalMarkdownContent)));
    await fetch(`${apiContentsUrl}/${encodedMdPath}`, {
      method: "PUT",
      headers: { "Authorization": `token ${githubToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: `Update ${mdFilename} docs via DeluluDocu`, content: mdBase64, sha: mdSha || undefined })
    });

    state = await getCodeState(tabId) || state;
    state.lastSyncTime = currentTimestamp;
    state.status = "GitHub Synced";
    state.before = state.after; // Sync code state
    await setCodeState(tabId, state);

    chrome.tabs.sendMessage(tabId, { action: "SHOW_TOAST", message: `DeluluDocu: GitHub Push Success!`, type: 'success' }).catch(() => { });
    chrome.runtime.sendMessage({ action: "STATE_UPDATED", state }).catch(() => { });
  } catch (error) {
    console.error("DeluluDocu: Sync Error", error);
    state = await getCodeState(tabId) || state;
    state.status = "Sync Error";
    await setCodeState(tabId, state);
    chrome.runtime.sendMessage({ action: "STATE_UPDATED", state }).catch(() => { });
    chrome.tabs.sendMessage(tabId, { action: "SHOW_TOAST", message: `DeluluDocu: GitHub Push Failed`, type: 'error' }).catch(() => { });
  }
}
