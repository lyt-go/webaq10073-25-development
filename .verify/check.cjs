/* 自建验收脚本：按任务叙述演练依赖路径核对页的全部关键场景。
   运行：node /workspace/.verify/check.cjs
   使用镜像内已安装的 Chromium 与全局 Playwright。 */
const { chromium } = require('/usr/local/lib/node_modules/playwright');

const BASE = 'http://127.0.0.1:5173';
const CHROME = '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome';
const LEDGER_KEY = 'bundle-audit-desk:path-review-ledger-v1';
const BENCH_KEY = 'bundle-audit-desk:chunk-trial-receipts';

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ::  ${detail}` : ''}`);
}

async function waitFor(predicate, timeout = 20000, label = 'condition') {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { last = await predicate(); } catch { last = undefined; }
    if (last) return last;
    await new Promise(r => setTimeout(r, 120));
  }
  throw new Error(`等待超时: ${label}`);
}

function trackAnnotations(page, bucket) {
  page.on('request', req => {
    if (req.url().includes('owner-annotations')) {
      bucket.push({ url: req.url(), headers: req.headers(), at: Date.now() });
    }
  });
  page.on('pageerror', err => console.log('  [pageerror]', err.message));
  page.on('console', msg => {
    if (msg.type() === 'error') console.log('  [console.error]', msg.text().slice(0, 300));
  });
}

