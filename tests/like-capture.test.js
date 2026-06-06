const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

class FakeElement {
  constructor(tagName, attrs = {}, text = '') {
    this.tagName = tagName.toLowerCase();
    this.attrs = { ...attrs };
    this.children = [];
    this.parentElement = null;
    this._text = text;
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join('');
  }

  get innerText() {
    return this.textContent;
  }

  get isConnected() {
    let node = this;
    while (node) {
      if (node.isDocument) return true;
      node = node.parentElement;
    }
    return false;
  }

  matches(selector) {
    return selector.split(',').some((part) => this.matchesOne(part.trim()));
  }

  matchesOne(selector) {
    if (selector === 'time' || selector === 'span') return this.tagName === selector;
    if (selector === '[role="menuitem"]') return this.getAttribute('role') === 'menuitem';

    let m = selector.match(/^\[data-testid\^="([^"]+)"\]$/);
    if (m) return (this.getAttribute('data-testid') || '').startsWith(m[1]);

    m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    if (m) return this.getAttribute('data-testid') === m[1];

    m = selector.match(/^article\[data-testid="([^"]+)"\]$/);
    if (m) return this.tagName === 'article' && this.getAttribute('data-testid') === m[1];

    m = selector.match(/^a\[href\*="([^"]+)"\]$/);
    if (m) return this.tagName === 'a' && (this.getAttribute('href') || '').includes(m[1]);

    return false;
  }

  closest(selector) {
    let node = this;
    while (node && !node.isDocument) {
      if (node.matches(selector)) return node;
      node = node.parentElement;
    }
    return null;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  querySelectorAll(selector) {
    const hits = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) hits.push(child);
        walk(child);
      }
    };
    walk(this);
    return hits;
  }
}

class FakeDocument extends FakeElement {
  constructor() {
    super('#document');
    this.isDocument = true;
    this.listeners = new Map();
    this.body = this.appendChild(new FakeElement('body'));
  }

  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(callback);
  }

  click(target) {
    for (const callback of this.listeners.get('click') || []) {
      callback({ target });
    }
  }

  keydown(target, props = {}) {
    for (const callback of this.listeners.get('keydown') || []) {
      callback(Object.assign({
        target,
        key: 'Enter',
        ctrlKey: true,
        metaKey: false
      }, props));
    }
  }
}

function el(tagName, attrs = {}, text = '') {
  return new FakeElement(tagName, attrs, text);
}

function append(parent, ...children) {
  for (const child of children) parent.appendChild(child);
  return parent;
}

function loadScript(context, relPath) {
  const fullPath = path.join(ROOT, relPath);
  const code = fs.readFileSync(fullPath, 'utf8');
  vm.runInContext(code, context, { filename: relPath });
}

function createHarness(options = {}) {
  const storageData = {};
  const document = new FakeDocument();
  const sandbox = {
    chrome: {
      storage: {
        local: {
          get(key, callback) {
            callback({ [key]: structuredClone(storageData[key]) });
          },
          set(next, callback) {
            Object.assign(storageData, structuredClone(next));
            if (callback) callback();
          }
        }
      }
    },
    console,
    document,
    location: { href: options.href || 'https://x.com/home' },
    setTimeout,
    clearTimeout
  };
  sandbox.window = sandbox;
  sandbox.XIB = {};

  const context = vm.createContext(sandbox);
  loadScript(context, 'src/common/schema.js');
  loadScript(context, 'src/common/storage.js');
  loadScript(context, 'src/content/extractor.js');
  loadScript(context, 'src/content/capture.js');
  loadScript(context, 'src/content/content.js');

  return { document, storageData };
}

function makeTweet(options = {}) {
  const article = el('article', { 'data-testid': 'tweet' });
  const name = append(
    el('div', { 'data-testid': 'User-Name' }),
    el('span', {}, 'Alice'),
    el('span', {}, '@alice')
  );
  const statusLink = append(
    el('a', { href: options.href || '/alice/status/1234567890123456789' }),
    el('time')
  );
  const text = el('div', { 'data-testid': 'tweetText' }, 'hello from x');
  const likeButton = el('button', { 'data-testid': 'like' });
  append(article, name, statusLink, text, likeButton);

  return { article, likeButton };
}

function makeActionTweet(testid = 'like') {
  const { article, likeButton } = makeTweet();
  likeButton.setAttribute('data-testid', testid);
  return { article, actionButton: likeButton };
}

