import { REVIEW_PATHS, getPath, routeText } from './paths.js';
import { fetchOwnerAnnotations, annotationResourceRow } from './annotation.js';
import { loadPathMaterials } from './materials.js';
import {
  CLAIM_STATES,
  readLedger,
  saveSwitch,
  createClaim,
  updateClaim,
  commitClaim,
} from './ledger.js';

const $ = selector => document.querySelector(selector);

const els = {
  enterButton: $('#enter-review'),
  reviewStatus: $('#review-status'),
  gateHint: $('#gate-hint'),
  pathsSection: $('#paths-section'),
  pathCards: $('#path-cards'),
  groupAnnStatus: $('#group-annotation-status'),
  groupHint: $('#group-ann-hint'),
  detailSection: $('#detail-section'),
  currentPathName: $('#current-path-name'),
  currentOwner: $('#current-owner'),
  currentAnnBadge: $('#current-ann-badge'),
  detailStatus: $('#detail-status'),
  pathFacts: $('#path-facts'),
  materialRows: $('#material-rows'),
  annotationRows: $('#annotation-rows'),
  claimForm: $('#claim-form'),
  claimant: $('#claimant'),
  claimButton: $('#claim-button'),
  claimStatus: $('#claim-status'),
  recheckButton: $('#recheck-button'),
  pendingList: $('#pending-list'),
  receiptList: $('#receipt-list'),
  receiptEmpty: $('#receipt-empty'),
  receiptSummary: $('#receipt-summary'),
  transferRows: $('#transfer-rows'),
};

const APPROVAL_MS = 850;
const openDetails = new Set();
const runningClaims = new Map(); // claimId -> { phase }

const view = {
  entered: false,
  groupRecord: null,
  groupStatus: 'idle',
  selectedId: null,
  switchSeq: 0,
  paths: Object.fromEntries(REVIEW_PATHS.map(path => [path.id, {
    loadSeq: 0,
    status: 'idle', // idle | loading | ready | error
    latest: null, // 最近一次路径注解请求记录
    materials: null,
    materialsStatus: 'idle',
  }])),
};

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setStatus(node, message, tone = '') {
  node.textContent = message;
  node.classList.remove('warn', 'error');
  if (tone) node.classList.add(tone);
}

function formatTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString('zh-CN', { hour12: false });
}

function bytes(value) {
  return Number.isFinite(value) ? value : 0;
}

// ---------------------------------------------------------------- 路径卡片

function buildCards() {
  els.pathCards.replaceChildren();
  for (const path of REVIEW_PATHS) {
    const card = element('button', 'path-card');
    card.type = 'button';
    card.dataset.pathId = path.id;
    card.setAttribute('aria-pressed', 'false');
    card.setAttribute('aria-label', `选择${path.label}核对实际加载材料`);

    const name = element('span', 'path-name', path.label);
    const badge = element('span', 'badge idle', '未核验');
    name.append(badge);
    const route = element('span', 'path-route', routeText(path.route));
    const ownerLine = element('span', 'owner-line');
    ownerLine.append(document.createTextNode('办理人：'));
    ownerLine.append(element('span', 'owner-name', '进入复核后下载注解'));
    const meta = element('span', 'ann-meta', '尚未请求归属注解');

    card.append(name, route, ownerLine, meta);
    card.addEventListener('click', () => activatePath(path.id));
    els.pathCards.append(card);
  }
}

function cardRefs(pathId) {
  const card = els.pathCards.querySelector(`.path-card[data-path-id="${pathId}"]`);
  if (!card) return null;
  return {
    card,
    badge: card.querySelector('.badge'),
    owner: card.querySelector('.owner-name'),
    meta: card.querySelector('.ann-meta'),
  };
}

