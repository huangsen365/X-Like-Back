// background.js — 配置点击扩展图标时打开 Chrome 侧边栏。
(function () {
  if (!chrome.sidePanel || !chrome.sidePanel.setPanelBehavior) return;

  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.warn('[XIB] side panel setup failed', err));
})();
