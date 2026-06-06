const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

class FakeClassList {
  constructor(initial = '') {
    this.set = new Set(initial.split(/\s+/).filter(Boolean));
  }

  add(name) {
    this.set.add(name);
  }

  remove(name) {
    this.set.delete(name);
  }

  toggle(name, force) {
    const shouldAdd = force == null ? !this.set.has(name) : force;
    if (shouldAdd) this.add(name);
    else this.remove(name);
  }
}

class FakeElement {
  constructor(id, options = {}) {
    this.id = id;
    this.value = options.value || '';
    this.dataset = options.dataset || {};
    this.classList = new FakeClassList(options.className || '');
    this.listeners = new Map();
    this.innerHTML = '';
    this.textContent = '';
  }

  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(callback);
  }
}

class FakeDocument {
  constructor() {
    this.listeners = new Map();
    this.elements = new Map();
    this.tabs = [
      new FakeElement('tab-records', { dataset: { tab: 'records' }, className: 'tab active' }),
      new FakeElement('tab-stats', { dataset: { tab: 'stats' }, className: 'tab' }),
      new FakeElement('tab-debug', { dataset: { tab: 'debug' }, className: 'tab' })
    ];

    [
      ['totalLine'],
      ['liveLine'],
      ['fHandle'],
      ['fType'],
      ['fRange', { value: 'all' }],
      ['recordList'],
      ['statsList'],
      ['debugList'],
      ['tabRecords'],
      ['tabStats', { className: 'hidden' }],
      ['tabDebug', { className: 'hidden' }],
      ['btnJson'],
      ['btnCsv'],
      ['btnClear'],
      ['btnDebugClear']
    ].forEach(([id, options]) => this.elements.set(id, new FakeElement(id, options)));
  }

  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(callback);
  }

  dispatch(type) {
    for (const callback of this.listeners.get(type) || []) callback();
  }

  getElementById(id) {
    return this.elements.get(id) || null;
  }

  querySelectorAll(selector) {
    if (selector === '.tab') return this.tabs;
    return [];
  }

  createElement() {
    return new FakeElement('created');
  }
}

function loadScript(context, relPath) {
  const fullPath = path.join(ROOT, relPath);
  const code = fs.readFileSync(fullPath, 'utf8');
  vm.runInContext(code, context, { filename: relPath });
}

function createHarness(initialRecords = []) {
  const storageData = { xib_records: structuredClone(initialRecords) };
  const listeners = [];
  const intervals = [];
  const document = new FakeDocument();
  const sandbox = {
    chrome: {
      storage: {
        local: {
          get(key, callback) {
            callback({ [key]: structuredClone(storageData[key]) });
          },
          set(next, callback) {
            const changes = {};
            for (const [key, newValue] of Object.entries(next)) {
              changes[key] = {
                oldValue: structuredClone(storageData[key]),
                newValue: structuredClone(newValue)
              };
              storageData[key] = structuredClone(newValue);
            }
            if (callback) callback();
            for (const listener of listeners) listener(changes, 'local');
          }
        },
        onChanged: {
          addListener(callback) {
            listeners.push(callback);
          }
        }
      }
    },
    Blob,
    URL: {
      createObjectURL() { return 'blob:test'; },
      revokeObjectURL() {}
    },
    confirm() { return false; },
    console,
    document,
    setTimeout,
    clearTimeout,
    setInterval(callback, ms) {
      intervals.push({ callback, ms });
      return intervals.length;
    },
    clearInterval() {}
  };
  sandbox.window = sandbox;
  sandbox.XIB = {};

  const context = vm.createContext(sandbox);
  loadScript(context, 'src/common/schema.js');
  loadScript(context, 'src/common/storage.js');
  loadScript(context, 'src/popup/popup.js');

  return { context, document, intervals, storageData };
}

function wait(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('refreshes the side panel when xib_records changes in storage', async () => {
  const { context, document } = createHarness();
  document.dispatch('DOMContentLoaded');
  await wait();

  assert.equal(document.getElementById('totalLine').textContent, '共 0 条记录 · 当前筛选 0 条');
  assert.match(document.getElementById('recordList').innerHTML, /暂无记录/);

  context.chrome.storage.local.set({
    xib_records: [{
      id: 'xib-test',
      type: 'like',
      status: 'success',
      createdAt: Date.now(),
      targetHandle: 'alice',
      targetName: 'Alice',
      tweetId: '123',
      tweetUrl: 'https://x.com/alice/status/123',
      summary: 'hello from x',
      note: '',
      pageUrl: 'https://x.com/home'
    }]
  });
  await wait();

  assert.equal(document.getElementById('totalLine').textContent, '共 1 条记录 · 当前筛选 1 条');
  assert.match(document.getElementById('liveLine').textContent, /实时更新中 · 最近刷新 \d{2}:\d{2}:\d{2}/);
  assert.match(document.getElementById('recordList').innerHTML, /点赞/);
  assert.match(document.getElementById('recordList').innerHTML, /Alice/);
  assert.match(document.getElementById('recordList').innerHTML, /@alice/);
  assert.match(document.getElementById('recordList').innerHTML, /成功/);
  assert.match(document.getElementById('statsList').innerHTML, /点赞 1/);
});

test('falls back to periodic storage sync if an onChanged event is missed', async () => {
  const { document, intervals, storageData } = createHarness();
  document.dispatch('DOMContentLoaded');
  await wait();

  storageData.xib_records = [{
    id: 'xib-missed-event',
    type: 'bookmark',
    status: 'success',
    createdAt: Date.now(),
    targetHandle: 'bob',
    targetName: 'Bob',
    tweetId: '456',
    tweetUrl: 'https://x.com/bob/status/456',
    summary: 'bookmarked',
    note: '',
    pageUrl: 'https://x.com/home'
  }];

  assert.equal(intervals.length, 1);
  assert.equal(intervals[0].ms, 1500);
  await intervals[0].callback();

  assert.equal(document.getElementById('totalLine').textContent, '共 1 条记录 · 当前筛选 1 条');
  assert.match(document.getElementById('recordList').innerHTML, /收藏/);
  assert.match(document.getElementById('recordList').innerHTML, /Bob/);
});