function renderCard(pathId) {
  const path = getPath(pathId);
  const refs = cardRefs(pathId);
  const state = view.paths[pathId];
  if (!refs || !path) return;
  refs.card.setAttribute('aria-pressed', String(view.selectedId === pathId));

  if (view.groupRecord?.annotations?.[path.node]) {
    refs.owner.textContent = view.groupRecord.annotations[path.node];
  } else if (state.latest?.owner) {
    refs.owner.textContent = state.latest.owner;
  }

  const badge = refs.badge;
  badge.className = `badge ${state.status === 'ready' ? 'ready' : state.status === 'loading' ? 'loading' : state.status === 'error' ? 'error' : 'idle'}`;
  if (state.status === 'loading') badge.textContent = '注解下载中…';
  else if (state.status === 'ready') badge.textContent = '已核验';
  else if (state.status === 'error') badge.textContent = '核验失败';
  else if (view.groupRecord) badge.textContent = '整组已下载';
  else badge.textContent = '未核验';

  if (state.latest) {
    const rec = state.latest;
    refs.meta.textContent = `${rec.purposeLabel} · ${rec.pathname} · ${bytes(rec.transferBytes)} B · ${rec.durationMs ?? '?'} ms · ${rec.ok ? `HTTP ${rec.httpStatus}` : (rec.error ?? '失败')}`;
  } else if (view.groupRecord) {
    refs.meta.textContent = `整组注解 ${bytes(view.groupRecord.transferBytes)} B · ${view.groupRecord.durationMs ?? '?'} ms；选择卡片时按路径再次核验`;
  } else {
    refs.meta.textContent = '尚未请求归属注解';
  }
}

function renderAllCards() {
  for (const path of REVIEW_PATHS) renderCard(path.id);
}

// ---------------------------------------------------------------- 进入复核

async function enterReview() {
  if (view.entered) return;
  view.entered = true;
  els.enterButton.disabled = true;
  els.gateHint.textContent = '正在下载归属注解…';
  setStatus(els.reviewStatus, '正在整组下载归属注解（owner-annotations.json）…');
  els.pathsSection.hidden = false;
  els.detailSection.hidden = false;
  els.recheckButton.hidden = false;
  renderAllCards();

  const groupSwitch = {
    switchId: `group-${crypto.randomUUID()}`,
    kind: 'group',
    seq: 0,
    pathId: null,
    pathName: '两条路径整组',
    node: null,
    startedAt: new Date().toISOString(),
    status: 'loading',
    annotation: null,
    materials: null,
    facts: null,
  };
  saveSwitch(groupSwitch);

  const record = await fetchOwnerAnnotations({ purpose: 'group' });
  view.groupRecord = record;
  view.groupStatus = record.ok ? 'ready' : 'error';
  const updatedGroup = { ...groupSwitch, status: record.ok ? 'ready' : 'error', annotation: record };
  saveSwitch(updatedGroup);

  if (record.ok && record.annotations) {
    const owners = REVIEW_PATHS.map(path => `${path.label} → ${record.annotations[path.node] ?? '（缺注解）'}`);
    setStatus(els.reviewStatus, `归属注解已下载（${bytes(record.transferBytes)} B）：${owners.join('；')}。请点击一张路径卡片切换核对。`);
    els.groupAnnStatus.textContent = `整组复核完成：一次显示两条路径的办理人。`;
    els.gateHint.textContent = '已进入路径复核；此后选择路径会按路径发起真实的归属注解核验请求。';
  } else {
    setStatus(els.reviewStatus, `归属注解下载失败：${record.error ?? `HTTP ${record.httpStatus}`}。可刷新页面重试。`, 'error');
    els.gateHint.textContent = '归属注解请求失败，尚未能显示办理人。';
    els.enterButton.disabled = false;
    view.entered = false;
  }
  renderAll();
}

// ---------------------------------------------------------------- 选择路径

