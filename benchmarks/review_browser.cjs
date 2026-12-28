// Run against the output of revision_review.py with Chrome and playwright-core.
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

async function check(browser, folder) {
  const url = pathToFileURL(join(folder, 'review.html')).href;
  const json = await readFile(join(folder, 'review.json'));
  const { changes } = JSON.parse(json);
  const last = changes.at(-1).pair_id;
  const openTimes = [], searchTimes = [];
  const median = values => values.sort((a, b) => a - b)[2];
  for (let i = 0; i <= 5; i++) {
    const page = await browser.newPage({ viewport: { width: 1320, height: 900 }, offline: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const start = performance.now();
    await page.goto(url);
    const [heading, , nodes] = await page.evaluate(() => [
      document.querySelector('h2').textContent,
      document.body.offsetHeight, // Include initial layout.
      document.getElementsByTagName('*').length,
    ]);
    assert(heading.includes(String(changes.length)));
    const opened = performance.now() - start;
    const query = performance.now();
    await page.locator('input').fill(last);
    await page.waitForFunction(() => document.querySelector('h2').textContent.startsWith('1 pair'));
    const card = page.locator('details[data-status]:visible');
    assert.equal(await card.count(), 1);
    assert((await card.textContent()).includes(last));
    const searched = performance.now() - query;
    if (i > 0) {
      openTimes.push(opened);
      searchTimes.push(searched);
    }
    if (i === 5) {
      console.log(folder, nodes, 'elements, median ms to open and find final pair',
        Math.round(median(openTimes)), Math.round(median(searchTimes)));
      // Also allow measuring an older, unpaginated review.
      if (await page.locator('#pages').count()) {
        await page.goto(url + '#new');
        await page.reload();
        assert.equal(await card.count(), 50);
        assert.equal(await page.locator('[data-filter=new]').getAttribute('aria-pressed'), 'true');
        assert(await page.locator('#previous').isDisabled());
        await page.locator('#next').click();
        assert((await card.first().textContent()).includes(changes[50].pair_id));
        await page.locator('#previous').click();
        assert((await card.first().textContent()).includes(changes[0].pair_id));
        await page.locator('input').fill(last);
        await page.locator('#empty').waitFor();
        await page.locator('[data-filter=all]').click();
        assert.equal(await card.count(), 1);
        assert(await page.locator('#pages').isHidden());
        const download = page.waitForEvent('download');
        await page.locator('#save').click();
        assert.deepEqual(await readFile(await (await download).path()), json);
      }
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const folder of process.argv.slice(2)) await check(browser, folder);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
