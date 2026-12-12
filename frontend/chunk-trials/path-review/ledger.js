// 依赖路径核对的办理台账。
// 每份“办理”在领取时就快照当时所选路径与已核验的归属依据；
// 审批完成提交时再做一次围栏判定：
//   1. 同一路径已经存在一份已生效原件 -> 晚到办理只能记为 late-blocked；
//   2. 同一路径已有更新的领取办理 -> 旧办理同样不能再生成原件。
// 所有办理（含被拦住的旧办理）都保留各自依据与真实注解请求，可回查。

const LEDGER_KEY = 'bundle-audit-desk:path-review-ledger-v1';
const BENCH_RECEIPTS_KEY = 'bundle-audit-desk:chunk-trial-receipts';

export const CLAIM_STATES = {
  PENDING: 'pending',
  EFFECTIVE: 'effective',
  LATE_BLOCKED: 'late-blocked',
  SUPERSEDED: 'superseded',
  REJECTED: 'rejected',
  ERROR: 'error',
};

export function readLedger() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LEDGER_KEY) ?? '{}');
    return {
      claims: Array.isArray(parsed.claims) ? parsed.claims : [],
      switches: Array.isArray(parsed.switches) ? parsed.switches : [],
    };
  } catch {
    return { claims: [], switches: [] };
  }
}

function writeLedger(state) {
  localStorage.setItem(LEDGER_KEY, JSON.stringify(state));
  return state;
}

function readBenchReceipts() {
  try {
    const records = JSON.parse(localStorage.getItem(BENCH_RECEIPTS_KEY) ?? '[]');
    return Array.isArray(records) ? records : [];
  } catch {
    return [];
  }
}

function writeBenchReceipts(records) {
  localStorage.setItem(BENCH_RECEIPTS_KEY, JSON.stringify(records));
}

// 把路径办理镜像到试测台的“签发试测回执”列表，两个页面共享同一批回执。
function mirrorToBench(claim) {
  const records = readBenchReceipts();
  const receipt = {
    id: claim.id,
    kind: 'path-issuance',
    sourcePage: 'chunk-trials/path-review.html',
    runId: null,
    recipe: 'trace',
    variant: 'detail',
    createdAt: claim.createdAt,
    committedAt: claim.committedAt ?? null,
    claimant: claim.claimant,
    pathId: claim.pathId,
    pathName: claim.pathName,
    node: claim.node,
    owner: claim.owner,
    route: claim.route,
    seq: claim.seq,
    state: claim.state,
    phase: claim.phase ?? null,
    effective: claim.effective === true,
    originalNo: claim.originalNo ?? null,
    blockedReason: claim.blockedReason ?? null,
    verdict:
      claim.state === CLAIM_STATES.EFFECTIVE ? '已生效'
        : claim.state === CLAIM_STATES.LATE_BLOCKED ? '晚到未生效'
          : claim.state === CLAIM_STATES.SUPERSEDED ? '已被取代'
            : claim.state === CLAIM_STATES.REJECTED ? '核验未通过'
              : claim.state === CLAIM_STATES.ERROR ? '办理异常' : '审批中',
    transferBytes: claim.totalTransferBytes ?? 0,
    budgetBytes: null,
    result: [
      `${claim.pathName} · ${claim.route.join(' → ')}`,
      `归属办理人：${claim.owner}`,
      claim.effective ? `已盖章原件 ${claim.originalNo}` : `未生成生效原件（${claim.state}）`,
    ],
    basis: claim.basis ?? null,
    annotationRequests: claim.annotationRequests ?? [],
    resources: claim.resources ?? [],
  };
  const index = records.findIndex(item => item.id === claim.id);
  if (index >= 0) records[index] = receipt;
  else records.push(receipt);
  writeBenchReceipts(records);
  return receipt;
}

export function saveSwitch(switchRecord) {
  const state = readLedger();
  const index = state.switches.findIndex(item => item.switchId === switchRecord.switchId);
  if (index >= 0) state.switches[index] = switchRecord;
  else state.switches.push(switchRecord);
  writeLedger(state);
  return switchRecord;
}

