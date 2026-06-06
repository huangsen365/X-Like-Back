// capture.js — 全局捕获式点击监听 + 多步操作状态机 + DOM 翻转确认 + 去重。
// 仅被动观测用户已经发生的点击；绝不主动触发任何互动。
window.XIB = window.XIB || {};
(function () {
  const { extractor, storage, schema } = window.XIB;

  // 命中的交互锚点（data-testid）
  const ANCHORS = [
    'like', 'unlike',
    'retweet', 'unretweet', 'retweetConfirm', 'unretweetConfirm',
    'reply',
    'bookmark', 'removeBookmark',
    'tweetButton', 'tweetButtonInline'
  ];
  const ANCHOR_SELECTOR = ANCHORS.map((t) => `[data-testid="${t}"]`).join(',');

  const FRESH_MS = 10 * 60 * 1000; // 评论/引用收尾的新鲜度窗口
  const DEDUP_MS = 1500;           // 同 (type,tweetId) 去重窗口
  const CONFIRM_MS = 800;          // DOM 翻转确认延时

  // —— 多步操作的暂存状态 ——
  let pendingRetweetMenu = null; // { context, isUndo, ts } 转发/撤销转发菜单已打开
  let pendingReply = null;       // { context, ts } 回复框已打开
  let pendingQuote = null;       // { context, ts } 引用编辑器已打开

  // —— 去重 ——
  let lastSig = { key: '', ts: 0 };
  function now() { return Date.now(); }
  function fresh(p) { return p && now() - p.ts < FRESH_MS; }
  function dedup(type, tweetId) {
    const key = type + ':' + (tweetId || '?');
    const t = now();
    if (key === lastSig.key && t - lastSig.ts < DEDUP_MS) return false;
    lastSig = { key, ts: t };
    return true;
  }

  function closestAnchor(node) {
    return node && node.closest ? node.closest(ANCHOR_SELECTOR) : null;
  }
  function closestArticle(node) {
    return node && node.closest ? node.closest('article[data-testid="tweet"]') : null;
  }

  // 引用入口：转发菜单展开后，命中 Quote 菜单项 / 跳转 compose 链接
  function isQuoteMenuItem(target) {
    const mi = target.closest && target.closest('[role="menuitem"], a[href*="/compose/post"]');
    if (!mi) return false;
    if (mi.matches('a[href*="/compose/post"]')) return true;
    return /quote|引用/i.test(mi.textContent || '');
  }

  // 落库
  async function commit(type, status, ctx, extra) {
    ctx = ctx || {};
    const rec = schema.makeRecord(Object.assign({
      type,
      status,
      handle: ctx.handle,
      name: ctx.name,
      tweetId: ctx.tweetId,
      tweetUrl: ctx.tweetUrl,
      summary: ctx.summary,
      pageUrl: location.href
    }, extra || {}));
    await storage.add(rec);
    return rec;
  }

  // DOM 翻转确认：toTestid 出现=翻转成功；找不到=失败；article 已脱离=无法判定(乐观)
  function confirmFlip(article, toTestid, cb) {
    setTimeout(() => {
      let ok = null;
      try {
        if (article && article.isConnected) {
          ok = !!article.querySelector(`[data-testid="${toTestid}"]`);
        }
      } catch (_) {}
      cb(ok); // true=已翻转 / false=未翻转 / null=无法判定
    }, CONFIRM_MS);
  }

  async function onClick(e) {
    try {
      const target = e.target;

      // 0) 引用入口（需在通用锚点判断之前）
      if (pendingRetweetMenu && isQuoteMenuItem(target)) {
        pendingQuote = { context: pendingRetweetMenu.context, ts: now() };
        pendingRetweetMenu = null;
        return;
      }

      const el = closestAnchor(target);
      if (!el) return;
      const testid = el.getAttribute('data-testid');
      const article = closestArticle(target);

      switch (testid) {
        // —— 点赞 ——
        case 'like': {
          const ctx = extractor.extractContext(article) || {};
          if (!dedup('like', ctx.tweetId)) break;
          const rec = await commit('like', 'pending', ctx);
          confirmFlip(article, 'unlike', (ok) =>
            storage.update(rec.id, { status: ok === false ? 'failed' : 'success' }));
          break;
        }
        case 'unlike': { // 撤销点赞
          const ctx = extractor.extractContext(article) || {};
          if (!dedup('like', ctx.tweetId)) break;
          const rec = await commit('like', 'pending', ctx);
          confirmFlip(article, 'like', (ok) =>
            storage.update(rec.id, { status: ok === false ? 'failed' : 'undo' }));
          break;
        }

        // —— 收藏 ——
        case 'bookmark': {
          const ctx = extractor.extractContext(article) || {};
          if (!dedup('bookmark', ctx.tweetId)) break;
          const rec = await commit('bookmark', 'pending', ctx);
          confirmFlip(article, 'removeBookmark', (ok) =>
            storage.update(rec.id, { status: ok === false ? 'failed' : 'success' }));
          break;
        }
        case 'removeBookmark': { // 撤销收藏
          const ctx = extractor.extractContext(article) || {};
          if (!dedup('bookmark', ctx.tweetId)) break;
          const rec = await commit('bookmark', 'pending', ctx);
          confirmFlip(article, 'bookmark', (ok) =>
            storage.update(rec.id, { status: ok === false ? 'failed' : 'undo' }));
          break;
        }

        // —— 转发（两步：开菜单 → 确认）——
        case 'retweet':
        case 'unretweet': {
          const ctx = extractor.extractContext(article);
          pendingRetweetMenu = { context: ctx, isUndo: testid === 'unretweet', ts: now() };
          break;
        }
        case 'retweetConfirm': {
          if (pendingRetweetMenu) {
            const c = pendingRetweetMenu.context; pendingRetweetMenu = null;
            if (dedup('retweet', c && c.tweetId)) await commit('retweet', 'success', c);
          }
          break;
        }
        case 'unretweetConfirm': {
          if (pendingRetweetMenu) {
            const c = pendingRetweetMenu.context; pendingRetweetMenu = null;
            if (dedup('retweet', c && c.tweetId)) await commit('retweet', 'undo', c);
          }
          break;
        }

        // —— 评论（两步：开回复框 → 发帖）——
        case 'reply': {
          const ctx = extractor.extractContext(article);
          if (ctx) pendingReply = { context: ctx, ts: now() };
          break;
        }

        // —— 发帖收尾：区分 引用 / 评论 ——
        case 'tweetButton':
        case 'tweetButtonInline': {
          const ta = document.querySelector('[data-testid="tweetTextarea_0"]');
          const text = ta ? (ta.innerText || '').trim() : '';
          if (fresh(pendingQuote)) {
            const c = pendingQuote.context; pendingQuote = null; pendingReply = null;
            if (dedup('quote', c && c.tweetId)) await commit('quote', 'success', c, { note: text });
          } else if (fresh(pendingReply)) {
            const c = pendingReply.context; pendingReply = null;
            if (dedup('reply', c && c.tweetId)) await commit('reply', 'success', c, { note: text });
          }
          // 既无 pending → 视为原创发帖，不记账
          break;
        }
      }
    } catch (err) {
      console.debug('[XIB] click handler error', err);
    }
  }

  XIB.capture = {
    start() {
      // 捕获阶段单监听：天然适配 SPA 动态加载，不随路由失效
      document.addEventListener('click', onClick, true);
      console.info('[XIB] capture started');
    }
  };
})();