async function activatePath(pathId, purpose = 'switch') {
  const path = getPath(pathId);
  if (!path || !view.entered) return;
  view.selectedId = pathId;
  const state = view.paths[pathId];
  state.loadSeq += 1;
  const mySeq = state.loadSeq;
  state.status = 'loading';
  state.latest = null;
  state.materialsStatus = 'loading';
  renderAll();
  setStatus(els.detailStatus, `正在切换到${path.label}并核验归属注解、加载实际材料…`);

  view.switchSeq += 1;
  const switchRecord = {
    switchId: `switch-${crypto.randomUUID()}`,
    kind: purpose === 'retry' ? 'retry' : 'switch',
    seq: view.switchSeq,
    pathId: path.id,
    pathName: path.label,
    node: path.node,
    startedAt: new Date().toISOString(),
    status: 'loading',
    annotation: null,
    materials: null,
    facts: null,
  };
  saveSwitch(switchRecord);

  // 归属注解：每次切换都发起真实请求；迟到响应只更新本路径最近一次序号的视图。
  const annotationPromise = fetchOwnerAnnotations({
    purpose: purpose === 'retry' ? 'retry' : 'switch',
    pathId: path.id,
    switchId: switchRecord.switchId,
    node: path.node,
  }).then(record => {
    switchRecord.annotation = record;
    switchRecord.status = record.ok && record.owner ? 'ready' : 'error';
    saveSwitch({ ...switchRecord });
    if (state.loadSeq === mySeq) {
      state.latest = record;
      state.status = switchRecord.status;
    }
    renderAll();
    return record;
  });

  // 实际加载材料：动态导入该路径专属模块，采集真实资源。
  const materialsPromise = loadPathMaterials(path)
    .then(loaded => {
      state.materials = loaded;
      state.materialsStatus = 'ready';
      switchRecord.materials = loaded.resources;
      switchRecord.facts = loaded.facts;
      saveSwitch({ ...switchRecord });
      renderAll();
      return loaded;
    })
    .catch(error => {
      state.materialsStatus = 'error';
      state.materials = { facts: [`材料加载失败：${error?.message ?? error}`], resources: [] };
      renderAll();
    });

  const [annotation] = await Promise.all([annotationPromise, materialsPromise]);
  if (state.loadSeq === mySeq) {
    if (annotation.ok && annotation.owner) {
      setStatus(els.detailStatus, `${path.label}已核验：办理人 ${annotation.owner}；实际加载材料 ${state.materials?.resources?.length ?? 0} 项，可在下表回查传输。`);
    } else {
      setStatus(els.detailStatus, `${path.label}的归属注解尚未核验成功：${annotation.error ?? `HTTP ${annotation.httpStatus}`}。当前不能用该路径签发。`, 'warn');
    }
  }
}

// ---------------------------------------------------------------- 详情渲染

