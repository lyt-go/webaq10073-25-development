const { chromium } = require('/usr/local/lib/node_modules/playwright');
const CHROME = '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome';
(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:5173/chunk-trials/path-review.html', { waitUntil: 'networkidle' });
  await page.screenshot({ path: '/workspace/.verify/shots/01-initial.png', fullPage: true });
  await page.click('#enter-review');
  await page.waitForFunction(() => document.querySelector('.path-card[data-path-id="receipt"] .owner-name')?.textContent.includes('发布复核员'));
  await page.click('.path-card[data-path-id="receipt"]');
  await page.waitForFunction(() => document.querySelector('.path-card[data-path-id="receipt"] .badge')?.textContent.includes('已核验'));
  await page.waitForTimeout(800);
  await page.screenshot({ path: '/workspace/.verify/shots/02-receipt-selected.png', fullPage: true });
  await page.click('#claim-button');
  await page.waitForSelector('#receipt-list .claim-item[data-effective="true"]', { timeout: 15000 });
  await page.waitForTimeout(1200);
  // expand the first receipt details
  await page.locator('#receipt-list details').first().evaluate(d => d.open = true);
  await page.screenshot({ path: '/workspace/.verify/shots/03-issued.png', fullPage: true });
  // bench page
  const bench = await ctx.newPage();
  await bench.goto('http://127.0.0.1:5173/chunk-trials.html', { waitUntil: 'networkidle' });
  await bench.waitForTimeout(800);
  await bench.screenshot({ path: '/workspace/.verify/shots/04-bench-list.png', fullPage: true });
  await browser.close();
  console.log('shots done');
})().catch(e => { console.error(e); process.exit(1); });
