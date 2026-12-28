// Run against the output of revision_review.py with Chrome and playwright-core.
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

async function interactions(page, card, changes, json) {
  const active = () => page.locator('[aria-pressed=true]').getAttribute('data-filter');
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto(page.url() + '#new');
  await page.reload();
  assert.equal(await card.count(), 50);
  assert.equal(await active(), 'new');
  assert(await page.locator('#previous').isDisabled());
  assert.equal(await page.locator('img').count(), 0);
  assert((await card.first().textContent()).includes(changes[0].current.a.name));
  assert.equal(await page.evaluate(() => document.body.scrollWidth > innerWidth), false);
  await page.locator('#next').click();
  assert((await card.first().textContent()).includes(changes[50].pair_id));
  const printed = await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'));
    const text = document.getElementById('print').textContent;
    window.dispatchEvent(new Event('afterprint'));
    return text;
  });
  assert.deepEqual(printed.match(/pair-[0-9a-f]{32}/g),
    changes.filter(c => c.status === 'new').map(c => c.pair_id));
  assert((await card.first().textContent()).includes(changes[50].pair_id));
  await page.locator('#previous').click();
  assert((await card.first().textContent()).includes(changes[0].pair_id));
  await page.locator('input').fill(changes.at(-1).pair_id);
  await page.locator('#empty').waitFor();
  await page.locator('[data-filter=all]').click();
  assert.equal(await card.count(), 1);
  assert(await page.locator('#pages').isHidden());
  await page.goBack();
  await page.locator('#empty').waitFor();
  assert.equal(await active(), 'new');
  await page.goForward();
  await card.first().waitFor();
  assert.equal(await active(), 'all');
  assert.equal(await card.count(), 1);
  assert((await card.first().textContent()).includes(changes.at(-1).pair_id));
  const download = page.waitForEvent('download');
  await page.locator('#save').click();
  assert.deepEqual(await readFile(await (await download).path()), json);

  // Exercise a valid coordinate that would lose precision in JSON.parse.
  const precise = await page.evaluate(row => {
    row.point_a_mm = [123, 1e-7, -1.25];
    const raw = JSON.stringify(row).replace('"point_a_mm":[123,', '"point_a_mm":[9007199254740993,');
    return evidence('Current', readReport(raw)).textContent;
  }, changes[0].current);
  assert(precise.includes('9007199254740993, 1e-7, -1.25'));
  assert(precise.includes(changes[0].current.a.name));
}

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
    page.on('dialog', dialog => {
      errors.push(dialog.message());
      return dialog.dismiss();
    });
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
      if (await page.locator('#pages').count()) await interactions(page, card, changes, json);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
}

(async () => {
  const folders = process.argv.slice(2);
  if (!folders.length) throw new Error('Expected a revision_review.py output directory');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const folder of folders) await check(browser, folder);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
