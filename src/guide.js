(() => {
  const key = 'stonk_ui_theme';
  const applyTheme = (theme) => {
    document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
  };
  try {
    if (window.chrome?.storage?.local) {
      chrome.storage.local.get({ [key]: 'dark' }, (store) => applyTheme(store[key]));
      chrome.storage.onChanged?.addListener((changes, area) => {
        if (area === 'local' && changes[key]) applyTheme(changes[key].newValue);
      });
    } else {
      applyTheme('dark');
    }
  } catch (_) {
    applyTheme('dark');
  }
})();