function renderDetail() {
  const path = getPath(view.selectedId);
  if (!path) {
    els.currentPathName.textContent = '未选择';
    els.currentOwner.textContent = '—';
    els.currentAnnBadge.textContent = '';
    els.pathFacts.replaceChildren();
    els.materialRows.replaceChildren();
    els.annotationRows.replaceChildren();
    return;
  }
  const state = view.paths[path.id];
  els.currentPathName.textContent = path.label;
  els.currentOwner.textContent = state.latest?.owner ?? view.groupRecord?.annotations?.[path.node] ?? '待核验';

  const badge = element('span', `badge ${state.status === 'ready' ? 'ready' : state.status === 'loading' ? 'loading' : state.status === 'error' ? 'error' : 'idle'}`);
  badge.textContent = state.status === 'ready' ? '归属注解已核验' : state.status === 'loading' ? '归属注解核验中' : state.status === 'error' ? '核验失败' : '未核验';
  els.currentAnnBadge.replaceChildren(badge);

  const facts = [routeText(path.route), `归属注解键：${path.annotationKey}`, ...(state.materials?.facts ?? [])];
  if (state.materialsStatus === 'loading') facts.push('正在动态加载该路径的实际材料模块…');
  els.pathFacts.replaceChildren(...facts.map(text => element('li', '', text)));

  // 材料表
  const materialRows = state.materials?.resources ?? [];
  els.materialRows.replaceChildren();
  if (state.materialsStatus === 'loading' && materialRows.length === 0) {
    const row = els.materialRows.insertRow();
    row.insertCell().colSpan = 6;
    row.firstElementChild.textContent = '材料加载中…';
  }
  for (const resource of materialRows) {
    const row = els.materialRows.insertRow();
    row.insertCell().textContent = resource.path;
    row.insertCell().textContent = resource.initiator;
    row.insertCell().className = 'num';
    row.insertCell().textContent = resource.started;
    row.insertCell().className = 'num';
    row.insertCell().textContent = resource.ended;
    row.insertCell().className = 'num';
    row.insertCell().textContent = bytes(resource.transferred);
    row.insertCell().className = 'num';
    row.insertCell().textContent = bytes(resource.body);
  }

  // 当前路径的注解请求表（来自切换留痕 + 该路径办理的签发前复核）
  const ledgerState = readLedger();
  const requests = [];
  for (const sw of ledgerState.switches) {
    if (sw.pathId === path.id && sw.annotation) requests.push({ record: sw.annotation, pending: sw.status === 'loading' && !sw.annotation });
    if (sw.pathId === path.id && sw.status === 'loading' && !sw.annotation) {
      requests.push({ record: null, pending: true, meta: sw });
    }
  }
  for (const claim of ledgerState.claims) {
    if (claim.pathId !== path.id) continue;
    for (const rec of claim.annotationRequests ?? []) {
      if (rec.purpose === 'claim') requests.push({ record: rec, pending: false });
    }
  }
  els.annotationRows.replaceChildren();
  if (requests.length === 0) {
    const row = els.annotationRows.insertRow();
    row.insertCell().colSpan = 6;
    row.firstElementChild.textContent = '选择该路径后会在此显示真实注解请求。';
  }
  for (const item of requests) {
    const rec = item.record;
    const row = els.annotationRows.insertRow();
    if (item.pending) {
      row.className = 'row-pending';
      row.insertCell().textContent = '路径切换核验';
      row.insertCell().textContent = path.node;
      row.insertCell().className = 'num';
      row.insertCell().textContent = '…';
      row.insertCell().className = 'num';
      row.insertCell().textContent = '等待迟到响应';
      row.insertCell().className = 'num';
      row.insertCell().textContent = '—';
      row.insertCell().textContent = '请求中';
      continue;
    }
    row.insertCell().textContent = rec.purposeLabel;
    row.insertCell().textContent = rec.node ?? path.node;
    row.insertCell().className = 'num';
    row.insertCell().textContent = rec.timingStartMs ?? rec.beginMs;
    row.insertCell().className = 'num';
    row.insertCell().textContent = rec.durationMs ?? '—';
    row.insertCell().className = 'num';
    row.insertCell().textContent = bytes(rec.transferBytes);
    row.insertCell().textContent = rec.error ? `失败：${rec.error}` : `HTTP ${rec.httpStatus}`;
  }
}

// ---------------------------------------------------------------- 领取签发

function renderPending() {
  els.pendingList.replaceChildren();
  for (const [claimId, info] of runningClaims) {
    const claim = readLedger().claims.find(item => item.id === claimId);
    const li = element('li', 'pending-line');
    li.dataset.claimId = claimId;
    const pathName = claim?.pathName ?? '所选路径';
    const seq = claim?.seq ?? '?';
    li.textContent = `办理 #${seq} · ${pathName} · ${info.phase}`;
    els.pendingList.append(li);
  }
}

