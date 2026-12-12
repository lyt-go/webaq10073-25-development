const { chromium } = require('/usr/local/lib/node_modules/playwright');
const CHROME = '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome';
(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('console', m => { if (m.type() === 'error') console.log('[console.error]', m.text().slice(0, 200)); });
  page.on('pageerror', e => console.log('[pageerror]', e.message));
  page.on('response', r => { if (r.url().includes('owner-annotations')) console.log('[response]', r.status(), r.request().headers()['x-annotation-purpose'], r.request().headers()['x-annotation-claim'] ?? ''); });
  await page.goto('http://127.0.0.1:5173/chunk-trials/path-review.html', { waitUntil: 'networkidle' });
  await page.click('#enter-review');
  await page.waitForTimeout(1000);

  let firstSwitchDelayed = false;
  await page.route(/owner-annotations\.json/, async route => {
    const h = route.request().headers();
    console.log('[route hit]', h['x-annotation-purpose'], h['x-annotation-switch'] ? 'switch=' + h['x-annotation-switch'].slice(0,8) : '', h['x-annotation-claim'] ? 'claim=' + h['x-annotation-claim'].slice(0,8) : '');
    if (h['x-annotation-purpose'] === 'switch' && !firstSwitchDelayed) {
      firstSwitchDelayed = true;
      console.log('[route] delaying first switch 2500ms');
      await new Promise(r => setTimeout(r, 2500));
    }
    await route.continue();
    console.log('[route continued]');
  });

  await page.click('.path-card[data-path-id="receipt"]');
  await page.waitForTimeout(350);
  await page.click('.path-card[data-path-id="overview"]');
  await page.waitForFunction(() => {
    const b = document.querySelector('.path-card[data-path-id="overview"] .badge');
    return b && b.textContent.includes('已核验');
  }, { timeout: 10000 }).catch(e => console.log('wait badge fail', e.message));
  console.log('overview badge:', await page.locator('.path-card[data-path-id="overview"] .badge').textContent());
  await page.click('#claim-button');
  for (const t of [1000, 2000, 4000, 7000]) {
    await page.waitForTimeout(t === 1000 ? 1000 : t - [0,1000,3000,7000][[1000,2000,4000,7000].indexOf(t)]);
    console.log(`--- t~${t} claim-status:`, (await page.locator('#claim-status').textContent()).slice(0, 160));
    const n = await page.locator('#receipt-list .claim-item[data-path-id="overview"][data-effective="true"]').count();
    console.log('effective overview items:', n);
  }
  const ledger = await page.evaluate(() => JSON.parse(localStorage.getItem('bundle-audit-desk:path-review-ledger-v1') || '{}'));
  console.log('claims:', JSON.stringify((ledger.claims||[]).map(c => ({seq:c.seq, path:c.pathId, state:c.state, phase:c.phase, eff:c.effective})), null, 1));
  await browser.close();
})().catch(e => { console.error('SCRIPT ERR', e); process.exit(1); });
