const { chromium } = require('/usr/local/lib/node_modules/playwright');
const CHROME = '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome';
(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  // 首页静态导航 -> 依赖路径核对页
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.getByRole('link', { name: '依赖路径核对页' }).first().click();
  await page.waitForURL('**/chunk-trials/path-review.html', { timeout: 10000 });
  await page.waitForSelector('#enter-review', { timeout: 10000 });
  console.log('home nav ->', page.url());

  // 试测台导航 -> 依赖路径核对页
  await page.goto('http://127.0.0.1:5173/chunk-trials.html', { waitUntil: 'networkidle' });
  await page.locator('nav').getByRole('link', { name: '依赖路径核对页' }).click();
  await page.waitForURL('**/chunk-trials/path-review.html', { timeout: 10000 });
  await page.waitForSelector('#enter-review', { timeout: 10000 });
  console.log('bench nav ->', page.url());

  // 核对页返回首页链接
  await page.click('nav.topnav a[href="../"]');
  await page.waitForURL('http://127.0.0.1:5173/', { timeout: 10000 });
  console.log('back home ->', page.url());

  if (errors.length) { console.log('PAGE ERRORS:', errors); process.exit(1); }
  console.log('NAV OK');
  await browser.close();
})().catch(e => { console.error('NAV FAIL', e); process.exit(1); });
