// popup.js — 面板逻辑：列表 / 三维筛选 / 账号统计 / 导出。
(function () {
  const { TYPE_LABELS, STATUS_LABELS } = window.XIB.schema;
  const storage = window.XIB.storage;

  const $ = (id) => document.getElementById(id);
  const AUTO_SYNC_MS = 1500;
  let allRecords = [];
  let debugEvents = [];
  let recordsSignature = '';
  let debugSignature = '';

  // —— 时间范围 ——
  function rangeStart(key) {
    const d = new Date();
    if (key === 'today') { d.setHours(0, 0, 0, 0); return d.getTime(); }
    if (key === '7d') return Date.now() - 7 * 864e5;
    if (key === '30d') return Date.now() - 30 * 864e5;
    return 0;
  }

  function applyFilters() {
    const h = $('fHandle').value.trim().replace(/^@/, '').toLowerCase();
    const type = $('fType').value;
    const from = rangeStart($('fRange').value);
    return allRecords.filter((r) => {
      if (h && !r.targetHandle.toLowerCase().includes(h)) return false;
      if (type && r.type !== type) return false;
      if (r.createdAt < from) return false;
      return true;
    });
  }

  function fmtTime(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function fmtClock(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function normalizeRecords(records) {
    return Array.isArray(records) ? records.filter(Boolean) : [];
  }
  function makeSignature(records) {
    return `${records.length}:${records.map((r) => `${r.id || ''}:${r.status || ''}`).join('|')}`;
  }
  function setRecords(records, force) {
    const next = normalizeRecords(records);
    const sig = makeSignature(next);
    if (!force && sig === recordsSignature) return;
    allRecords = next;
    recordsSignature = sig;
    renderAll();
  }
  function setDebugEvents(events, force) {
    const next = normalizeRecords(events);
    const sig = makeSignature(next);
    if (!force && sig === debugSignature) return;
    debugEvents = next;
    debugSignature = sig;
    renderDebug();
  }
  async function syncFromStorage(force) {
    setRecords(await storage.getAll(), force);
  }
  async function syncDebugFromStorage(force) {
    if (storage.getDebug) setDebugEvents(await storage.getDebug(), force);
  }

  // —— 渲染：记录列表 ——
  function renderRecords() {
    const rows = applyFilters().sort((a, b) => b.createdAt - a.createdAt);
    const box = $('recordList');
    if (!rows.length) { box.innerHTML = '<div class="empty">暂无记录。去 X 上正常互动即可被自动记录。</div>'; return; }
    box.innerHTML = rows.map((r) => `
      <div class="item">
        <span class="badge b-${r.type}">${TYPE_LABELS[r.type] || r.type}</span>
        <div>
          <div><span class="who">${esc(r.targetName)}</span>
            <span class="handle">@${esc(r.targetHandle)}</span></div>
          ${r.summary ? `<div class="summary">${esc(r.summary)}</div>` : ''}
          ${r.note ? `<div class="note">我：${esc(r.note)}</div>` : ''}
          <div class="meta-row">
            <span>${fmtTime(r.createdAt)}</span>
            ${r.tweetUrl ? `<a href="${esc(r.tweetUrl)}" target="_blank" rel="noopener">原文 ↗</a>` : ''}
          </div>
        </div>
        <span class="status s-${r.status}">${STATUS_LABELS[r.status] || r.status}</span>
      </div>`).join('');
  }

  // —— 渲染：按账号统计「我的投入」——
  function renderStats() {
    const rows = applyFilters();
    const map = new Map(); // handle -> { name, total, byType }
    for (const r of rows) {
      if (r.status === 'undo' || r.status === 'failed') continue; // 只统计有效投入
      const k = r.targetHandle || '(unknown)';
      if (!map.has(k)) map.set(k, { name: r.targetName, total: 0, byType: {} });
      const o = map.get(k);
      o.total++;
      o.byType[r.type] = (o.byType[r.type] || 0) + 1;
      if (r.targetName) o.name = r.targetName;
    }
    const list = [...map.entries()].sort((a, b) => b[1].total - a[1].total);
    const box = $('statsList');
    if (!list.length) { box.innerHTML = '<div class="empty">暂无统计数据。</div>'; return; }
    box.innerHTML = list.map(([handle, o]) => {
      const parts = Object.keys(TYPE_LABELS)
        .filter((t) => o.byType[t])
        .map((t) => `${TYPE_LABELS[t]} ${o.byType[t]}`)
        .join(' · ');
      return `
        <div class="stat-item">
          <div>
            <div><span class="who">${esc(o.name)}</span>
              <span class="handle">@${esc(handle)}</span></div>
            <div class="stat-counts">${parts}</div>
          </div>
          <div class="stat-total">${o.total}</div>
        </div>`;
    }).join('');
  }

  function renderDebug() {
    const box = $('debugList');
    if (!box) return;
    const rows = debugEvents.slice().sort((a, b) => b.createdAt - a.createdAt);
    if (!rows.length) { box.innerHTML = '<div class="empty">暂无诊断事件。刷新 X 页面后应看到 capture_started。</div>'; return; }
    box.innerHTML = rows.map((e) => {
      const parts = [
        e.testid ? `testid=${e.testid}` : '',
        e.type ? `type=${e.type}` : '',
        e.status ? `status=${e.status}` : '',
        e.handle ? `@${e.handle}` : '',
        e.tweetId ? `tweetId=${e.tweetId}` : '',
        e.noteLength != null ? `noteLength=${e.noteLength}` : '',
        e.articleFound === false ? 'articleFound=false' : ''
      ].filter(Boolean).join(' · ');
      const target = e.target ? [
        e.target.testid ? `target.testid=${e.target.testid}` : '',
        e.target.role ? `role=${e.target.role}` : '',
        e.target.ariaLabel ? `aria=${e.target.ariaLabel}` : '',
        e.target.text ? `text=${e.target.text}` : ''
      ].filter(Boolean).join(' · ') : '';
      return `
        <div class="debug-item">
          <div><span class="debug-stage">${esc(e.stage || 'event')}</span>
            <span class="handle">${fmtTime(e.createdAt)}</span></div>
          ${parts ? `<div class="debug-meta">${esc(parts)}</div>` : ''}
          ${target ? `<div class="debug-meta">${esc(target)}</div>` : ''}
        </div>`;
    }).join('');
  }

  function renderAll() {
    $('totalLine').textContent = `共 ${allRecords.length} 条记录 · 当前筛选 ${applyFilters().length} 条`;
    $('liveLine').textContent = `实时更新中 · 最近刷新 ${fmtClock(Date.now())}`;
    renderRecords();
    renderStats();
    renderDebug();
  }

  // —— 导出 ——
  function download(filename, text, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function stamp() {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }
  function exportJson() {
    download(`x-ledger-${stamp()}.json`, JSON.stringify(applyFilters(), null, 2), 'application/json');
  }
  function exportCsv() {
    const cols = ['createdAt', 'type', 'status', 'targetHandle', 'targetName', 'tweetId', 'tweetUrl', 'summary', 'note', 'pageUrl'];
    const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = [cols.join(',')];
    for (const r of applyFilters().sort((a, b) => b.createdAt - a.createdAt)) {
      lines.push(cols.map((c) => q(c === 'createdAt' ? fmtTime(r[c]) : r[c])).join(','));
    }
    // BOM 让 Excel 正确识别 UTF-8
    download(`x-ledger-${stamp()}.csv`, '﻿' + lines.join('\r\n'), 'text/csv');
  }

  // —— 事件绑定 ——
  function bind() {
    ['fHandle', 'fType', 'fRange'].forEach((id) =>
      $(id).addEventListener('input', renderAll));
    document.querySelectorAll('.tab').forEach((t) =>
      t.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
        t.classList.add('active');
        const tab = t.dataset.tab;
        $('tabRecords').classList.toggle('hidden', tab !== 'records');
        $('tabStats').classList.toggle('hidden', tab !== 'stats');
        $('tabDebug').classList.toggle('hidden', tab !== 'debug');
      }));
    $('btnJson').addEventListener('click', exportJson);
    $('btnCsv').addEventListener('click', exportCsv);
    $('btnClear').addEventListener('click', async () => {
      if (confirm('确定清空全部本地记录？此操作不可撤销。')) {
        await storage.clear();
        allRecords = [];
        renderAll();
      }
    });
    const debugClear = $('btnDebugClear');
    if (debugClear) debugClear.addEventListener('click', async () => {
      if (storage.clearDebug) await storage.clearDebug();
      setDebugEvents([], true);
    });
  }

  async function init() {
    bind();
    await syncFromStorage(true);
    await syncDebugFromStorage(true);
    // 面板打开时若后台有新写入，实时刷新
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.xib_records) {
        setRecords(changes.xib_records.newValue, false);
      }
      if (area === 'local' && changes.xib_debug_events) {
        setDebugEvents(changes.xib_debug_events.newValue, false);
      }
    });
    // 兜底同步：有些浏览器/扩展页面状态下可能漏掉一次 onChanged。
    setInterval(() => {
      syncFromStorage(false);
      syncDebugFromStorage(false);
    }, AUTO_SYNC_MS);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
