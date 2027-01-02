import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm' };

// A server that cuts the connection for chosen files, as a full queue does.
async function flaky(drops) {
  const pages = [];
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path.endsWith('/') || path.endsWith('.html')) pages.push(path);
    const name = path.split('/').pop();
    if (drops[name] > 0) {
      drops[name]--;
      return request.socket.destroy();
    }
    try {
      const body = await readFile(
        new URL('../../docs' + path + (path.endsWith('/') ? 'index.html' : ''), import.meta.url),
      );
      response.writeHead(200, {
        'Content-Type': types[name.split('.').pop() || 'html'] ?? 'application/octet-stream',
        Connection: 'close',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { pages, url: 'http://127.0.0.1:' + server.address().port + '/app/', close: () => server.close() };
}

test('the app recovers from dropped files and explains a lasting failure', { timeout: 90000 }, async (t) => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  async function open(path, drops) {
    const server = await flaky(drops);
    t.after(() => server.close());
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(15000);
    await page.goto(server.url + path);
    return { page, server };
  }
  // A page module, a worker module, the stylesheet and two failures in a row.
  for (const [path, drops, loads] of [
    ['?sample', { 'viewer.js': 1 }, 2],
    ['?sample', { 'elbow.js': 1 }, 2],
    ['?sample', { 'app.css': 1 }, 2],
    ['?sample', { 'app.js': 2 }, 3],
    ['?sample', {}, 1],
  ]) {
    const { page, server } = await open(path, drops);
    await page.waitForSelector('#view canvas');
    assert.equal(await page.innerText('#total'), '4');
    assert.equal(server.pages.length, loads, JSON.stringify(drops));
  }
  const review = await open('bcf.html?sample', { 'topics.js': 1 });
  await review.page.waitForSelector('#results:visible');
  assert.equal(review.server.pages.length, 2);

  // Each good start restores all three attempts for the same tab.
  for (const [path, file, started] of [
    ['', 'viewer.js', 'body[data-ready]'],
    ['bcf.html?sample', 'topics.js', '#results:visible'],
  ]) {
    const drops = { [file]: 2 };
    const { page, server } = await open(path, drops);
    await page.waitForSelector(started);
    drops[file] = 2;
    await page.reload();
    await page.waitForSelector(started);
    assert.equal(server.pages.length, 6, file);
  }

  // A file that never arrives must not reload forever, even when the rest of
  // the app starts without it.
  for (const [path, file] of [
    ['', 'viewer.js'],
    ['', 'app.css'],
    ['bcf.html', 'topics.css'],
  ]) {
    const { page, server } = await open(path, { [file]: Infinity });
    await page.waitForSelector('#notice:not(:empty)');
    assert.match(await page.innerText('#notice'), /did not load.*--protocol HTTP\/1\.1/);
    await page.waitForTimeout(1200);
    assert.equal(server.pages.length, 4, file);
  }
});