function resourceTable(rows) {
  const wrap = element('div', 'table-wrap');
  const table = element('table', 'data');
  const caption = element('caption', '', '实际加载材料与注解传输（真实 Resource Timing）');
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const title of ['资源', '发起方式', '开始 ms', '结束 ms', '传输 B', '响应体 B']) {
    const th = document.createElement('th');
    if (title.includes('B') || title.includes('ms')) th.className = 'num';
    th.scope = 'col';
    th.textContent = title;
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  for (const row of rows ?? []) {
    const tr = document.createElement('tr');
    tr.insertCell().textContent = row.path ?? row.url ?? '—';
    tr.insertCell().textContent = row.initiator ?? 'fetch';
    const started = tr.insertCell(); started.className = 'num'; started.textContent = row.started ?? '—';
    const ended = tr.insertCell(); ended.className = 'num'; ended.textContent = row.ended ?? '—';
    const transferred = tr.insertCell(); transferred.className = 'num'; transferred.textContent = bytes(row.transferred ?? row.transferBytes);
    const body = tr.insertCell(); body.className = 'num'; body.textContent = bytes(row.body ?? row.encodedBodySize);
    tbody.append(tr);
  }
  table.append(caption, thead, tbody);
  wrap.append(table);
  return wrap;
}

function annotationRequestsList(requests, caption = '该办理关联的真实归属注解请求') {
  const wrap = element('div', 'table-wrap');
  const table = element('table', 'data');
  const captionNode = element('caption', '', caption);
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const title of ['时机', '节点', '请求编号', '耗时 ms', '传输 B', '结果']) {
    const th = document.createElement('th');
    if (title.includes('B') || title.includes('ms')) th.className = 'num';
    th.scope = 'col';
    th.textContent = title;
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  for (const rec of requests ?? []) {
    const tr = document.createElement('tr');
    tr.insertCell().textContent = rec.purposeLabel ?? rec.purpose;
    tr.insertCell().textContent = rec.node ?? '—';
    tr.insertCell().textContent = (rec.requestId ?? '').slice(0, 8);
    const duration = tr.insertCell(); duration.className = 'num'; duration.textContent = rec.durationMs ?? '—';
    const size = tr.insertCell(); size.className = 'num'; size.textContent = bytes(rec.transferBytes);
    tr.insertCell().textContent = rec.error ? `失败：${rec.error}` : `HTTP ${rec.httpStatus ?? '?'}`;
    tbody.append(tr);
  }
  table.append(captionNode, thead, tbody);
  wrap.append(table);
  return wrap;
}

const STATE_LABEL = {
  [CLAIM_STATES.PENDING]: '审批中',
  [CLAIM_STATES.EFFECTIVE]: '已生效原件',
  [CLAIM_STATES.LATE_BLOCKED]: '晚到旧办理 · 未生效',
  [CLAIM_STATES.SUPERSEDED]: '已被重新领取取代',
  [CLAIM_STATES.REJECTED]: '核验未通过',
  [CLAIM_STATES.ERROR]: '办理异常',
};

