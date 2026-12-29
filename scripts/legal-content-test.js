const { test } = require("node:test");
const assert = require("node:assert/strict");
const codec = require("../js/legal-content");
const { normalizeLegalDocument, validateLegalDocument } = require("../backend/utils/legal-document");
const url = "https://res.cloudinary.com/demo/image/upload/v1/nht/legal-documents/test.png";

test("formatting metadata does not count toward the article length limit", () => {
  const document = { title: "Thông tư" };
  for (const size of [30000, 30001]) {
    document.content = codec.encode([{ insert: "Đ".repeat(size), attributes: { bold: true } }, { insert: "\n" }]);
    assert.equal(codec.contentLength(document.content), size);
    assert.equal(Boolean(validateLegalDocument(document)), size > 30000);
  }
});

test("formatted paragraphs render escaped text, supported styles and inline images in order", () => {
  const content = codec.encode([
    { insert: "A < B", attributes: { italic: true, font: "Unknown", color: "invalid;color" } },
    { insert: { legalImage: { url, alt: 'Ảnh "mẫu"' } } },
    { insert: "Sau ảnh", attributes: { font: "Calibri", size: "11pt" } },
    { insert: "\n", attributes: { align: "center" } },
  ]);
  const html = codec.render(content);
  assert.match(html, /<em>A &lt; B<\/em>.*<figure.*Ảnh &quot;mẫu&quot;.*text-align:center.*font-family:Calibri;font-size:11pt.*Sau ảnh/);
  assert.doesNotMatch(html, /Unknown|invalid;color/);
});

test("images stay between paragraphs and preserve Vietnamese alt text", () => {
  const content = `Đoạn đầu\n\n${codec.imageToken(url, "Ảnh thông tư.png")}\n\nĐoạn cuối`;
  const parts = codec.parse(content);
  assert.equal(parts[0].text, "Đoạn đầu\n\n");
  assert.equal(parts[1].url, url);
  assert.equal(parts[1].alt, "Ảnh thông tư.png");
  assert.equal(parts[2].text, "\n\nĐoạn cuối");
  const normalized = normalizeLegalDocument({ title: "Thông tư", content });
  assert.equal(normalized.content, content);
  assert.equal(validateLegalDocument(normalized), null);
});

test("only percentage widths within the editor limits affect image layout", () => {
  for (const width of [undefined, 0, 101, 1.5, '50%;color:red', 10, 47, 100]) {
    const content = codec.encode([{ insert: { legalImage: { url, alt: "Ảnh", width } } }]);
    const expected = [10, 47, 100].includes(width) ? width : undefined;
    assert.equal(codec.readRich(content)[0].insert.legalImage.width, expected);
    assert.equal(codec.render(content).includes('style="width:' + width + '%"'), Boolean(expected));
  }
});

test("existing text and untrusted HTML remain escaped text", () => {
  assert.equal(codec.parse("Nội dung cũ\nDòng 2")[0].text, "Nội dung cũ\nDòng 2");
  const result = codec.render('<script>alert(1)</script>\n![x](javascript:alert(1))\n![x](https://example.com/a.png)');
  assert.ok(!result.includes("<script>"));
  assert.ok(!result.includes("<img"));
  assert.throws(() => codec.imageToken('https://res.cloudinary.com/demo/image/upload/x.png" onerror="x'));
});

test("multiple images, malformed labels, and length limit", () => {
  const content = `${codec.imageToken(url, 'a] "<b>"')}\nText\n![%broken](${url})`;
  assert.equal(codec.parse(content).filter((p) => p.type === "image").length, 2);
  assert.ok(!codec.render(content).includes("<b>"));
  const oversized = normalizeLegalDocument({ title: "Test", content: "x".repeat(30001) });
  assert.equal(oversized.content.length, 30001);
  assert.ok(validateLegalDocument(oversized));
});
