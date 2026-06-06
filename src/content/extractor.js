// extractor.js — 从一条推文的 <article> 中抽取目标上下文。
// 策略：以 /handle/status/ID 链接为最稳锚点解析 handle + tweetId；
// 显示名取 User-Name 区域，正文取 tweetText。
window.XIB = window.XIB || {};
(function () {
  const ORIGIN = 'https://x.com';

  function parseStatusLink(article) {
    // 优先选包裹 <time> 的那个状态链接（即推文本身的时间戳永久链接）
    const links = article.querySelectorAll('a[href*="/status/"]');
    let best = null;
    for (const a of links) {
      const href = a.getAttribute('href') || '';
      const m = href.match(/^(?:https?:\/\/(?:x|twitter)\.com)?\/([^/]+)\/status\/(\d+)/);
      if (!m) continue;
      const cleanPath = href.replace(/^https?:\/\/(?:x|twitter)\.com/, '').split('?')[0];
      const hit = {
        handle: m[1],
        tweetId: m[2],
        tweetUrl: ORIGIN + cleanPath,
        hasTime: !!a.querySelector('time')
      };
      if (hit.hasTime) return hit; // 最佳
      if (!best) best = hit;
    }
    return best;
  }

  function parseName(article) {
    const un = article.querySelector('[data-testid="User-Name"]');
    if (!un) return '';
    // 显示名 = 第一个非 @handle、非分隔符的 span 文本
    const spans = un.querySelectorAll('span');
    for (const s of spans) {
      const t = (s.textContent || '').trim();
      if (t && !t.startsWith('@') && t !== '·') return t;
    }
    return '';
  }

  function parseSummary(article) {
    const tt = article.querySelector('[data-testid="tweetText"]');
    return tt ? (tt.textContent || '').trim() : '';
  }

  XIB.extractor = {
    /**
     * @param {Element|null} article  article[data-testid="tweet"]
     * @returns {object|null} { handle, name, tweetId, tweetUrl, summary }
     */
    extractContext(article) {
      if (!article) return null;
      const link = parseStatusLink(article) || {};
      const handle = link.handle || '';
      return {
        handle,
        name: parseName(article) || handle,
        tweetId: link.tweetId || '',
        tweetUrl: link.tweetUrl || '',
        summary: parseSummary(article)
      };
    }
  };
})();