async function readLedger(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}'), LEDGER_KEY);
}
async function readBench(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'), BENCH_KEY);
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  // ============ 场景一：门控 + 两条路径办理人 + 首次切换迟到 + 按当前已核验路径签发 + 回查 + 新标签试测台 ============
  const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const benchEarly = await ctx1.newPage();
  const benchAnns = [];
  trackAnnotations(benchEarly, benchAnns);
  await benchEarly.goto(`${BASE}/chunk-trials.html`, { waitUntil: 'networkidle' });
  await benchEarly.waitForTimeout(600);
  check('新标签页打开试测台后、未运行场景前不请求归属注解', benchAnns.length === 0, `请求数=${benchAnns.length}`);

  const page = await ctx1.newPage();
  const anns = [];
  trackAnnotations(page, anns);
  await page.goto(`${BASE}/chunk-trials/path-review.html`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  check('依赖路径核对页首开不请求归属注解（进入复核/选中之前）', anns.length === 0, `请求数=${anns.length}`);

  // 根路径别名也能到达同一页
  const aliasPage = await ctx1.newPage();
  await aliasPage.goto(`${BASE}/path-review.html`, { waitUntil: 'networkidle' });
  await aliasPage.waitForTimeout(800);
  check('根路径 /path-review.html 别名跳转到规范页面', aliasPage.url().includes('/chunk-trials/path-review.html'), aliasPage.url());
  await aliasPage.close();

  await page.click('#enter-review');
  await waitFor(async () => {
    const t = await page.locator('.path-card[data-path-id="receipt"] .owner-name').textContent();
    return t && t.includes('发布复核员') ? t : null;
  }, 10000, '签发回执办理人');
  const overviewOwner = await waitFor(async () => {
    const t = await page.locator('.path-card[data-path-id="overview"] .owner-name').textContent();
    return t && t.includes('观测值班员') ? t : null;
  }, 10000, '监测概览办理人');
  check('整组复核一次显示两条路径办理人', true, `签发回执=发布复核员; 监测概览=${overviewOwner.trim()}`);
  const groupReq = anns.find(a => a.headers['x-annotation-purpose'] === 'group');
  check('进入路径复核时发起整组归属注解请求', Boolean(groupReq), groupReq?.url);

  // 给“第一次切换”的 switch 注解请求加 2.5s 迟到
  let firstSwitchDelayed = false;
  await page.route(/owner-annotations\.json/, async route => {
    const h = route.request().headers();
    if (h['x-annotation-purpose'] === 'switch' && !firstSwitchDelayed) {
      firstSwitchDelayed = true;
      await new Promise(r => setTimeout(r, 2500));
    }
    await route.continue();
  });

  await page.click('.path-card[data-path-id="receipt"]'); // 第一次切换：签发回执（注解迟到）
  await page.waitForTimeout(350);
  const delayedSwitchReq = anns.find(a => a.headers['x-annotation-purpose'] === 'switch' && a.headers['x-annotation-switch']);
  check('第一次切换确实发起了归属注解请求（且被延迟）', Boolean(delayedSwitchReq), delayedSwitchReq?.headers['x-annotation-switch']);
  const receiptBadgeDuring = await page.locator('.path-card[data-path-id="receipt"] .badge').textContent();
  check('迟到期间签发回执卡片显示下载中/未核验', /下载中|未核验/.test(receiptBadgeDuring), receiptBadgeDuring);

  await page.click('.path-card[data-path-id="overview"]'); // 连续切换到监测概览
  await waitFor(async () => {
    const t = await page.locator('.path-card[data-path-id="overview"] .badge').textContent();
    return t.includes('已核验') ? t : null;
  }, 10000, '监测概览核验完成');
  const currentOwner = await page.locator('#current-owner').textContent();
  check('第二次切换后当前所选监测概览查到各自办理人', currentOwner.includes('观测值班员'), currentOwner);

  // 此时第一次切换的回执注解仍可能在迟到途中；对当前已核验的监测概览签发
  await page.click('#claim-button');
  const effectiveOverview = await waitFor(
    () => page.locator('#receipt-list .claim-item[data-path-id="overview"][data-effective="true"]').count()
      .then(n => n === 1 ? n : null),
    20000, '监测概览生效回执',
  );
  check('迟到场景下签发的是当前所选且已核验的监测概览路径', effectiveOverview === 1);
  await page.waitForTimeout(300);
  const detailMaterialText = await page.locator('#material-table').textContent();
  check('按路径材料表只含材料模块，不混入归属注解请求', !detailMaterialText.includes('owner-annotations'), detailMaterialText.replace(/\s+/g, ' ').slice(0, 160));
  const ovItemTextNow = await page.locator('#receipt-list .claim-item[data-path-id="overview"]').textContent();
  check('回执展开依据中的材料事实正常渲染（无 [object HTMLLIElement]）', !ovItemTextNow.includes('[object'));
  const receiptItemsBeforeLate = await page.locator('#receipt-list .claim-item[data-path-id="receipt"]').count();
  check('迟到的签发回执切换没有产生任何签发回执办理', receiptItemsBeforeLate === 0, `receipt办理数=${receiptItemsBeforeLate}`);

  // 等第一次切换的迟到传输落账并可回查
  await waitFor(async () => {
    const rows = await page.locator('#transfer-rows tr').allTextContents();
    return rows.some(t => t.includes('切换·签发回执路径') && t.includes('HTTP 200')) ? true : null;
  }, 15000, '第一次切换传输回查行');
  const transferText = await page.locator('#transfer-rows').textContent();
  check('签发回执列表/传输回查中保留第一次切换的真实传输（HTTP 200 + 字节）',
    /切换·签发回执路径[\s\S]{0,120}HTTP 200/.test(transferText));
  const ledger1 = await readLedger(page);
  const switch1 = ledger1.switches.find(s => s.kind === 'switch' && s.pathId === 'receipt');
  check('迟到切换在台账中保留注解请求与真实传输字节',
    Boolean(switch1?.annotation?.requestId && switch1.annotation.httpStatus === 200),
    `transferBytes=${switch1?.annotation?.transferBytes}`);
  check('场景一仅生成 1 笔办理且关联监测概览',
    ledger1.claims.length === 1 && ledger1.claims[0].pathId === 'overview' && ledger1.claims[0].effective === true,
    JSON.stringify(ledger1.claims.map(c => ({ p: c.pathId, e: c.effective, o: c.owner }))));
  const ovClaim = ledger1.claims[0];
  check('监测概览办理含路径依据、材料资源与两次真实注解请求（切换+签发前）',
    Array.isArray(ovClaim.basis?.route) && ovClaim.basis.route[1] === '监测概览'
    && ovClaim.resources.length > 0
    && ovClaim.annotationRequests.length === 2
    && ovClaim.annotationRequests.every(r => r.requestId),
    `resources=${ovClaim.resources.length}, ann=${ovClaim.annotationRequests.length}`);
  const ovItemTrace = await page.locator('#receipt-list .claim-item[data-path-id="overview"]').textContent();
  check('签发回执列表的回执依据内可回查第一次（迟到）切换的真实注解传输',
    ovItemTrace.includes('同次复核的全部路径切换注解传输') && ovItemTrace.includes('切换·签发回执路径'),
    'receipt item session trace missing');

  // 通过页面上的“在新标签页打开试测台”链接打开新标签
  const [popup] = await Promise.all([
    ctx1.waitForEvent('page', { timeout: 8000 }),
    page.click('#open-bench'),
  ]);
  await popup.waitForLoadState('networkidle');
  check('核对页提供 target=_blank 的试测台入口', popup.url().includes('/chunk-trials.html'), popup.url());
  await popup.close();

  // 早先打开的试测台标签刷新后应能看到镜像回执列表
  await benchEarly.reload({ waitUntil: 'networkidle' });
  await waitFor(async () => benchEarly.locator('#receipt-list .receipt-record[data-path-id="overview"]').count()
    .then(n => n >= 1 ? n : null), 10000, '试测台回执列表镜像');
  const benchText = await benchEarly.locator('#receipt-list').textContent();
  check('新标签试测台的签发回执列表可回查监测概览办理与办理人',
    benchText.includes('监测概览路径') && benchText.includes('观测值班员') && benchText.includes('真实归属注解请求'));
  const benchRecords = await readBench(benchEarly);
  const mirrored = benchRecords.find(r => r.kind === 'path-issuance' && r.pathId === 'overview');
  check('试测台回执键中存在路径办理镜像且带注解请求', Boolean(mirrored?.annotationRequests?.length >= 2),
    `benchRecords=${benchRecords.length}`);
  const benchPanel = await benchEarly.locator('#path-transfer-panel').textContent();
  check('试测台签发回执列表下方的传输回查面板含第一次切换（迟到）请求',
    benchPanel.includes('路径切换 · 签发回执路径') && benchPanel.includes('HTTP 200'),
    benchPanel.replace(/\s+/g, ' ').slice(0, 200));
  check('试测台整页加载与列表渲染本身未请求归属注解', benchAnns.length === 0, `请求数=${benchAnns.length}`);

  await ctx1.close();

  // ============ 场景二：领取人先领签发回执，等待中切换监测概览又切回，重新领取；旧办理晚到被围栏拦截 ============
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const p2 = await ctx2.newPage();
  const anns2 = [];
  trackAnnotations(p2, anns2);
  await p2.goto(`${BASE}/chunk-trials/path-review.html`, { waitUntil: 'networkidle' });
  await p2.click('#enter-review');
  await waitFor(() => p2.locator('.path-card[data-path-id="receipt"] .owner-name').textContent().then(t => t.includes('发布复核员')), 10000, '回执办理人');
  await p2.click('.path-card[data-path-id="receipt"]');
  await waitFor(() => p2.locator('.path-card[data-path-id="receipt"] .badge').textContent().then(t => t.includes('已核验')), 10000, '回执卡片核验');

  // 第一次领取（旧办理 #1）
  await p2.click('#claim-button');
  await waitFor(() => p2.locator('#pending-list li').count().then(n => n >= 1), 5000, '办理中列表出现');
  let ledger2 = await readLedger(p2);
  const claim1 = ledger2.claims.find(c => c.seq === 1 && c.pathId === 'receipt');
  check('第一次领取创建签发回执路径办理 #1', Boolean(claim1), claim1?.id);

  // 精确让 #1 的“签发前复核”注解请求迟到 3 秒（按关联头识别）
  await p2.route(/owner-annotations\.json/, async route => {
    const h = route.request().headers();
    if (h['x-annotation-claim'] === claim1.id) {
      await new Promise(r => setTimeout(r, 3000));
    }
    await route.continue();
  });

  // 等待中选监测概览，再点回签发回执
  await p2.waitForTimeout(250);
  await p2.click('.path-card[data-path-id="overview"]');
  await waitFor(() => p2.locator('.path-card[data-path-id="overview"] .badge').textContent().then(t => t.includes('已核验')), 10000, '概览核验');
  await p2.click('.path-card[data-path-id="receipt"]');
  await waitFor(() => p2.locator('.path-card[data-path-id="receipt"] .badge').textContent().then(t => t.includes('已核验')), 10000, '回执重新核验');

  // 再次领取同一路径（重新领取 #2）
  await p2.click('#claim-button');

  // 等两笔都落定：恰好 1 份生效原件（#2），#1 晚到被拦
  await waitFor(async () => {
    const items = await p2.locator('#receipt-list .claim-item[data-path-id="receipt"]').count();
    const effective = await p2.locator('#receipt-list .claim-item[data-path-id="receipt"][data-effective="true"]').count();
    const blocked = await p2.locator('#receipt-list .claim-item[data-path-id="receipt"] .state-pill.late-blocked').count();
    return items === 2 && effective === 1 && blocked === 1 ? { items, effective, blocked } : null;
  }, 25000, '两笔办理仲裁完成');

  ledger2 = await readLedger(p2);
  const c1 = ledger2.claims.find(c => c.seq === 1);
  const c2 = ledger2.claims.find(c => c.seq === 2);
  check('两次办理都存在且各自关联当时所选路径（均为签发回执，切换概览未改写快照）',
    c1?.pathId === 'receipt' && c2?.pathId === 'receipt'
    && c1.basis?.route?.[1] === '签发回执' && c2.basis?.route?.[1] === '签发回执',
    `c1=${c1?.pathId}/${c1?.basis?.route?.[1]} c2=${c2?.pathId}/${c2?.basis?.route?.[1]}`);
  check('重新领取的 #2 成为唯一已生效原件', c2?.effective === true && Boolean(c2.originalNo), c2?.originalNo);
  check('晚到的旧办理 #1 被围栏拦截、未新增第二份原件',
    c1?.effective === false && c1?.state === 'late-blocked' && /已有有效签发原件|重新领取/.test(c1.blockedReason ?? ''),
    c1?.blockedReason);
  const effectiveCount = ledger2.claims.filter(c => c.pathId === 'receipt' && c.effective).length;
  check('签发回执路径生效原件数量恰为 1', effectiveCount === 1, `count=${effectiveCount}`);
  check('两次办理保留各自真实注解请求（请求编号不同）',
    c1.annotationRequests?.some(r => r.purpose === 'claim') && c2.annotationRequests?.some(r => r.purpose === 'claim')
    && c1.annotationRequests[0].requestId !== c2.annotationRequests[0].requestId
    && new Set([...c1.annotationRequests, ...c2.annotationRequests].map(r => r.requestId)).size >= 4,
    `c1req=${c1.annotationRequests?.length} c2req=${c2.annotationRequests?.length}`);
  check('旧办理 #1 的迟到签发前请求真实发生并留痕（含延迟关联头）',
    anns2.some(a => a.headers['x-annotation-claim'] === claim1.id),
    `total ann requests=${anns2.length}`);
  const item1Text = await p2.locator(`#receipt-list .claim-item[data-claim-id="${c1.id}"]`).textContent();
  check('回执列表中旧办理展示晚到/未生效原因且可展开核对', /晚到旧办理/.test(item1Text) && /原件/.test(item1Text));
  const item2Text = await p2.locator(`#receipt-list .claim-item[data-claim-id="${c2.id}"]`).textContent();
  check('回执列表中新办理展示已盖章与原件编号', /已盖章/.test(item2Text) && item2Text.includes(c2.originalNo), c2.originalNo);

  // 试测台列表同样能回查两笔
  const bench2 = await ctx2.newPage();
  await bench2.goto(`${BASE}/chunk-trials.html`, { waitUntil: 'networkidle' });
  await waitFor(() => bench2.locator('#receipt-list .receipt-record[data-path-id="receipt"]').count().then(n => n >= 2), 10000, '试测台两笔镜像');
  const bench2Records = await readBench(bench2);
  const receiptRecs = bench2Records.filter(r => r.kind === 'path-issuance' && r.pathId === 'receipt');
  check('试测台签发回执列表含同一路径的两次办理记录', receiptRecs.length === 2, `n=${receiptRecs.length}`);
  check('试测台记录各自带依据与注解请求', receiptRecs.every(r => (r.annotationRequests?.length ?? 0) >= 2 && Array.isArray(r.route)));
  await ctx2.close();

  // ============ 场景三：原有试测台 trace/完整复核 仍可运行且请求注解 ============
  const ctx3 = await browser.newContext();
  const p3 = await ctx3.newPage();
  const anns3 = [];
  trackAnnotations(p3, anns3);
  await p3.goto(`${BASE}/chunk-trials.html`, { waitUntil: 'networkidle' });
  await p3.selectOption('select[name="recipe"]', 'trace');
  await p3.selectOption('select[name="variant"]', 'detail');
  await p3.click('#trial button[type="submit"]');
  await waitFor(() => p3.locator('#trial-result li').count().then(n => n >= 2 ? n : null), 15000, 'trace 结果两行');
  const traceText = await p3.locator('#trial-result').textContent();
  check('试测台依赖路径完整复核仍显示两条路径与办理人',
    traceText.includes('签发回执') && traceText.includes('发布复核员') && traceText.includes('监测概览') && traceText.includes('观测值班员'),
    traceText.replace(/\s+/g, ' ').slice(0, 200));
  await p3.waitForTimeout(500);
  check('试测台完整复核运行时会请求归属注解', anns3.length >= 1, `anns=${anns3.length}`);
  await ctx3.close();

  await browser.close();

  const failed = results.filter(r => !r.ok);
  console.log(`\n===== ${results.length - failed.length}/${results.length} 通过 =====`);
  if (failed.length) {
    console.log('失败项：');
    for (const f of failed) console.log(` - ${f.name} :: ${f.detail}`);
    process.exit(1);
  }
})().catch(err => { console.error('脚本异常:', err); process.exit(2); });
