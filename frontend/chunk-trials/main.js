import { recipeLabels, recipes } from './recipes.js';

const TRIALS_KEY = 'bundle-audit-desk:chunk-trials';
const RECEIPTS_KEY = 'bundle-audit-desk:chunk-trial-receipts';
const PATH_LEDGER_KEY = 'bundle-audit-desk:path-review-ledger-v1';
const trialForm = document.querySelector('#trial');
const acceptanceForm = document.querySelector('#acceptance');
const runSelect = acceptanceForm.elements.run;
const status = document.querySelector('#trial-status');
const trialResult = document.querySelector('#trial-result');
const acceptanceStatus = document.querySelector('#acceptance-status');
const exportButton = document.querySelector('#export');
const receiptList = document.querySelector('#receipt-list');
const receiptListEmpty = document.querySelector('#receipt-list-empty');
let receipt;

function readRecords(key) {
  try {
    const records = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(records) ? records : [];
  } catch {
    return [];
  }
}

function textNode(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function traceTable(title, columns, rows) {
  const wrap = document.createElement('div');
  wrap.className = 'receipt-table-wrap';
  const table = document.createElement('table');
  table.className = 'receipt-trace-table';
  const caption = document.createElement('caption');
  caption.textContent = title;
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const column of columns) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = column.label;
    if (column.numeric) th.className = 'num';
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const column of columns) {
      const td = document.createElement('td');
      if (column.numeric) td.className = 'num';
      const value = column.value(row);
      td.textContent = value === undefined || value === null ? '—' : value;
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(caption, thead, tbody);
  wrap.append(table);
  return wrap;
}

function renderPathReceiptDetail(details, record) {
  details.append(textNode('p', '', `路径关联：${record.pathName}（分支节点 ${record.node}）· 归属办理人：${record.owner} · 领取人：${record.claimant}`));
  details.append(textNode('p', '', `办理状态：${record.verdict}${record.originalNo ? ` · 原件编号 ${record.originalNo}` : ''}`));
  if (Array.isArray(record.route) && record.route.length) {
    details.append(textNode('p', '', `当时所选路径依据：${record.route.join(' → ')}`));
  }
  if (record.blockedReason) {
    details.append(textNode('p', 'receipt-blocked', record.blockedReason));
  }
  if (Array.isArray(record.annotationRequests) && record.annotationRequests.length) {
    details.append(traceTable('真实归属注解请求', [
      { label: '时机', value: row => row.purposeLabel ?? row.purpose },
      { label: '节点', value: row => row.node ?? '—' },
      { label: '请求编号', value: row => (row.requestId ?? '').slice(0, 8) },
      { label: '耗时 ms', numeric: true, value: row => row.durationMs ?? '—' },
      { label: '传输 B', numeric: true, value: row => row.transferBytes ?? 0 },
      { label: '结果', value: row => row.error ? `失败 ${row.error}` : `HTTP ${row.httpStatus ?? '?'}` },
    ], record.annotationRequests));
  }
  if (Array.isArray(record.resources) && record.resources.length) {
    details.append(traceTable('实际加载材料传输', [
      { label: '资源', value: row => row.path ?? row.url },
      { label: '发起方式', value: row => row.initiator ?? 'fetch' },
      { label: '开始 ms', numeric: true, value: row => row.started ?? row.timingStartMs ?? '—' },
      { label: '结束 ms', numeric: true, value: row => row.ended ?? row.timingEndMs ?? '—' },
      { label: '传输 B', numeric: true, value: row => row.transferred ?? row.transferBytes ?? 0 },
      { label: '响应体 B', numeric: true, value: row => row.body ?? row.encodedBodySize ?? 0 },
    ], record.resources));
  }
}