function addComposer(document, text, buttonTestid = 'tweetButton') {
  const composer = el('div', { 'data-testid': 'composer' });
  const textarea = el('div', { 'data-testid': 'tweetTextarea_0' }, text);
  const tweetButton = el('button', { 'data-testid': buttonTestid });
  append(composer, textarea, tweetButton);
  document.body.appendChild(composer);
  return { textarea, tweetButton };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('records a successful like after the tweet action flips to unlike', async () => {
  const { document, storageData } = createHarness();
  const { article, likeButton } = makeTweet();
  document.body.appendChild(article);

  document.click(likeButton);
  setTimeout(() => likeButton.setAttribute('data-testid', 'unlike'), 20);

  await wait(900);

  assert.equal(storageData.xib_records.length, 1);
  assert.match(storageData.xib_records[0].id, /^xib-/);
  assert.equal(storageData.xib_records[0].type, 'like');
  assert.equal(storageData.xib_records[0].status, 'success');
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
  assert.equal(storageData.xib_records[0].targetName, 'Alice');
  assert.equal(storageData.xib_records[0].tweetId, '1234567890123456789');
  assert.equal(storageData.xib_records[0].tweetUrl, 'https://x.com/alice/status/1234567890123456789');
  assert.equal(storageData.xib_records[0].summary, 'hello from x');
  assert.equal(storageData.xib_records[0].pageUrl, 'https://x.com/home');
});

test('waits long enough for a delayed like button flip before marking it successful', async () => {
  const { document, storageData } = createHarness();
  const { article, likeButton } = makeTweet();
  document.body.appendChild(article);

  document.click(likeButton);
  setTimeout(() => likeButton.setAttribute('data-testid', 'unlike'), 1400);

  await wait(1700);

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'like');
  assert.equal(storageData.xib_records[0].status, 'success');
});

test('keeps a like record even when the button flip cannot be confirmed', async () => {
  const { document, storageData } = createHarness();
  const { article, likeButton } = makeTweet();
  document.body.appendChild(article);

  document.click(likeButton);
  await wait(3200);

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'like');
  assert.equal(storageData.xib_records[0].status, 'success');
});

test('extracts tweet context from absolute status links', async () => {
  const { document, storageData } = createHarness();
  const { article, likeButton } = makeTweet({
    href: 'https://x.com/alice/status/1234567890123456789?ref=home'
  });
  document.body.appendChild(article);

  document.click(likeButton);
  setTimeout(() => likeButton.setAttribute('data-testid', 'unlike'), 20);
  await wait(900);

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
  assert.equal(storageData.xib_records[0].tweetId, '1234567890123456789');
  assert.equal(storageData.xib_records[0].tweetUrl, 'https://x.com/alice/status/1234567890123456789');
});

test('records an unlike as a like undo after the tweet action flips back to like', async () => {
  const { document, storageData } = createHarness();
  const { article, actionButton } = makeActionTweet('unlike');
  document.body.appendChild(article);

  document.click(actionButton);
  setTimeout(() => actionButton.setAttribute('data-testid', 'like'), 20);

  await wait(900);

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'like');
  assert.equal(storageData.xib_records[0].status, 'undo');
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
});

test('records a bookmark after the tweet action flips to removeBookmark', async () => {
  const { document, storageData } = createHarness();
  const { article, actionButton } = makeActionTweet('bookmark');
  document.body.appendChild(article);

  document.click(actionButton);
  setTimeout(() => actionButton.setAttribute('data-testid', 'removeBookmark'), 20);

  await wait(900);

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'bookmark');
  assert.equal(storageData.xib_records[0].status, 'success');
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
});

test('records removing a bookmark as a bookmark undo', async () => {
  const { document, storageData } = createHarness();
  const { article, actionButton } = makeActionTweet('removeBookmark');
  document.body.appendChild(article);

  document.click(actionButton);
  setTimeout(() => actionButton.setAttribute('data-testid', 'bookmark'), 20);

  await wait(900);

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'bookmark');
  assert.equal(storageData.xib_records[0].status, 'undo');
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
});

test('records a retweet after opening the retweet menu and confirming', async () => {
  const { document, storageData } = createHarness();
  const { article, actionButton } = makeActionTweet('retweet');
  const confirmButton = el('button', { 'data-testid': 'retweetConfirm' });
  document.body.appendChild(article);
  document.body.appendChild(confirmButton);

  document.click(actionButton);
  document.click(confirmButton);
  await wait();

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'retweet');
  assert.equal(storageData.xib_records[0].status, 'success');
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
});

