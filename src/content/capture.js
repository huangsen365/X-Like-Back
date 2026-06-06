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
  const COMPOSER_TEXT_SELECTOR = '[data-testid^="tweetTextarea_"]';

  const FRESH_MS = 10 * 60 * 1000; // 评论/引用收尾的新鲜度窗口
  const DEDUP_MS = 1500;           // 同 (type,tweetId) 去重窗口
  const CONFIRM_TIMEOUT_MS = 3000; // DOM 翻转确认最长等待
  const CONFIRM_INTERVAL_MS = 150; // DOM 翻转轮询间隔

  // —— 多步操作的暂存状态 ——
  let pendingRetweetMenu = null; // { context, isUndo, ts } 转发/撤销转发菜单已打开
  let pendingReply = null;       // { context, ts } 回复框已打开
  let pendingQuote = null;       // { context, ts } 引用编辑器已打开
  let started = false;
  let lastMissDebugAt = 0;

  // —— 去重 ——
  let lastSig = { key: '', ts: 0 };
  function now() { return Date.now(); }
  function fresh(p) { return p && now() - p.ts < FRESH_MS; }
  function dedup(type, tweetId) {
    if (!tweetId) return true;
    const key = type + ':' + (tweetId || '?');
    const t = now();
    if (key === lastSig.key && t - lastSig.ts < DEDUP_MS) {
      debug('dedup_suppressed', { type, tweetId });
      return false;
    }
    lastSig = { key, ts: t };
    return true;
  }
  function debug(stage, data) {
    if (!storage.debug) return;
    storage.debug(Object.assign({
      stage,
      pageUrl: location.href
    }, data || {})).catch(() => {});
  }
  function describeElement(node) {
    if (!node) return {};
    const el = node.getAttribute ? node : node.parentElement;
    if (!el) return {};
    return {
      tag: (el.tagName || '').toLowerCase(),
      testid: el.getAttribute && el.getAttribute('data-testid') || '',
      role: el.getAttribute && el.getAttribute('role') || '',
      ariaLabel: el.getAttribute && el.getAttribute('aria-label') || '',
      text: ((el.innerText || el.textContent || '').trim()).slice(0, 80)
    };
  }
  function closestCandidate(node) {
    return node && node.closest ? node.closest('[data-testid],button,[role="button"],a') : null;
  }

  function closestAnchor(node) {
    return node && node.closest ? node.closest(ANCHOR_SELECTOR) : null;
  }
  function closestArticle(node) {
    return node && node.closest ? node.closest('article[data-testid="tweet"]') : null;
  }
  function parseStatusFromUrl(url) {
    const m = String(url || '').match(/https?:\/\/(?:x|twitter)\.com\/([^/?#]+)\/status\/(\d+)/);
    if (!m) return null;
    return {
      handle: m[1],
      tweetId: m[2],
      tweetUrl: 'https://x.com/' + m[1] + '/status/' + m[2]
    };
  }
  function contextFromPageStatus() {
    const page = parseStatusFromUrl(location.href);
    if (!page) return null;
    const articles = Array.from(document.querySelectorAll('article[data-testid="tweet"]'));
    for (const article of articles) {
      const ctx = extractor.extractContext(article);
      if (ctx && ctx.tweetId === page.tweetId) return ctx;
    }
    return {
      handle: page.handle,
      name: page.handle,
      tweetId: page.tweetId,
      tweetUrl: page.tweetUrl,
      summary: ''
    };
  }
  function textOf(node) {
    return node ? ((node.innerText || node.textContent || node.value || '').trim()) : '';
  }
  function composerTextFromSubmit(submitEl) {
    let node = submitEl;
    while (node && node !== document && node !== document.body) {
      if (node.querySelectorAll) {
        const boxes = Array.from(node.querySelectorAll(COMPOSER_TEXT_SELECTOR));
        const text = boxes.map(textOf).filter(Boolean).join('\n').trim();
        if (text) return text;
      }
      node = node.parentElement;
    }

    // 兜底：回复/引用 composer 通常是后来挂载的，优先取最后一个有内容的编辑框。
    const allBoxes = Array.from(document.querySelectorAll(COMPOSER_TEXT_SELECTOR));
    for (let i = allBoxes.length - 1; i >= 0; i--) {
      const text = textOf(allBoxes[i]);
      if (text) return text;
    }
    return '';
  }
  async function finishSubmit(submitEl, testid) {
    const text = composerTextFromSubmit(submitEl);
    if (fresh(pendingQuote)) {
      const c = pendingQuote.context; pendingQuote = null; pendingReply = null;
      if (dedup('quote', c && c.tweetId)) await commit('quote', 'success', c, { note: text });
    } else if (fresh(pendingReply)) {
      const c = pendingReply.context; pendingReply = null;
      if (dedup('reply', c && c.tweetId)) await commit('reply', 'success', c, { note: text });
    } else {
      const inferred = contextFromPageStatus();
      if (text && inferred && dedup('reply', inferred.tweetId)) {
        debug('reply_inferred_from_page', { testid, tweetId: inferred.tweetId, handle: inferred.handle });
        await commit('reply', 'success', inferred, { note: text });
      } else {
        debug('submit_without_pending', { testid, noteLength: text.length });
      }
    }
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
    debug('record_added', {
      type: rec.type,
      status: rec.status,
      id: rec.id,
      tweetId: rec.tweetId,
      handle: rec.targetHandle,
      noteLength: (rec.note || '').length
    });
    return rec;
  }
  function updateOptimisticFlip(rec, ok, status) {
    if (ok === false) {
      debug('flip_unconfirmed', {
        type: rec.type,
        status,
        id: rec.id,
        tweetId: rec.tweetId,
        handle: rec.targetHandle
      });
    }
    storage.update(rec.id, { status });
  }

  // DOM 翻转确认：toTestid 出现=翻转成功；找不到=失败；article 已脱离=无法判定(乐观)
  function confirmFlip(article, toTestid, cb) {
    const startedAt = now();
    function check() {
      let ok = null;
      try {
        if (article && article.isConnected) {
          ok = !!article.querySelector(`[data-testid="${toTestid}"]`);
        }
      } catch (_) {}
      if (ok === true || ok === null || now() - startedAt >= CONFIRM_TIMEOUT_MS) {
        cb(ok); // true=已翻转 / false=未翻转 / null=无法判定
        return;
      }
      setTimeout(check, CONFIRM_INTERVAL_MS);
    }
    setTimeout(check, CONFIRM_INTERVAL_MS);
  }

  async function onClick(e) {
    try {
      const target = e.target;

      // 0) 引用入口（需在通用锚点判断之前）
      if (pendingRetweetMenu && isQuoteMenuItem(target)) {
        debug('quote_menu_item', {
          target: describeElement(target),
          tweetId: pendingRetweetMenu.context && pendingRetweetMenu.context.tweetId,
          handle: pendingRetweetMenu.context && pendingRetweetMenu.context.handle
        });
        pendingQuote = { context: pendingRetweetMenu.context, ts: now() };
        pendingRetweetMenu = null;
        return;
      }

      const el = closestAnchor(target);
      if (!el) {
        const candidate = closestCandidate(target);
        if (candidate && now() - lastMissDebugAt > 2000) {
          lastMissDebugAt = now();
          debug('candidate_missed', { target: describeElement(candidate) });
        }
        return;
      }
      const testid = el.getAttribute('data-testid');
      const article = closestArticle(target);
      debug('anchor_click', {
        testid,
        articleFound: !!article,
        target: describeElement(el)
      });

      switch (testid) {
        // —— 点赞 ——
        case 'like': {
          const ctx = extractor.extractContext(article) || {};
          if (!dedup('like', ctx.tweetId)) break;
          const rec = await commit('like', 'pending', ctx);
          confirmFlip(article, 'unlike', (ok) =>
            updateOptimisticFlip(rec, ok, 'success'));
          break;
        }
        case 'unlike': { // 撤销点赞
          const ctx = extractor.extractContext(article) || {};
          if (!dedup('like', ctx.tweetId)) break;
          const rec = await commit('like', 'pending', ctx);
          confirmFlip(article, 'like', (ok) =>
            updateOptimisticFlip(rec, ok, 'undo'));
          break;
        }

        // —— 收藏 ——
        case 'bookmark': {
          const ctx = extractor.extractContext(article) || {};
          if (!dedup('bookmark', ctx.tweetId)) break;
          const rec = await commit('bookmark', 'pending', ctx);
          confirmFlip(article, 'removeBookmark', (ok) =>
            updateOptimisticFlip(rec, ok, 'success'));
          break;
        }
        case 'removeBookmark': { // 撤销收藏
          const ctx = extractor.extractContext(article) || {};
          if (!dedup('bookmark', ctx.tweetId)) break;
          const rec = await commit('bookmark', 'pending', ctx);
          confirmFlip(article, 'bookmark', (ok) =>
            updateOptimisticFlip(rec, ok, 'undo'));
          break;
        }

        // —— 转发（两步：开菜单 → 确认）——
        case 'retweet':
        case 'unretweet': {
          const ctx = extractor.extractContext(article);
          if (!ctx || !ctx.tweetId) debug('retweet_context_missing', { testid });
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
          if (!ctx || !ctx.tweetId) debug('reply_context_missing', { testid });
          if (ctx) pendingReply = { context: ctx, ts: now() };
          break;
        }

        // —— 发帖收尾：区分 引用 / 评论 ——
        case 'tweetButton':
        case 'tweetButtonInline': {
          await finishSubmit(el, testid);
          break;
        }
      }
    } catch (err) {
      console.debug('[XIB] click handler error', err);
    }
  }
  function onKeydown(e) {
    try {
      if (e.key !== 'Enter' || (!e.ctrlKey && !e.metaKey)) return;
      const target = e.target;
      if (!target || !target.closest || !target.closest(COMPOSER_TEXT_SELECTOR)) return;
      setTimeout(() => finishSubmit(target, 'keyboardSubmit'), 0);
    } catch (err) {
      console.debug('[XIB] key handler error', err);
    }
  }

  XIB.capture = {
    start() {
      if (started || XIB.captureStarted) return;
      started = true;
      XIB.captureStarted = true;
      // 捕获阶段单监听：天然适配 SPA 动态加载，不随路由失效
      document.addEventListener('click', onClick, true);
      document.addEventListener('keydown', onKeydown, true);
      debug('capture_started', { userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent });
      console.info('[XIB] capture started');
    }
  };
})();
