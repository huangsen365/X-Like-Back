// content.js — 入口装配。等 XIB 各模块就绪后启动捕获。
(function () {
  if (!window.XIB || !window.XIB.capture) {
    console.warn('[XIB] modules not ready');
    return;
  }
  window.XIB.capture.start();
})();
