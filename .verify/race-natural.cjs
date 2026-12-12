const { chromium } = require('/usr/local/lib/node_modules/playwright');
const CHROME = '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome';
(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('[pageerror]', e.message); process.exitCode = 1; });
  await page.goto('http://127.0.0.1:5173/chunk-trials/path-review.html', { waitUntil: 'networkidle' });
  await page.click('#enter-review');
  await page.waitForFunction(() => document.querySelector('.path-card[data-path-id="receipt"] .owner-name')?.textContent.includes('发布复核员'));
  await page.click('.path-card[data-path-id="receipt"]');
  await page.waitForFunction(() => document.querySelector('.path-card[data-path-id="receipt"] .badge')?.textContent.includes('已核验'));
  // 不注入任何延迟：快速走“#1 领取 -> 概览 -> 回执 -> #2 重新领取”
  await page.click('#claim-button');
  await page.waitForTimeout(150);
  await page.click('.path-card[data-path-id="overview"]');
  await page.waitForFunction(() => document.querySelector('.path-card[data-path-id="overview"] .badge')?.textContent.includes('已核验'));
  await page.click('.path-card[data-path-id="receipt"]');
  await page.waitForFunction(() => document.querySelector('.path-card[data-path-id="receipt"] .badge')?.textContent.includes('已核验'));
  await page.click('#claim-button');
  // 等两笔都落定（最多 20s）
  await page.waitForFunction(() => {
    const items = document.querySelectorAll('#receipt-list .claim-item[data-path-id="receipt"]');
    const eff = document.querySelectorAll('#receipt-list .claim-item[data-path-id="receipt"][data-effective="true"]');
    return items.length === 2 && eff.length === 1;
  }, { timeout: 20000 });
  await page.waitForTimeout(1500); // 让晚到那笔完成围栏判定与渲染
  const ledger = await page.evaluate(() => JSON.parse(localStorage.getItem('bundle-audit-desk:path-review-ledger-v1')));
  const rc = ledger.claims.filter(c => c.pathId === 'receipt');
  console.log('receipt claims:', rc.map(c => ({ seq: c.seq, state: c.state, effective: c.effective, originalNo: c.originalNo, ann: c.annotationRequests.length })));
  const effective = rc.filter(c => c.effective);
  const blocked = rc.filter(c => c.state === 'late-blocked');
  const ok = rc.length === 2 && effective.length === 1 && blocked.length === 1
    && rc.every(c => c.basis?.route?.[1] === '签发回执')
    && rc.every(c => c.annotationRequests.some(r => r.purpose === 'claim'));
  console.log(ok ? 'NATURAL RACE INVARIANT OK' : 'NATURAL RACE FAIL');
  if (!ok) process.exit(1);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
