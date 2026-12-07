if (typeof importScripts === 'function') {
  importScripts('classifier.js', 'transcript.js', 'store.js');
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({ enabled: true });
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'toggle') {
    chrome.storage.local.get('enabled', (result) => {
      const newState = !result.enabled;
      chrome.storage.local.set({ enabled: newState }, () => {
        chrome.tabs.query({ url: '*://*.youtube.com/*' }, (tabs) => {
          tabs.forEach((tab) => {
            chrome.tabs.sendMessage(tab.id, { action: 'stateChanged', enabled: newState });
          });
        });
        sendResponse({ enabled: newState });
      });
    });
    return true;
  }

  if (request.action === 'getState') {
    chrome.storage.local.get('enabled', (result) => {
      sendResponse({ enabled: result.enabled });
    });
    return true;
  }
});