export function createClaim(input) {
  const state = readLedger();
  const samePath = state.claims.filter(claim => claim.pathId === input.pathId);
  const seq = samePath.length + 1;
  const now = new Date().toISOString();

  // 新领取开始时，同路径仍在等待的旧办理先标记为“已被后续领取取代”；
  // 它们的异步审批仍会跑完并留痕，但提交围栏会拒绝其生成原件。
  for (const old of state.claims) {
    if (old.pathId === input.pathId && old.state === CLAIM_STATES.PENDING) {
      old.state = CLAIM_STATES.SUPERSEDED;
      old.phase = '已被后续领取取代，等待旧审批收尾';
      old.supersededAt = now;
      mirrorToBench(old);
    }
  }

  const claim = {
    id: crypto.randomUUID(),
    kind: 'path-issuance',
    createdAt: now,
    committedAt: null,
    seq,
    state: CLAIM_STATES.PENDING,
    phase: '已领取，等待审批',
    effective: false,
    originalNo: null,
    blockedReason: null,
    claimant: input.claimant || '当班领取人',
    // —— 以下字段全部在领取瞬间快照，之后切换路径不会改写 ——
    pathId: input.pathId,
    pathName: input.pathName,
    node: input.node,
    owner: input.owner,
    route: input.route,
    basis: input.basis ?? null,
    annotationRequests: input.annotationRequests ?? [],
    resources: input.resources ?? [],
    totalTransferBytes: input.totalTransferBytes ?? 0,
    pipeline: {
      approvalMs: input.approvalMs ?? 900,
      claimVerify: input.claimVerify ?? true,
    },
  };
  state.claims.push(claim);
  writeLedger(state);
  mirrorToBench(claim);
  return claim;
}

export function updateClaim(id, patch) {
  const state = readLedger();
  const claim = state.claims.find(item => item.id === id);
  if (!claim) return null;
  Object.assign(claim, patch);
  writeLedger(state);
  mirrorToBench(claim);
  return claim;
}

// 提交围栏：决定一笔跑完的办理能否成为该路径的生效原件。
export function commitClaim(id, { annotationRecord } = {}) {
  const state = readLedger();
  const claim = state.claims.find(item => item.id === id);
  if (!claim) return null;

  if (annotationRecord) {
    claim.annotationRequests = [...(claim.annotationRequests ?? []), annotationRecord];
  }

  const effectiveAlready = state.claims.find(
    item => item.pathId === claim.pathId && item.effective === true && item.id !== claim.id,
  );
  const newerClaim = state.claims
    .filter(item => item.pathId === claim.pathId && item.seq > claim.seq)
    .sort((a, b) => a.seq - b.seq)[0];

  claim.committedAt = new Date().toISOString();

  if (effectiveAlready) {
    claim.state = CLAIM_STATES.LATE_BLOCKED;
    claim.effective = false;
    claim.phase = '晚到旧办理，未生成原件';
    claim.blockedReason = `同一路径已有有效签发原件 ${effectiveAlready.originalNo}（办理 #${effectiveAlready.seq}），晚到办理不能再增加第二份已生效原件`;
  } else if (newerClaim) {
    claim.state = CLAIM_STATES.LATE_BLOCKED;
    claim.effective = false;
    claim.phase = '旧办理晚到，已被重新领取取代';
    claim.blockedReason = `同一路径的重新领取办理 #${newerClaim.seq} 已先行提交，旧办理 #${claim.seq} 不再生成原件`;
  } else {
    claim.state = CLAIM_STATES.EFFECTIVE;
    claim.effective = true;
    claim.phase = '已盖章生效';
    claim.originalNo = `ORIG-${claim.pathId.toUpperCase()}-${claim.seq}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    claim.blockedReason = null;
  }

  writeLedger(state);
  mirrorToBench(claim);
  return claim;
}

export function pathOriginalCount(pathId) {
  return readLedger().claims.filter(claim => claim.pathId === pathId && claim.effective === true).length;
}