function renderReceiptList() {
  if (!receiptList) return;
  const records = readRecords(RECEIPTS_KEY);
  receiptListEmpty.hidden = records.length > 0;
  receiptList.replaceChildren();
  for (const record of records) {
    const item = textNode('li', 'receipt-record');
    item.dataset.receiptId = record.id;
    if (record.kind === 'path-issuance') {
      item.dataset.pathId = record.pathId ?? '';
      item.dataset.state = record.state ?? '';
      item.dataset.effective = String(record.effective === true);
      const summary = textNode('span', 'receipt-summary-line');
      summary.textContent = `[路径办理 #${record.seq ?? '?'}] ${record.pathName} · ${record.owner} · ${record.claimant ?? ''} · ${record.verdict}${record.originalNo ? ` · ${record.originalNo}` : ''} · ${record.transferBytes} B`;
      item.append(summary);
      const details = document.createElement('details');
      const summaryEl = textNode('summary', '', '核对该回执的依据与真实注解请求');
      details.append(summaryEl);
      const body = textNode('div', 'receipt-detail-body');
      renderPathReceiptDetail(body, record);
      details.append(body);
      item.append(details);
    } else {
      const label = recipeLabels[record.recipe] ?? record.recipe;
      const variant = record.variant === 'detail' ? '完整复核' : '交互首开';
      const summary = textNode('span', 'receipt-summary-line');
      summary.textContent = `[试测回执] ${label} · ${variant} · ${record.verdict} · ${record.transferBytes} / ${record.budgetBytes ?? '—'} B · ${record.id.slice(0, 8)}`;
      item.append(summary);
      const details = document.createElement('details');
      details.append(textNode('summary', '', '查看试测结果与实际资源传输'));
      const body = textNode('div', 'receipt-detail-body');
      const rows = Array.isArray(record.result) ? record.result : [];
      if (rows.length) {
        const list = document.createElement('ul');
        for (const row of rows) list.append(textNode('li', '', row));
        body.append(list);
      }
      if (Array.isArray(record.resources) && record.resources.length) {
        body.append(traceTable('本次试测的实际资源请求', [
          { label: '资源', value: row => row.path ?? row.url },
          { label: '发起方式', value: row => row.initiator ?? 'resource' },
          { label: '开始 ms', numeric: true, value: row => row.start ?? row.started ?? '—' },
          { label: '结束 ms', numeric: true, value: row => row.finish ?? row.ended ?? '—' },
          { label: '传输 B', numeric: true, value: row => row.transferBytes ?? row.transferred ?? 0 },
          { label: '响应体 B', numeric: true, value: row => row.encodedBodySize ?? row.body ?? 0 },
        ], record.resources));
      }
      details.append(body);
      item.append(details);
    }
    receiptList.append(item);
  }
}

function readPathLedger() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PATH_LEDGER_KEY) ?? '{}');
    return {
      claims: Array.isArray(parsed.claims) ? parsed.claims : [],
      switches: Array.isArray(parsed.switches) ? parsed.switches : [],
    };
  } catch {
    return { claims: [], switches: [] };
  }
}

function renderPathTransferTrace() {
  const panel = document.querySelector('#path-transfer-panel');
  if (!panel) return;
  const { switches, claims } = readPathLedger();
  const rows = [];
  for (const sw of switches) {
    if (!sw.annotation) continue;
    const rec = sw.annotation;
    const phase = sw.kind === 'group' ? '整组复核'
      : sw.kind === 'retry' ? `重新核验 · ${sw.pathName}` : `路径切换 · ${sw.pathName}`;
    rows.push({
      phase,
      url: rec.pathname,
      purpose: rec.purposeLabel ?? rec.purpose,
      requestId: rec.requestId,
      duration: rec.durationMs,
      bytes: rec.transferBytes,
      status: rec.error ? `失败 ${rec.error}` : `HTTP ${rec.httpStatus ?? '?'}`,
    });
  }
  for (const claim of claims) {
    for (const rec of claim.annotationRequests ?? []) {
      if (rec.purpose !== 'claim') continue;
      rows.push({
        phase: `签发前复核 · ${claim.pathName}（办理 #${claim.seq}）`,
        url: rec.pathname,
        purpose: rec.purposeLabel ?? rec.purpose,
        requestId: rec.requestId,
        duration: rec.durationMs,
        bytes: rec.transferBytes,
        status: rec.error ? `失败 ${rec.error}` : `HTTP ${rec.httpStatus ?? '?'}`,
      });
    }
  }
  panel.replaceChildren();
  if (!rows.length) return;
  const heading = textNode('h3', 'ledger-subtitle', '依赖路径核对 · 归属注解真实传输回查');
  const hint = textNode('p', 'ledger-hint', '包含每次路径切换（含迟到后完成的第一次切换）与签发前复核的真实注解请求。');
  const table = traceTable('归属注解请求传输', [
    { label: '阶段', value: row => row.phase },
    { label: '资源', value: row => row.url },
    { label: '请求编号', value: row => (row.requestId ?? '').slice(0, 8) },
    { label: '耗时 ms', numeric: true, value: row => row.duration ?? '—' },
    { label: '传输 B', numeric: true, value: row => row.bytes ?? 0 },
    { label: '结果', value: row => row.status },
  ], rows);
  panel.append(heading, hint, table);
}

