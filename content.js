/**
 * content.js - Bridges the injected script and the background script
 */

// 1. Inject the network interceptor into the page's "Main World"
const script = document.createElement('script');
script.src = chrome.runtime.getURL('inject.js');
(document.head || document.documentElement).appendChild(script);

// 2. Listen for code captured by the injected script
window.addEventListener("message", (event) => {
  if (event.data && event.data.type === "DOCUGRAPH_CODE_CAPTURED") {
    chrome.runtime.sendMessage({
      action: "CODE_INTERCEPTED",
      code: event.data.code,
      scriptId: event.data.scriptId,
      scriptName: event.data.scriptName,
      isSaveSuccess: event.data.isSaveSuccess,
      url: event.data.url,
      path: event.data.path
    });
  }
});

// 3. Toast Notification UI
function showToast(message, type = 'info') {
  let toast = document.getElementById('delulu-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'delulu-toast';
    Object.assign(toast.style, {
      position: 'fixed',
      bottom: '20px',
      right: '20px',
      padding: '12px 20px',
      borderRadius: '8px',
      backgroundColor: '#0f172a',
      color: 'white',
      fontSize: '14px',
      fontWeight: '500',
      boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
      zIndex: '999999',
      transition: 'all 0.3s ease',
      display: 'flex',
      alignItems: 'center',
      gap: '10px',
      opacity: '0',
      transform: 'translateY(20px)'
    });
    document.body.appendChild(toast);
  }

  const colors = {
    success: '#10b981',
    info: '#0f172a',
    warning: '#f59e0b',
    error: '#ef4444'
  };

  toast.style.borderLeft = `4px solid ${colors[type] || colors.info}`;
  toast.innerHTML = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
    <span>${message}</span>
  `;

  // Show
  requestAnimationFrame(() => {
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';
  });

  // Hide after 4 seconds
  clearTimeout(toast.timeout);
  toast.timeout = setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(20px)';
  }, 4000);
}

// 4. Listen for status updates from background
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "SHOW_TOAST") {
    showToast(request.message, request.type);
  }
});
