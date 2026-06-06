// storage.js — chrome.storage.local 封装。
// 通过串行写队列(chain)保证 read-modify-write 不发生竞态。
window.XIB = window.XIB || {};
(function () {
  const KEY = 'xib_records';
  const DEBUG_KEY = 'xib_debug_events';
  const DEBUG_LIMIT = 80;
  let chain = Promise.resolve();
  let debugChain = Promise.resolve();

  function getKey(key) {
    return new Promise((resolve) => {
      chrome.storage.local.get(key, (o) => resolve((o && o[key]) || []));
    });
  }

  function setKey(key, arr) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: arr }, () => resolve());
    });
  }

  // 把写操作串行化，避免并发 push 互相覆盖
  function enqueue(fn) {
    const next = chain.then(fn, fn);
    // 防止链上未捕获异常中断后续写入
    chain = next.catch(() => {});
    return next;
  }
  function enqueueDebug(fn) {
    const next = debugChain.then(fn, fn);
    debugChain = next.catch(() => {});
    return next;
  }

  XIB.storage = {
    getAll() {
      return getKey(KEY);
    },

    getDebug() {
      return getKey(DEBUG_KEY);
    },

    add(rec) {
      return enqueue(async () => {
        const a = await getKey(KEY);
        a.push(rec);
        await setKey(KEY, a);
        return rec;
      });
    },

    update(id, patch) {
      return enqueue(async () => {
        const a = await getKey(KEY);
        const i = a.findIndex((r) => r.id === id);
        if (i >= 0) {
          a[i] = Object.assign({}, a[i], patch);
          await setKey(KEY, a);
        }
        return a[i];
      });
    },

    remove(id) {
      return enqueue(async () => {
        const a = await getKey(KEY);
        await setKey(KEY, a.filter((r) => r.id !== id));
      });
    },

    clear() {
      return enqueue(async () => {
        await setKey(KEY, []);
      });
    },

    debug(event) {
      return enqueueDebug(async () => {
        const a = await getKey(DEBUG_KEY);
        a.push(Object.assign({
          id: 'xib-debug-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
          createdAt: Date.now()
        }, event || {}));
        await setKey(DEBUG_KEY, a.slice(-DEBUG_LIMIT));
      });
    },

    clearDebug() {
      return enqueueDebug(async () => {
        await setKey(DEBUG_KEY, []);
      });
    }
  };
})();
