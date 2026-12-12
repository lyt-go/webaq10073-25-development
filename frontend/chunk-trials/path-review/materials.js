// 按路径核对“实际加载材料”：动态导入该路径专属的材料模块，
// 并在操作窗口内采集真实 Resource Timing（含共享的路径规范化引擎）。

function simpleEntry(entry) {
  return {
    path: new URL(entry.name).pathname,
    initiator: entry.initiatorType,
    started: Math.round(entry.startTime),
    ended: Math.round(entry.responseEnd),
    transferred: entry.transferSize,
    body: entry.encodedBodySize,
  };
}

export async function loadPathMaterials(path) {
  const started = performance.now();
  const module = await path.materialModule();
  const facts = await module.inspect();
  const finished = performance.now();
  const resources = performance
    .getEntriesByType('resource')
    .filter(entry => entry.startTime >= started - 2 && entry.responseEnd <= finished + 80)
    // 归属注解请求由 annotation.js 单独留痕，不混入“路径实际加载材料”。
    .filter(entry => !new URL(entry.name).pathname.includes('owner-annotations'))
    .map(simpleEntry);
  return {
    facts,
    resources,
    loadedAt: new Date().toISOString(),
  };
}