window.addEventListener('storage', event => {
  if (event.key === RECEIPTS_KEY) renderReceiptList();
  if (event.key === PATH_LEDGER_KEY) renderPathTransferTrace();
});

function refreshRuns() {
  const options = readRecords(TRIALS_KEY).map(run => {
    const label = recipeLabels[run.recipe];
    const variant = run.variant === 'detail' ? '完整复核' : '交互首开';
    return new Option(`${label} · ${variant} · ${run.transferBytes} B`, run.id);
  });
  runSelect.replaceChildren(...options);
}

function showRows(rows) {
  const list = document.createElement('ul');
  for (const row of rows) {
    const item = document.createElement('li');
    item.textContent = row;
    list.append(item);
  }
  trialResult.replaceChildren(list);
}

trialForm.addEventListener('submit', async event => {
  event.preventDefault();
  const fields = new FormData(trialForm);
  const recipe = fields.get('recipe');
  const variant = fields.get('variant');
  const button = trialForm.querySelector('button');
  if (!Object.hasOwn(recipes, recipe)) return;
  button.disabled = true;
  status.textContent = '正在办理试测';
  try {
    const start = performance.now();
    const rows = await recipes[recipe](variant);
    const resources = performance.getEntriesByType('resource')
      .filter(entry => entry.startTime >= start && entry.name.startsWith(location.origin + '/'))
      .map(entry => ({
        url: new URL(entry.name).pathname,
        start: Math.round(entry.startTime - start),
        finish: Math.round(entry.responseEnd - start),
        transferBytes: entry.transferSize,
        encodedBytes: entry.encodedBodySize,
      }));
    const transferBytes = resources.reduce((sum, resource) => sum + resource.transferBytes, 0);
    const id = crypto.randomUUID();
    const run = { id, recipe, variant, rows, resources, transferBytes };
    const history = readRecords(TRIALS_KEY);
    localStorage.setItem(TRIALS_KEY, JSON.stringify([...history, run]));
    showRows(rows);
    status.textContent = `已完成 ${rows.length} 项，浏览器传输 ${transferBytes} B`;
    refreshRuns();
    runSelect.value = id;
  } catch {
    status.textContent = '本次试测未完成，可以重新进入页面再试';
  } finally {
    button.disabled = false;
  }
});

acceptanceForm.addEventListener('submit', event => {
  event.preventDefault();
  const run = readRecords(TRIALS_KEY).find(item => item.id === runSelect.value);
  if (!run) return;
  const limit = Number(acceptanceForm.elements.limit.value);
  receipt = {
    id: crypto.randomUUID(),
    runId: run.id,
    recipe: run.recipe,
    variant: run.variant,
    transferBytes: run.transferBytes,
    budgetBytes: limit,
    verdict: run.transferBytes <= limit ? '通过' : '超限',
    result: run.rows,
    resources: run.resources ?? [],
  };
  const history = readRecords(RECEIPTS_KEY);
  localStorage.setItem(RECEIPTS_KEY, JSON.stringify([...history, receipt]));
  acceptanceStatus.textContent = `${receipt.verdict} · ${receipt.transferBytes} / ${limit} B`;
  exportButton.disabled = false;
  renderReceiptList();
});

exportButton.addEventListener('click', () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], {
    type: 'application/json',
  }));
  link.download = `chunk-trial-${receipt.id}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

refreshRuns();
renderReceiptList();
renderPathTransferTrace();
