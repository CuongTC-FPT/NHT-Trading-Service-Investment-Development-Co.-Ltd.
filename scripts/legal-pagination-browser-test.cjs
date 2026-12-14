const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const express = require('../backend/node_modules/express');

const root = path.resolve(__dirname, '..');
const artifacts = path.join(root, 'tmp');
const profile = path.join(artifacts, `legal-browser-profile-${Date.now()}`);
const codec = require('../js/legal-content');
const imageUrl = 'https://res.cloudinary.com/demo/image/upload/nht-pagination-test.png';
const app = express();
let limited = false;
const doc = {
  id: '12345678-1234-4234-8234-123456789abc', title: 'Thông tư thử nghiệm',
  summary: 'Tóm tắt để kiểm tra chức năng bảo vệ nội dung.',
  content: ('Điều 1. Nội dung thông tư tiếng Việt có dấu, áp dụng cho doanh nghiệp.\n\n').repeat(120)
    + codec.imageToken(imageUrl, 'Ảnh cao hơn một trang') + '\n\n'
    + 'Nội dung sau ảnh.\n' + '😀'.repeat(1600) + '\n'
    + ('Điều 2. Các quy định tiếp theo và trách nhiệm thực hiện.\n').repeat(100),
  imageUrl: '/picture/logo-transparent.webp',
  sourceUrl: 'https://example.com/original', issuingBody: 'Bộ Tài chính', effectiveDate: '2026-12-01',
};
app.get(['/api/legal-documents', '/api/legal-documents/:id'], (req, res) => {
  if (limited) return res.status(429).set('Retry-After', '25').json({ ok: false, error: 'Rate limited' });
  return res.json(req.params.id ? { ok: true, document: doc } : { ok: true, documents: [doc] });
});
app.get('/thong-tu-phap-luat', (_req, res) => res.sendFile(path.join(root, 'HTML/thong-tu-phap-luat.html')));
for (const folder of ['js', 'css', 'picture', 'fonts']) app.use(`/${folder}`, express.static(path.join(root, folder)));
const server = app.listen(0, '127.0.0.1');
let browser, socket;
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  await new Promise(resolve => server.once('listening', resolve));
  console.log('Started isolated browser test server.');
  fs.mkdirSync(profile, { recursive: true });
  browser = spawn(process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-gpu', '--disable-software-rasterizer', '--no-sandbox',
    '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', fs.openSync(path.join(artifacts, 'legal-pagination-chrome.log'), 'w')], windowsHide: true });
  browser.on('error', error => { console.error(error); process.exitCode = 1; });
  const activePort = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(activePort); i++) await pause(100);
  assert.ok(fs.existsSync(activePort), 'Chrome must start with a local debugging port');
  console.log('Chrome debugging port ready.');
  const port = fs.readFileSync(activePort, 'utf8').split('\n')[0];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
  socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Fetch.requestPaused') {
      const image = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="2400"><rect width="200" height="2400" fill="#e05915"/></svg>';
      send('Fetch.fulfillRequest', {
        requestId: message.params.requestId, responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'image/svg+xml' }],
        body: Buffer.from(image).toString('base64'),
      }).catch(error => { console.error(error); process.exitCode = 1; });
    }
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timed out: ${method}`)); }, 8000);
    pending.set(id, { resolve: result => { clearTimeout(timer); resolve(result); }, reject: error => { clearTimeout(timer); reject(error); } });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async expression => {
    for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await pause(100); }
    throw new Error(`Timed out: ${expression}`);
  };
  const base = `http://127.0.0.1:${server.address().port}/thong-tu-phap-luat`;
  const navigate = async suffix => {
    await send('Page.navigate', { url: base + suffix });
    await waitFor('document.readyState === "complete" && !document.querySelector(".legal-document-card--loading")');
  };
  await send('Page.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*nht-pagination-test.png' }] });
  console.log('Connected to Chrome.');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await navigate(`?id=${doc.id}`);
  console.log('Loaded real legal document page.');
  await waitFor('!!document.querySelector("[data-legal-protected]")');
  await waitFor('document.querySelector(".legal-inline-image img")?.naturalHeight === 2400');
  await evaluate('document.fonts.ready');
  await pause(200);
  let desktopPageCount;
  const checkPages = async (width) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 });
    await pause(200);
    const layout = await evaluate(`(() => {
      const pages = [...document.querySelectorAll('.legal-a4-page')];
      return {
        count: pages.length,
        text: [...document.querySelectorAll('.legal-a4-page .legal-content-text')].map(n => n.textContent).join(''),
        headings: [...document.querySelectorAll('.legal-a4-page h1')].map(n => n.textContent).join(''),
        noOverflow: pages.every(p => {
          const b = p.querySelector('.legal-a4-page__body');
          return b.scrollHeight <= b.clientHeight && b.scrollWidth <= b.clientWidth;
        }),
        paperRatio: pages.every(p => Math.abs(p.offsetWidth / p.offsetHeight - 210 / 297) < .003),
        watermarks: pages.every(p => {
          const w = p.querySelector('.legal-a4-page__watermark');
          return w.complete && w.naturalWidth > 0 && Number(getComputedStyle(w).opacity) < .1;
        }),
        numbered: pages.every((p, i) => p.querySelector('.legal-a4-page__number').textContent === 'Trang ' + (i + 1) + ' / ' + pages.length),
        hasContent: pages.every(p => p.querySelector('.legal-a4-page__body').textContent.trim() || p.querySelector('.legal-a4-page__body img')),
        imageCount: document.querySelectorAll('.legal-inline-image img').length,
        horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
      };
    })()`);
    const expected = codec.parse(doc.content).filter(p => p.type === 'text').map(p => p.text).join('');
    assert.equal(layout.text, expected, `All text, whitespace and emoji preserved at ${width}px`);
    assert.equal(layout.headings, doc.title, 'Title preserved exactly once');
    assert.ok(layout.count > 1, 'Long document spans several pages');
    desktopPageCount ??= layout.count;
    assert.equal(layout.count, desktopPageCount, 'A4 page breaks stay identical on every device');
    for (const key of ['noOverflow', 'paperRatio', 'watermarks', 'numbered', 'hasContent']) {
      assert.equal(layout[key], true, `${key} at ${width}px`);
    }
    assert.equal(layout.imageCount, 1, 'Inline image preserved exactly once');
    assert.equal(layout.horizontalOverflow, false, 'No horizontal overflow');
    console.log(`PASS: ${width}px, ${layout.count} A4 pages, complete text, tall image, watermark and numbering.`);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(artifacts, `legal-a4-${width}.png`), Buffer.from(shot.data, 'base64'));
  };
  for (const width of [1280, 390, 320, 1280]) await checkPages(width);
  const result = await evaluate(`(() => {
    const checks = {};
    const content = document.querySelector('.legal-document-detail__content');
    const selection = getSelection();
    const select = node => { const range = document.createRange(); range.selectNodeContents(node); selection.removeAllRanges(); selection.addRange(range); };
    const cancelled = (target, type, init = {}) => {
      const EventType = type === 'keydown' ? KeyboardEvent : Event;
      return !target.dispatchEvent(new EventType(type, { bubbles: true, cancelable: true, ...init }));
    };
    checks.cssBlocksSelection = getComputedStyle(content).userSelect === 'none';
    checks.contextBlocked = cancelled(content, 'contextmenu');
    checks.selectionBlocked = cancelled(content, 'selectstart');
    checks.dragBlocked = cancelled(content, 'dragstart');
    checks.directCopyBlocked = cancelled(content, 'copy');
    checks.toastVisible = !document.querySelector('.legal-copy-notice').hidden;
    checks.toastAccessible = document.querySelector('.legal-copy-notice').getAttribute('role') === 'status';
    select(content);
    checks.bodyCopyWithContentBlocked = cancelled(document.body, 'copy');
    checks.ctrlCBlocked = cancelled(document.body, 'keydown', { key: 'c', ctrlKey: true });
    checks.cmdCBlocked = cancelled(document.body, 'keydown', { key: 'c', metaKey: true });
    select(document.body);
    checks.selectAllCopyBlocked = cancelled(document.body, 'copy');
    selection.removeAllRanges();
    const footer = document.querySelector('footer p');
    select(footer);
    checks.footerCopyAllowed = !cancelled(footer, 'copy');
    checks.footerContextAllowed = !cancelled(footer, 'contextmenu');
    checks.sourceContextAllowed = !cancelled(document.querySelector('.legal-document-detail__source'), 'contextmenu');
    const input = document.createElement('input'); input.value = 'Tra cứu'; document.body.append(input); input.focus(); input.select();
    checks.inputCopyAllowed = !cancelled(input, 'copy');
    checks.inputCtrlCAllowed = !cancelled(input, 'keydown', { key: 'c', ctrlKey: true });
    const editor = document.createElement('div'); editor.contentEditable = 'true'; editor.textContent = 'Soạn thảo'; document.body.append(editor);
    checks.editableCopyAllowed = !cancelled(editor, 'copy');
    input.remove(); editor.remove(); selection.removeAllRanges();
    return checks;
  })()`);
  for (const [name, passed] of Object.entries(result)) assert.equal(passed, true, name);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'No mobile horizontal overflow');
  const screenshot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(artifacts, 'legal-a4-mobile-check.png'), Buffer.from(screenshot.data, 'base64'));
  await pause(3200);
  assert.equal(await evaluate('document.querySelector(".legal-copy-notice").hidden'), true, 'Toast dismisses automatically');
  await navigate('');
  await waitFor('!!document.querySelector(".legal-document-card__title-link")');
  assert.equal(await evaluate('document.querySelector("[data-legal-protected]") === null'), true, 'Listing stays selectable');
  await evaluate('document.querySelector("#legalSearch").value = "không tồn tại"; document.querySelector("#legalSearch").dispatchEvent(new Event("input"))');
  assert.equal(await evaluate('!!document.querySelector(".legal-empty")'), true, 'Search still filters documents');
  limited = true;
  await navigate(`?id=${doc.id}`);
  await waitFor('!!document.querySelector(".legal-empty--error")');
  assert.equal(await evaluate('document.querySelector(".legal-empty--error").textContent.includes("25 giây")'), true, 'Detail explains retry delay');
  await navigate('');
  await waitFor('!!document.querySelector(".legal-empty--error")');
  assert.equal(await evaluate('document.querySelector(".legal-empty--error").textContent.includes("25 giây")'), true, 'Listing explains retry delay');
  limited = false;
  doc.content = 'Bài viết ngắn chỉ cần một trang A4.';
  doc.imageUrl = '';
  await navigate(`?id=${doc.id}`);
  await waitFor('document.querySelector("[data-page-count]")?.dataset.pageCount === "1"');
  assert.equal(await evaluate('document.querySelector(".legal-content-text").textContent'), doc.content, 'Short document uses one page');
  console.log(`PASS: ${Object.keys(result).length} content protection/scope checks, mobile layout, automatic toast dismissal, listing search, and list/detail 429 messages.`);
  await send('Browser.close');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (socket) socket.close();
  if (browser && browser.exitCode === null) browser.kill();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  const relativeProfile = path.relative(path.join(root, 'tmp'), path.resolve(profile));
  assert.ok(relativeProfile.startsWith('legal-browser-profile-') && !relativeProfile.includes('..') && !path.isAbsolute(relativeProfile));
  for (let attempt = 0; attempt < 10; attempt++) {
    try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await pause(200); }
  }
});
