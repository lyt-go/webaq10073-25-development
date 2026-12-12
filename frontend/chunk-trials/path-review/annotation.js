// 归属注解的真实下载与请求留痕。
// 每次调用都发起一次真实的 fetch（no-store），并从 Resource Timing 取回
// 浏览器实际传输字节与时间，保证“迟到的注解请求”也能在传输回查中核对。

import { ANNOTATION_FILE_URL } from './paths.js';

const PURPOSE_LABELS = {
  group: '整组复核下载',
  switch: '切换路径核验',
  claim: '签发前复核',
  retry: '手动重新核验',
};

function findTiming(url, startedAt) {
  const absolute = new URL(url, document.baseURI).href;
  const entries = performance.getEntriesByType('resource')
    .filter(entry => entry.name === absolute || new URL(entry.name).pathname === new URL(absolute).pathname)
    .filter(entry => entry.startTime + 1 >= startedAt)
    .sort((a, b) => a.startTime - b.startTime);
  return entries.at(-1) ?? null;
}

export async function fetchOwnerAnnotations({ purpose, pathId = null, switchId = null, claimId = null, node = null } = {}) {
  const requestId = crypto.randomUUID();
  const startedAt = performance.now();
  const record = {
    requestId,
    url: ANNOTATION_FILE_URL,
    pathname: new URL(ANNOTATION_FILE_URL, document.baseURI).pathname,
    purpose,
    purposeLabel: PURPOSE_LABELS[purpose] ?? purpose,
    pathId,
    switchId,
    claimId,
    node,
    issuedAt: new Date().toISOString(),
    beginMs: Math.round(startedAt),
    durationMs: null,
    httpStatus: null,
    ok: false,
    transferBytes: 0,
    encodedBodySize: 0,
    owner: null,
    annotations: null,
    error: null,
  };

  try {
    const headers = { Accept: 'application/json', 'X-Annotation-Purpose': purpose };
    if (pathId) headers['X-Annotation-Path'] = pathId;
    if (switchId) headers['X-Annotation-Switch'] = switchId;
    if (claimId) headers['X-Annotation-Claim'] = claimId;
    const response = await fetch(ANNOTATION_FILE_URL, {
      method: 'GET',
      cache: 'no-store',
      headers,
    });
    record.httpStatus = response.status;
    record.ok = response.ok;
    const data = await response.json();
    const endedAt = performance.now();
    const timing = findTiming(ANNOTATION_FILE_URL, startedAt);
    record.durationMs = Math.round(endedAt - startedAt);
    if (timing) {
      record.transferBytes = timing.transferSize ?? 0;
      record.encodedBodySize = timing.encodedBodySize ?? 0;
      record.timingStartMs = Math.round(timing.startTime);
      record.timingEndMs = Math.round(timing.responseEnd);
    }
    record.annotations = data;
    if (node && data && typeof data === 'object') {
      record.owner = data[node] ?? null;
    }
  } catch (error) {
    record.durationMs = Math.round(performance.now() - startedAt);
    record.error = error?.message ?? String(error);
  }
  return record;
}

// 把注解请求记录转换成传输表里的一行资源记录。
export function annotationResourceRow(record) {
  return {
    kind: 'annotation',
    label: `${record.purposeLabel} · ${record.pathId ? `${record.node ?? record.pathId} ` : ''}归属注解`,
    path: record.pathname,
    initiator: 'fetch',
    started: record.timingStartMs ?? record.beginMs,
    ended: record.timingEndMs ?? (record.beginMs + (record.durationMs ?? 0)),
    transferred: record.transferBytes,
    body: record.encodedBodySize,
    status: record.error ? '失败' : record.ok ? `HTTP ${record.httpStatus}` : '异常',
    requestId: record.requestId,
  };
}
