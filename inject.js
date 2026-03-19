/**
 * inject.js - Runs in the MAIN world to intercept network calls
 */

(function() {
  console.log("DeluluDocu: Injecting Network & UI Interceptor...");

  let currentSession = {
    id: null,
    originalCode: null,
    name: null,
    pendingUpdate: null
  };

  /**
   * Extracts the technical function name from Deluge code
   * Example: "string standalone.myFunction(String arg)" -> "myFunction"
   */
  function extractTechnicalName(code, fallbackName) {
    if (!code) return fallbackName;
    try {
      // Look for the pattern: [returnType] [namespace].[functionName](
      // namespace can be standalone, schedule, button, automation, etc.
      const regex = /(?:string|void|Map|List|Int|Decimal|DateTime|Boolean|Object|Collection)\s+([a-z0-9_]+)\.([a-zA-Z0-9_]+)\s*\(/i;
      const match = code.match(regex);
      if (match && match[2]) {
        return match[2]; // match[2] is the function name
      }
    } catch (e) {
      console.warn("DeluluDocu: Error extracting technical name", e);
    }
    return fallbackName;
  }

  /**
   * Sanitizes a display name into a clean camelCase technical name
   * Example: "Deluge_ Partial Cancellation." -> "partialCancellation"
   */
  function sanitizeToTechnicalName(name) {
    if (!name) return "unnamedScript";
    
    // 1. Remove "Deluge_" prefix if it exists
    let clean = name.replace(/^Deluge_\s*/i, '');
    
    // 2. Remove trailing dots or special chars
    clean = clean.replace(/[\.\:\-]/g, ' ');
    
    // 3. Convert to camelCase
    return clean
      .split(/[\s_+]/)
      .map((word, index) => {
        const cleaned = word.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!cleaned) return "";
        if (index === 0) return cleaned;
        return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
      })
      .join('');
  }

  // --- 1. NETWORK INTERCEPTION ---
  const oldOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    this._url = url;
    this._method = method;
    return oldOpen.apply(this, arguments);
  };

  const oldSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function() {
    this.addEventListener('load', function() {
      try {
        const response = JSON.parse(this.responseText);

        // CASE A: Opening the editor (Initial Load)
        // CRM Check - Ignore search results, only capture when opening a specific function
        const isCrmFetch = this._method === "GET" && 
                          this._url.includes('/functions/') && 
                          this._url.includes('language=deluge') && 
                          !this._url.includes('/search');

        if (isCrmFetch) {
          if (response.functions && response.functions[0]) {
            const functionData = response.functions[0];
            // Only capture if it looks like a full script fetch (has 'script' field, not just 'snippet')
            if (functionData.script !== undefined) {
              currentSession.id = functionData.id || (this._url.match(/\/functions\/(\d+)/) ? this._url.match(/\/functions\/(\d+)/)[1] : null);
              currentSession.originalCode = (functionData.script || "").trim();
              
              // Extract technical name from code, fall back to sanitized display name
              const displayName = functionData.display_name || functionData.name || functionData.api_name;
              currentSession.name = extractTechnicalName(currentSession.originalCode, sanitizeToTechnicalName(displayName));
              
              console.log("DeluluDocu: CRM Original Version Cached:", currentSession.name);
              broadcastCapture(currentSession.originalCode, currentSession.id, currentSession.name, false, this._url);
            }
          }
        }
        
        // Billing Check (Workflows or Custom Functions)
        const billingWorkflow = response.workflow;
        const billingFunction = response.custom_function;
        
        if (this._method === "GET" && (billingWorkflow || billingFunction)) {
          let id = "";
          let name = "";
          let code = "";

          if (billingWorkflow) {
            const action = billingWorkflow.instant_actions?.[0];
            if (action && action.script) {
              id = action.customfunction_id || action.action_id || billingWorkflow.workflow_id;
              name = billingWorkflow.workflow_name || action.function_name;
              code = action.script.trim();
            }
          } else if (billingFunction) {
            id = billingFunction.customfunction_id || billingFunction.id;
            name = billingFunction.function_name || billingFunction.name;
            code = (billingFunction.script || "").trim();
          }

          // Fallback: Try to extract ID from URL if still empty
          if (!id) {
            const urlMatch = this._url.match(/\/(?:workflows|customfunctions|functions|actions)\/(\d+)/);
            if (urlMatch) id = urlMatch[1];
          }

          if (code || id) {
            currentSession.id = id || currentSession.id;
            currentSession.originalCode = code || currentSession.originalCode;

            // Extract technical name from code, fall back to sanitized display name
            const displayName = name || currentSession.name || "Unnamed Script";
            currentSession.name = extractTechnicalName(currentSession.originalCode, sanitizeToTechnicalName(displayName));
            
            console.log("DeluluDocu: Billing Script Detected:", currentSession.name, "ID:", currentSession.id);
            broadcastCapture(currentSession.originalCode, currentSession.id, currentSession.name, false, this._url);
          }
        }

        // CASE B: Saving the editor (Success Check)
        // CRM Success
        const isCrmSuccess = this._url.includes('/functions/') && (response.status === "success" || (response.functions && response.functions[0]?.status === "success"));
        // Billing Success
        const isBillingSuccess = response.code === 0 && (this._method === "PUT" || this._method === "POST");

        if ((isCrmSuccess || isBillingSuccess) && currentSession.pendingUpdate) {
          console.log("DeluluDocu: Zoho confirmed success. Syncing...");

          // If ID was missing (e.g. new script), try to get it from the success response
          if (!currentSession.id) {
            if (isBillingSuccess && response.workflow) {
              currentSession.id = response.workflow.workflow_id;
            } else if (isBillingSuccess && response.custom_function) {
              currentSession.id = response.custom_function.customfunction_id || response.custom_function.id;
            }
          }

          broadcastCapture(currentSession.pendingUpdate, currentSession.id, currentSession.name, true, this._url);

          // Update the local "original" to the new version
          currentSession.originalCode = currentSession.pendingUpdate;
          currentSession.pendingUpdate = null;
        } else if (this._url.includes('/functions/') && response.status === "error") {
          console.warn("DeluluDocu: Zoho Save failed. Sync aborted.");
          currentSession.pendingUpdate = null;
        }
      } catch (e) {}
    });
    return oldSend.apply(this, arguments);
  };

  function broadcastCapture(code, id, name, isSuccess, url) {
    // Attempt to capture the category/breadcrumb path from the Zoho UI
    let path = [];
    try {
      // Zoho CRM breadcrumb selector
      const breadcrumbItems = document.querySelectorAll('.breadcrumb-item, .breadcrumb .item, .zc-breadcrumb span');
      if (breadcrumbItems && breadcrumbItems.length > 0) {
        path = Array.from(breadcrumbItems)
                   .map(el => el.innerText.trim())
                   .filter(txt => txt && txt !== "" && txt !== ">" && txt !== name);
      }
    } catch (e) {
      console.warn("DeluluDocu: Failed to capture breadcrumb path", e);
    }

    window.postMessage({
      type: "DOCUGRAPH_CODE_CAPTURED",
      code: code,
      scriptId: id,
      scriptName: name,
      isSaveSuccess: isSuccess,
      url: url,
      path: path // Pass the hierarchical path
    }, "*");
  }

  // --- 2. UI TRIGGER ---
  document.addEventListener('click', function (e) {
    const btn = e.target.closest('button, input[type="button"], a.lyte-button, .zb-btn-primary');
    if (!btn) return;

    const btnText = btn.innerText.trim().toLowerCase();
    const isSaveBtn = ["save", "save and close", "update"].some(t => btnText.includes(t)) || btn.classList.contains('save_btn');
    const isCloseBtn = ["close", "cancel"].some(t => btnText.includes(t)) || btn.classList.contains('close_btn') || btn.getAttribute('data-zc-id') === 'close';

    if (isSaveBtn) {
      const cmElement = document.querySelector('.CodeMirror');
      const updatedCode = cmElement?.CodeMirror ? cmElement.CodeMirror.getValue().trim() : null;

      if (updatedCode && updatedCode !== currentSession.originalCode) {
        currentSession.pendingUpdate = updatedCode;
        console.log("DeluluDocu: Save/Update clicked. Waiting for Zoho confirmation...");
      }
    } else if (isCloseBtn) {
      console.log("DeluluDocu: Editor closed without saving. Clearing session.");
      currentSession = { id: null, originalCode: null, name: null, pendingUpdate: null };
      
      // Notify extension to reset state
      window.postMessage({
        type: "DOCUGRAPH_CODE_CAPTURED",
        code: "",
        scriptId: "",
        scriptName: "",
        isSaveSuccess: false,
        url: ""
      }, "*");
    }
  }, true);

  console.log("DeluluDocu: Network & UI Interceptor Active");
})();
