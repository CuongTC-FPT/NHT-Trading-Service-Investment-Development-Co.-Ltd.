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
app.get('/admin.html', (_req, res) => res.sendFile(path.join(root, 'HTML/admin.html')));
app.get('/api/admin/me', (_req, res) => res.json({ user: { username: 'editor' } }));
app.get('/api/admin/legal-documents', (_req, res) => res.json({ documents: [doc] }));
const uploadedUrl = imageUrl.replace('pagination-test', 'resize-test');
app.post('/api/admin/legal-documents/upload-image', (_req, res) => res.json({ imageUrl: uploadedUrl }));
app.get(['/api/leads', '/api/admin/partner-logos'], (_req, res) => res.json({ leads: [], logos: [] }));
app.put('/api/admin/legal-documents/:id', express.json({ limit: '8mb' }), (req, res) => {
  const { normalizeLegalDocument, validateLegalDocument } = require('../backend/utils/legal-document');
  const article = normalizeLegalDocument(req.body);
  const error = validateLegalDocument(article);
  if (error) return res.status(400).json({ error });
  Object.assign(doc, article);
  return res.json({ ok: true });
});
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
      const image = message.params.request.url === uploadedUrl
        ? '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160"><rect width="320" height="160" fill="#28788c"/></svg>'
        : '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="2400"><rect width="200" height="2400" fill="#e05915"/></svg>';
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
  await send('Fetch.enable', { patterns: [{ urlPattern: '*nht-pagination-test.png' }, { urlPattern: uploadedUrl }] });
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
  await send('Page.navigate', { url: new URL('/admin.html', base).href });
  await waitFor('window.NHTLegalEditor && document.querySelector("[data-edit]")');
  await evaluate('document.querySelector("[data-edit]").click()');
  assert.equal(await evaluate('NHTLegalEditor.getValue()'), doc.content);
  await evaluate(`(() => {
    const quill = Quill.find(document.querySelector('#legalContentEditor'));
    quill.setSelection(4, 0);
    const transfer = new DataTransfer();
    transfer.items.add(new File(['sample'], 'Hình minh họa.png', { type: 'image/png' }));
    const picker = document.querySelector('#legalInlineImage');
    picker.files = transfer.files;
    picker.dispatchEvent(new Event('change'));
  })()`);
  await waitFor('!NHTLegalEditor.isUploading() && !!document.querySelector(".legal-remove-image")');
  const withImage = await evaluate('NHTLegalEditor.getValue()');
  assert.equal(codec.readRich(withImage)[0].insert, doc.content.slice(0, 4));
  assert.equal(codec.readRich(withImage)[1].insert.legalImage.url, uploadedUrl);
  await waitFor('document.querySelector("#legalEditorInput img")?.naturalWidth === 320');
  await evaluate(`window.resizeTarget = document.querySelector('#legalEditorInput img');
    resizeTarget.click();
    resizeTarget.scrollIntoView({ block: 'center', behavior: 'instant' });
    window.resizePosition = () => [scrollY, document.querySelector('#legalEditorInput').scrollTop, resizeTarget.getBoundingClientRect().top];
  `);
  await pause(300);
  const beforePreset = await evaluate('resizePosition()');
  await evaluate('document.querySelector(\'.legal-image-sizes [data-width="50"]\').click()');
  await pause(200);
  assert.deepEqual(await evaluate('resizePosition()'), beforePreset, 'Preset keeps the loaded picture and scroll position');
  const savedWidth = () => evaluate('NHTLegalContent.readRich(NHTLegalEditor.getValue())[1].insert.legalImage.width');
  assert.equal(await savedWidth(), 50);
  await waitFor('document.querySelector(".is-selected .legal-image-frame img")?.naturalWidth === 320');
  await evaluate('document.fonts.ready');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const corner = await evaluate(`(async () => {
    document.querySelector('.is-selected .legal-image-frame').scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const frame = document.querySelector('.is-selected .legal-image-frame');
    const box = frame.getBoundingClientRect();
    if (document.elementFromPoint(box.right, box.bottom)?.dataset.corner !== 'se') throw new Error('Bottom-right handle unreachable: ' + JSON.stringify(box));
    return { x: box.right, y: box.bottom, delta: box.width / 4 };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: corner.x, y: corner.y });
  const beforeDrag = await evaluate('resizePosition()');
  for (const type of ['mousePressed', 'mouseMoved', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
      x: corner.x + (type === 'mousePressed' ? 0 : corner.delta), y: corner.y });
  }
  await pause(200);
  assert.deepEqual(await evaluate('resizePosition()'), beforeDrag, 'Drag keeps the loaded picture and scroll position');
  assert.equal(await savedWidth(), 75);
  await evaluate('Quill.find(document.querySelector("#legalContentEditor")).history.undo()');
  assert.equal(await savedWidth(), 50);
  await evaluate('Quill.find(document.querySelector("#legalContentEditor")).history.redo()');
  assert.equal(await savedWidth(), 75);
  doc.content = await evaluate('NHTLegalEditor.getValue()');
  await navigate(`?id=${doc.id}`);
  await waitFor('document.querySelector(".legal-inline-image img")?.naturalWidth === 320');
  assert.ok(await evaluate(`(() => {
    const img = document.querySelector('.legal-inline-image img');
    return Math.abs(img.offsetWidth / img.parentElement.clientWidth - .75) < .005 && Math.abs(img.offsetWidth / img.offsetHeight - 2) < .02;
  })()`), 'Saved size and image aspect ratio on A4');
  await send('Page.navigate', { url: new URL('/admin.html', base).href });
  await waitFor('window.NHTLegalEditor && document.querySelector("[data-edit]")');
  await evaluate('document.querySelector("[data-edit]").click()');
  assert.equal(await evaluate('document.querySelector(".legal-image-frame").style.width'), '75%');
  console.log('PASS: image preset, pointer resize, undo/redo, A4 dimensions and reopen.');
  await evaluate('NHTLegalEditor.setValue(NHTLegalEditor.getValue()); document.querySelector(".legal-remove-image").click()');
  assert.equal(await evaluate('!!document.querySelector("#legalEditorInput img")'), false);
  const pressEnter = async (modifiers = 0) => {
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers };
    await send('Input.dispatchKeyEvent', { ...key, type: 'rawKeyDown' });
    await send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
  };
  await evaluate(`(() => {
    const q = Quill.find(document.querySelector('#legalContentEditor'));
    q.setText('First');
    q.setSelection(5, 0);
    document.querySelector('[data-format="number"] button').click();
    document.querySelector('#legalNumbers [data-value="roman"]').click();
  })()`);
  const markers = () => evaluate('[...document.querySelectorAll("#legalEditorInput li > .ql-ui")].map(el => el.dataset.marker)');
  assert.equal(await evaluate('document.querySelectorAll(".legal-lists [role=listbox]:not([hidden])").length'), 0);
  assert.equal(await evaluate('document.querySelector("#legalNumbers").offsetHeight'), 0);
  assert.deepEqual(await markers(), ['I.']);
  await pressEnter(8);
  await send('Input.insertText', { text: 'continued' });
  assert.deepEqual(await markers(), ['I.']);
  assert.equal(await evaluate('document.querySelector("#legalEditorInput li").innerText.split(String.fromCharCode(8232)).length'), 2);
  assert.equal(await evaluate('document.querySelector("#legalEditorInput li").innerText.includes("continued")'), true);
  await pressEnter();
  await send('Input.insertText', { text: 'Second' });
  assert.deepEqual(await markers(), ['I.', 'II.']);
  await pressEnter();
  await pressEnter();
  assert.deepEqual(await markers(), ['I.', 'II.']);
  await evaluate(`document.querySelector('[data-format="bullet"] button').click();
    document.querySelector('#legalBullets [data-value="check"]').click()`);
  await send('Input.insertText', { text: 'Done' });
  await evaluate('NHTLegalEditor.setValue(NHTLegalEditor.getValue())');
  assert.deepEqual(await markers(), ['I.', 'II.', '✓']);
  // Short items and the caret in an empty item must start beyond the marker.
  for (const width of [1280, 320]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 850, deviceScaleFactor: 1, mobile: width < 500 });
    const spacing = await evaluate(`(() => {
      const q = Quill.find(document.querySelector('#legalContentEditor'));
      q.setContents(['bullet','bullet','ordered','ordered','ordered'].flatMap((list, index) => [
        { insert: ['sdfgesfrewrgher','julyfi','fyjtry','rtu56',''][index] },
        { insert: '\\n', attributes: { list } }
      ]));
      return [...q.root.querySelectorAll('li')].map(li => {
        const ui = li.querySelector('.ql-ui');
        const marker = getComputedStyle(ui, '::before');
        const line = li.getBoundingClientRect();
        const start = q.getBounds(q.getIndex(Quill.find(li))).left + q.container.getBoundingClientRect().left;
        return getComputedStyle(ui).position === 'static' && marker.position === 'absolute'
          && line.right - parseFloat(marker.right) <= start - 4;
      });
    })()`);
    assert.deepEqual(spacing, Array(5).fill(true), 'Markers precede text and the empty caret at ' + width);
  }
  doc.content = codec.encode([
    { insert: 'First '.repeat(1600) }, { insert: '\n', attributes: { list: 'roman' } },
    { insert: 'Second' }, { insert: '\n', attributes: { list: 'roman' } },
    { insert: 'Done' }, { insert: '\n', attributes: { list: 'check' } },
  ]);
  await navigate(`?id=${doc.id}`);
  await waitFor('document.querySelectorAll(".legal-a4-page").length > 1');
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".legal-content-text[data-marker]")].map(el => el.dataset.marker).filter(Boolean)'), ['I.', 'II.', '✓']);
  await send('Page.navigate', { url: new URL('/admin.html', base).href });
  await waitFor('window.NHTLegalEditor && document.querySelector("[data-edit]")');
  await evaluate('document.querySelector("[data-edit]").click()');
  console.log('PASS: list styles, Enter, Shift+Enter, exit and reopen.');
  const phrase = 'Quy định áp dụng. '.repeat(800).trimEnd();
  await evaluate(`(() => {
    const quill = Quill.find(document.querySelector('#legalContentEditor'));
    quill.setSelection(0, quill.getLength() - 1);
    const data = new DataTransfer();
    data.setData('text/html', '<p class="MsoNormal" style="text-align:center"><strong><em><span style="font-family:Calibri, sans-serif;font-size:14pt">' + ${JSON.stringify(phrase)} + '</span></em></strong></p>');
    quill.root.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    quill.setSelection(0, 7);
    for (const [format, value] of [['font', 'Arial'], ['size', '16pt']]) {
      const picker = document.querySelector('[data-format="' + format + '"]');
      const trigger = picker.querySelector('button');
      trigger.focus();
      trigger.click();
      picker.querySelector('[data-value="' + value + '"]').click();
      const range = quill.getSelection();
      if (range?.index !== 0 || range.length !== 7 || quill.getFormat(range)[format] !== value) {
        throw new Error('Picker lost selection or formatting: ' + format);
      }
      trigger.click();
      picker.querySelector('[data-value="' + (format === 'font' ? 'Calibri' : '14pt') + '"]').click();
    }
    document.querySelector('button.ql-underline').click();
    const ink = format => getComputedStyle(document.querySelector('[data-ink="' + format + '"] .ql-color-label')).stroke;
    document.querySelector('[data-ink="background"]').click();
    document.querySelector('#legal-background-palette button[value="#bbf7d0"]').click();
    document.querySelector('[data-ink="color"]').click();
    document.querySelector('#legal-color-palette button[value="#c00000"]').click();
    if (!document.querySelector('#legal-color-palette').hidden) throw new Error("Color palette stayed open");
    const checkInk = () => {
      if (ink('color') !== 'rgb(192, 0, 0)' || ink('background') !== 'rgb(187, 247, 208)') {
        throw new Error('Incorrect ink indicators: ' + ink('color') + ', ' + ink('background'));
      }
    };
    checkInk();
    quill.setSelection(10, 0);
    if (ink('background') !== 'rgb(250, 204, 21)') throw new Error('Stale highlight');
    quill.setSelection(2, 0);
    checkInk();
    document.querySelector('#legalDocumentForm').requestSubmit();
  })()`);
  await waitFor('!document.querySelector("#legalDocumentId").value && !document.querySelector("#saveLegalDocumentBtn").disabled');
  assert.ok(codec.readRich(doc.content), 'Stored formatted content through the admin form');
  await evaluate('document.querySelector("[data-edit]").click()');
  assert.equal(await evaluate('!!document.querySelector("#legalEditorInput strong em, #legalEditorInput em strong")'), true);
  assert.equal(await evaluate('document.querySelector("#legalEditorInput u").textContent'), phrase.slice(0, 7));
  await navigate(`?id=${doc.id}`);
  await waitFor('document.querySelectorAll(".legal-a4-page").length > 1');
  const rich = await evaluate(`(() => {
    const blocks = [...document.querySelectorAll('.legal-content-text')].filter(el => el.textContent);
    const runs = blocks.flatMap(el => [...el.querySelectorAll('em')]);
    return {
      text: blocks.map(el => el.textContent).join(''),
      styled: runs.map(el => el.textContent).join(''),
      aligned: blocks.every(el => getComputedStyle(el).textAlign === 'center'),
      font: blocks.every(el => el.querySelector('[style*="Calibri"]') && el.querySelector('[style*="14pt"]')),
      underline: document.querySelector('.legal-content-text u')?.textContent,
      red: !!document.querySelector('.legal-content-text [style*="#c00000"]')
    };
  })()`);
  assert.equal(rich.text, phrase);
  assert.equal(rich.styled, rich.text);
  assert.ok(rich.aligned && rich.font && rich.red, JSON.stringify({ aligned: rich.aligned, font: rich.font, red: rich.red }));
  assert.equal(rich.underline, phrase.slice(0, 7));
  console.log('PASS: formatted Word paste, toolbar, save, reopen and styled A4 page breaks.');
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