function renderReceipts() {
  const { claims, switches } = readLedger();
  els.receiptEmpty.hidden = claims.length > 0;
  els.receiptList.replaceChildren();

  const effectiveByPath = {};
  let blocked = 0;
  for (const claim of claims) {
    if (claim.effective) effectiveByPath[claim.pathId] = (effectiveByPath[claim.pathId] ?? 0) + 1;
    if (claim.state === CLAIM_STATES.LATE_BLOCKED) blocked += 1;

    const li = element('li', `claim-item is-${claim.state === CLAIM_STATES.EFFECTIVE ? 'effective' : claim.state === CLAIM_STATES.LATE_BLOCKED ? 'blocked' : 'pending'}`);
    li.dataset.claimId = claim.id;
    li.dataset.pathId = claim.pathId;
    li.dataset.state = claim.state;
    li.dataset.effective = String(claim.effective === true);

    const head = element('div', 'claim-head');
    head.append(element('span', 'claim-title', `办理 #${claim.seq} · ${claim.pathName}`));
    const pill = element('span', `state-pill ${claim.state}`, STATE_LABEL[claim.state] ?? claim.state);
    head.append(pill);
    head.append(element('span', '', `归属办理人：${claim.owner}`));
    head.append(element('span', '', `领取人：${claim.claimant}`));
    head.append(element('time', '', formatTime(claim.createdAt)));
    if (claim.effective) {
      head.append(element('span', 'stamp', `已盖章 · ${claim.owner}`));
      head.append(element('span', '', `原件编号 ${claim.originalNo}`));
    }
    li.append(head);

    if (claim.state === CLAIM_STATES.LATE_BLOCKED && claim.blockedReason) {
      li.append(element('p', 'blocked-reason', claim.blockedReason));
    }
    if (claim.state === CLAIM_STATES.PENDING || runningClaims.has(claim.id)) {
      li.append(element('p', 'pending-line', `当前阶段：${claim.phase ?? '办理中'}`));
    }

    const details = element('details');
    details.open = openDetails.has(claim.id);
    details.addEventListener('toggle', () => {
      if (details.open) openDetails.add(claim.id);
      else openDetails.delete(claim.id);
    });
    details.append(element('summary', '', '核对该办理的依据与真实注解请求'));
    const body = element('div', 'claim-detail-body');
    body.append(element('h3', '', '当时所选路径（领取瞬间快照，不随后续切换改变）'));
    body.append(element('p', '', routeText(claim.route ?? [])));
    body.append(element('p', 'hint', `路径标识：${claim.pathId} / 分支节点：${claim.node}；归属来源：owner-annotations.json → ${claim.node}`));
    if (claim.basis?.materialsFacts?.length) {
      body.append(element('h3', '', '路径实际加载材料事实'));
      const factsList = element('ul', 'facts');
      for (const fact of claim.basis.materialsFacts) factsList.append(element('li', '', fact));
      body.append(factsList);
    }
    body.append(element('h3', '', '真实归属注解请求'));
    body.append(annotationRequestsList(claim.annotationRequests));
    body.append(element('h3', '', '实际加载材料传输'));
    body.append(resourceTable(claim.resources));
    // 列表内回查：把同一次复核会话里所有路径切换的注解传输都放进每份回执的依据中，
    // 这样即使某一次切换的注解迟到（且不属于本笔办理），完成后仍可在回执列表里核对。
    const sessionAnnotations = switches
      .filter(sw => sw.annotation && sw.annotation.ok)
      .map(sw => {
        const rec = { ...sw.annotation };
        rec.purposeLabel = sw.kind === 'group' ? '整组复核下载' : `切换·${sw.pathName}`;
        return rec;
      });
    if (sessionAnnotations.length) {
      body.append(element('h3', '', '同次复核的全部路径切换注解传输（含迟到后完成的请求）'));
      body.append(annotationRequestsList(
        sessionAnnotations,
        '第一次/各次切换发生的真实归属注解传输，按请求编号可与传输回查表对应',
      ));
    }
    if (claim.committedAt) body.append(element('p', 'hint', `提交时刻：${formatTime(claim.committedAt)}`));
    details.append(body);
    li.append(details);
    els.receiptList.append(li);
  }

  const pathCounts = REVIEW_PATHS.map(path => `${path.label} ${effectiveByPath[path.id] ?? 0} 份生效原件`).join('；');
  els.receiptSummary.textContent = `共 ${claims.length} 笔办理；${pathCounts}；被围栏拦截的晚到旧办理 ${blocked} 笔。`;
}

