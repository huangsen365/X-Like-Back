// schema.js — 数据工厂与中文标签字典。content script 与 popup 共用。
window.XIB = window.XIB || {};
(function () {
  function uuid() {
    return 'xib-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  // 操作类型 / 状态 的中文标签
  const TYPE_LABELS = {
    like: '点赞',
    retweet: '转发',
    reply: '评论',
    quote: '引用',
    bookmark: '收藏'
  };
  const STATUS_LABELS = {
    success: '成功',
    undo: '撤销',
    pending: '待确认',
    failed: '失败'
  };

  XIB.schema = {
    VERSION: 1,
    TYPE_LABELS,
    STATUS_LABELS,
    TYPES: Object.keys(TYPE_LABELS),
    STATUSES: Object.keys(STATUS_LABELS),

    /**
     * 构造一条标准互动记录。
     * @param {object} p 字段：type, status, handle, name, tweetId, tweetUrl, summary, pageUrl, note, createdAt
     */
    makeRecord(p) {
      return {
        id: uuid(),
        type: p.type,
        status: p.status || 'pending',
        createdAt: p.createdAt || Date.now(),
        targetHandle: String(p.handle || '').replace(/^@/, ''),
        targetName: p.name || p.handle || '',
        tweetId: p.tweetId || '',
        tweetUrl: p.tweetUrl || '',
        summary: (p.summary || '').slice(0, 280),
        pageUrl: p.pageUrl || '',
        note: (p.note || '').slice(0, 500),
        meta: { source: 'x.com', v: 1 }
      };
    }
  };
})();
