const toggleBtn = document.getElementById('toggleBtn');

function updateButtonState() {
  chrome.runtime.sendMessage({ action: 'getState' }, (response) => {
    toggleBtn.textContent = response.enabled ? 'ON' : 'OFF';
  });
}

toggleBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'toggle' }, (response) => {
    updateButtonState();
  });
});

updateButtonState();