function renderTransferLog() {
  const { switches, claims } = readLedger();
  const rows = [];
  for (const sw of switches) {
    const phase = sw.kind === 'group' ? '整组复核' : sw.kind === 'retry' ? `重新核验·${sw.pathName}` : `切换·${sw.pathName}`;
    if (sw.annotation) {
      rows.push({
        phase,
        path: sw.annotation.pathname,
        initiator: 'fetch',
        started: sw.annotation.timingStartMs ?? sw.annotation.beginMs,
        ended: sw.annotation.timingEndMs ?? (sw.annotation.beginMs + (sw.annotation.durationMs ?? 0)),
        transferred: sw.annotation.transferBytes,
        status: sw.annotation.error ? '失败' : `HTTP ${sw.annotation.httpStatus}`,
        key: `ann-${sw.switchId}`,
      });
    } else if (sw.status === 'loading') {
      rows.push({ phase, path: './owner-annotations.json', initiator: 'fetch', started: '…', ended: '等待迟到响应', transferred: '…', status: '请求中', key: `ann-pending-${sw.switchId}` });
    }
    for (const resource of sw.materials ?? []) {
      rows.push({
        phase: `材料·${sw.pathName}`,
        path: resource.path,
        initiator: resource.initiator,
        started: resource.started,
        ended: resource.ended,
        transferred: resource.transferred,
        status: '已加载',
        key: `mat-${sw.switchId}-${resource.path}-${resource.started}`,
      });
    }
  }
  for (const claim of claims) {
    for (const rec of claim.annotationRequests ?? []) {
      if (rec.purpose !== 'claim') continue; // 切换时的请求已在切换留痕中
      rows.push({
        phase: `签发前复核·${claim.pathName}（办理 #${claim.seq}）`,
        path: rec.pathname,
        initiator: 'fetch',
        started: rec.timingStartMs ?? rec.beginMs,
        ended: rec.timingEndMs ?? (rec.beginMs + (rec.durationMs ?? 0)),
        transferred: rec.transferBytes,
        status: rec.error ? '失败' : `HTTP ${rec.httpStatus}`,
        key: `claim-ann-${claim.id}-${rec.requestId}`,
      });
    }
  }

  els.transferRows.replaceChildren();
  if (rows.length === 0) {
    const row = els.transferRows.insertRow();
    row.insertCell().colSpan = 7;
    row.firstElementChild.textContent = '进入路径复核并切换路径后，这里会出现真实传输记录。';
    return;
  }
  for (const row of rows) {
    const tr = els.transferRows.insertRow();
    tr.dataset.key = row.key;
    tr.insertCell().textContent = row.phase;
    tr.insertCell().textContent = row.path;
    tr.insertCell().textContent = row.initiator;
    for (const value of [row.started, row.ended, row.transferred]) {
      const cell = tr.insertCell();
      cell.className = 'num';
      cell.textContent = value === undefined || value === null ? '—' : value;
    }
    tr.insertCell().textContent = row.status;
    if (row.status === '请求中') tr.className = 'row-pending';
  }
}

function renderAll() {
  renderAllCards();
  renderDetail();
  renderPending();
  renderReceipts();
  renderTransferLog();
}

// ---------------------------------------------------------------- 签发流程

async function runClaimPipeline(claimId, snapshot) {
  runningClaims.set(claimId, { phase: '审批排队中' });
  renderPending();
  try {
    await wait(APPROVAL_MS);
    updateClaim(claimId, { phase: '审批中：核对领取依据与路径归属' });
    runningClaims.get(claimId).phase = '审批通过，正在发起签发前归属注解复核…';
    renderAll();

    const verify = await fetchOwnerAnnotations({
      purpose: 'claim',
      pathId: snapshot.pathId,
      claimId,
      node: snapshot.node,
    });

    const current = readLedger().claims.find(item => item.id === claimId);
    const requests = [...(current?.annotationRequests ?? []), verify];
    const extraBytes = bytes(verify.transferBytes);
    updateClaim(claimId, {
      phase: verify.ok && verify.owner === snapshot.owner
        ? '归属注解复核一致，正在提交盖章围栏…'
        : '归属注解复核未通过',
      annotationRequests: requests,
      totalTransferBytes: (current?.totalTransferBytes ?? snapshot.totalTransferBytes ?? 0) + extraBytes,
    });
    renderAll();

    if (!verify.ok || verify.error || verify.owner !== snapshot.owner) {
      updateClaim(claimId, {
        state: CLAIM_STATES.REJECTED,
        effective: false,
        phase: '归属注解核验未通过，不予盖章',
        blockedReason: `签发前复核未能确认「${snapshot.node}」办理人 ${snapshot.owner}（实际：${verify.owner ?? '无'}）`,
        committedAt: new Date().toISOString(),
      });
      setStatus(els.claimStatus, `办理 ${snapshot.seq ?? ''} 因归属注解核验不一致被拒绝，未盖章。`, 'error');
      return;
    }

    const committed = commitClaim(claimId);
    renderAll();
    if (committed?.state === CLAIM_STATES.EFFECTIVE) {
      setStatus(
        els.claimStatus,
        `已为当前所选「${committed.pathName}」（办理人 ${committed.owner}）加盖生效原件 ${committed.originalNo}。`,
      );
    } else {
      setStatus(
        els.claimStatus,
        `办理 #${committed?.seq} 是晚到的旧办理：${committed?.blockedReason ?? '未通过提交围栏'}。该笔仍保留依据与请求可回查，但没有新增生效原件。`,
        'warn',
      );
    }
  } catch (error) {
    updateClaim(claimId, {
      state: CLAIM_STATES.ERROR,
      effective: false,
      phase: `办理异常：${error?.message ?? error}`,
      committedAt: new Date().toISOString(),
    });
    setStatus(els.claimStatus, `签发流程异常：${error?.message ?? error}`, 'error');
    renderAll();
  } finally {
    runningClaims.delete(claimId);
    renderPending();
    renderReceipts();
    renderTransferLog();
  }
}