test('records undoing a retweet after opening the unretweet menu and confirming', async () => {
  const { document, storageData } = createHarness();
  const { article, actionButton } = makeActionTweet('unretweet');
  const confirmButton = el('button', { 'data-testid': 'unretweetConfirm' });
  document.body.appendChild(article);
  document.body.appendChild(confirmButton);

  document.click(actionButton);
  document.click(confirmButton);
  await wait();

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'retweet');
  assert.equal(storageData.xib_records[0].status, 'undo');
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
});

test('records a reply when the reply composer is submitted', async () => {
  const { document, storageData } = createHarness();
  const { article, actionButton } = makeActionTweet('reply');
  document.body.appendChild(article);
  const { tweetButton } = addComposer(document, 'reply text', 'tweetButtonInline');

  document.click(actionButton);
  document.click(tweetButton);
  await wait();

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'reply');
  assert.equal(storageData.xib_records[0].status, 'success');
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
  assert.equal(storageData.xib_records[0].note, 'reply text');
});

test('reads reply text from the submitted composer instead of the first page composer', async () => {
  const { document, storageData } = createHarness();
  const { article, actionButton } = makeActionTweet('reply');
  document.body.appendChild(el('div', { 'data-testid': 'tweetTextarea_0' }, 'top composer text'));
  document.body.appendChild(article);
  const { tweetButton } = addComposer(document, 'actual reply text', 'tweetButton');

  document.click(actionButton);
  document.click(tweetButton);
  await wait();

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'reply');
  assert.equal(storageData.xib_records[0].status, 'success');
  assert.equal(storageData.xib_records[0].note, 'actual reply text');
});

test('records a direct reply submitted from a tweet detail page without clicking reply first', async () => {
  const { document, storageData } = createHarness({
    href: 'https://x.com/alice/status/1234567890123456789'
  });
  const { article } = makeActionTweet('like');
  document.body.appendChild(article);
  const { tweetButton } = addComposer(document, 'direct detail reply', 'tweetButtonInline');

  document.click(tweetButton);
  await wait();

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'reply');
  assert.equal(storageData.xib_records[0].status, 'success');
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
  assert.equal(storageData.xib_records[0].tweetId, '1234567890123456789');
  assert.equal(storageData.xib_records[0].note, 'direct detail reply');
});

test('records a reply submitted with the keyboard shortcut', async () => {
  const { document, storageData } = createHarness();
  const { article, actionButton } = makeActionTweet('reply');
  document.body.appendChild(article);
  const { textarea } = addComposer(document, 'keyboard reply text', 'tweetButtonInline');

  document.click(actionButton);
  document.keydown(textarea, { key: 'Enter', metaKey: true, ctrlKey: false });
  await wait();

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'reply');
  assert.equal(storageData.xib_records[0].status, 'success');
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
  assert.equal(storageData.xib_records[0].note, 'keyboard reply text');
});

test('records a quote when the quote menu item opens a composer and it is submitted', async () => {
  const { document, storageData } = createHarness();
  const { article, actionButton } = makeActionTweet('retweet');
  const quoteMenuItem = el('div', { role: 'menuitem' }, 'Quote');
  document.body.appendChild(article);
  document.body.appendChild(quoteMenuItem);
  const { tweetButton } = addComposer(document, 'quote text');

  document.click(actionButton);
  document.click(quoteMenuItem);
  document.click(tweetButton);
  await wait();

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'quote');
  assert.equal(storageData.xib_records[0].status, 'success');
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
  assert.equal(storageData.xib_records[0].note, 'quote text');
});

test('records a quote when the quote entry is a compose link', async () => {
  const { document, storageData } = createHarness();
  const { article, actionButton } = makeActionTweet('retweet');
  const quoteLink = el('a', { href: '/compose/post?quoted_tweet_id=1234567890123456789' }, '');
  document.body.appendChild(article);
  document.body.appendChild(quoteLink);
  const { tweetButton } = addComposer(document, 'quote via link');

  document.click(actionButton);
  document.click(quoteLink);
  document.click(tweetButton);
  await wait();

  assert.equal(storageData.xib_records.length, 1);
  assert.equal(storageData.xib_records[0].type, 'quote');
  assert.equal(storageData.xib_records[0].status, 'success');
  assert.equal(storageData.xib_records[0].targetHandle, 'alice');
  assert.equal(storageData.xib_records[0].note, 'quote via link');
});
