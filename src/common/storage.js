// storage.js — chrome.storage.local 封装。
// 通过串行写队列(chain)保证 read-modify-write 不发生竞态。
window.XIB = window.XIB || {};
(function () {
  const KEY = 'xib_records';
  let chain = Promise.resolve();

  function getAll() {
    return new Promise((resolve) => {
      chrome.storage.local.get(KEY, (o) => resolve((o && o[KEY]) || []));
    });
  }

  function setAll(arr) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [KEY]: arr }, () => resolve());
    });
  }

  // 把写操作串行化，避免并发 push 互相覆盖
  function enqueue(fn) {
    const next = chain.then(fn, fn);
    // 防止链上未捕获异常中断后续写入
    chain = next.catch(() => {});
    return next;
  }

  XIB.storage = {
    getAll,

    add(rec) {
      return enqueue(async () => {
        const a = await getAll();
        a.push(rec);
        await setAll(a);
        return rec;
      });
    },

    update(id, patch) {
      return enqueue(async () => {
        const a = await getAll();
        const i = a.findIndex((r) => r.id === id);
        if (i >= 0) {
          a[i] = Object.assign({}, a[i], patch);
          await setAll(a);
        }
        return a[i];
      });
    },

    remove(id) {
      return enqueue(async () => {
        const a = await getAll();
        await setAll(a.filter((r) => r.id !== id));
      });
    },

    clear() {
      return enqueue(async () => {
        await setAll([]);
      });
    }
  };
})();