els.claimForm.addEventListener('submit', event => {
  event.preventDefault();
  const path = getPath(view.selectedId);
  if (!path) {
    setStatus(els.claimStatus, '请先进入路径复核并选择一条路径，再领取签发。', 'warn');
    return;
  }
  const state = view.paths[path.id];
  if (state.status !== 'ready' || !state.latest?.owner) {
    setStatus(
      els.claimStatus,
      `「${path.label}」当前所选且归属注解尚未核验完成（状态：${state.status}），不能给尚未能核验的路径盖章；请等办理人显示后再领取。`,
      'warn',
    );
    return;
  }
  const claimant = els.claimant.value.trim() || '当班领取人';
  const selectionRequest = state.latest;
  const materialResources = state.materials?.resources ?? [];
  const basis = {
    route: path.route,
    routeText: routeText(path.route),
    annotationKey: path.annotationKey,
    owner: state.latest.owner,
    materialsFacts: state.materials?.facts ?? [],
    materialsLoadedAt: state.materials?.loadedAt ?? null,
  };
  const resources = [
    ...materialResources.map(row => ({ ...row })),
    annotationResourceRow(selectionRequest),
  ];
  const totalTransferBytes = materialResources.reduce((sum, row) => sum + bytes(row.transferred), 0)
    + bytes(selectionRequest.transferBytes);

  const claim = createClaim({
    claimant,
    pathId: path.id,
    pathName: path.label,
    node: path.node,
    owner: state.latest.owner,
    route: path.route,
    basis,
    annotationRequests: [selectionRequest],
    resources,
    totalTransferBytes,
  });

  setStatus(els.claimStatus, `领取人「${claimant}」已开始办理 #${claim.seq}：路径快照为 ${claim.pathName}（办理人 ${claim.owner}），审批等待中…`);
  // 不 await：审批在后台推进，用户可以继续切换路径或再次领取。
  void runClaimPipeline(claim.id, {
    pathId: path.id,
    node: path.node,
    owner: claim.owner,
    seq: claim.seq,
    totalTransferBytes,
  });
  renderAll();
});

els.enterButton.addEventListener('click', enterReview);
els.recheckButton.addEventListener('click', () => {
  if (view.selectedId) void activatePath(view.selectedId, 'retry');
});

window.addEventListener('storage', event => {
  if (event.key === 'bundle-audit-desk:path-review-ledger-v1') renderAll();
});

// 初始只构建静态卡片骨架；不发起任何归属注解请求。
buildCards();
renderReceipts();
renderTransferLog();
