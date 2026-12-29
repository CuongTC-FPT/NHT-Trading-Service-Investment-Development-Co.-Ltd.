(function (root) {
  "use strict";
  const escapeHtml = (value) => String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  // Only uploaded Cloudinary images are interpreted; all other content stays text.
  const imageUrlPattern = /^https:\/\/res\.cloudinary\.com\/[a-z0-9_-]+\/image\/upload\/[^\s<>"'()]+$/i;
  const imageToken = (url, alt = "Ảnh minh họa") => {
    if (!imageUrlPattern.test(url)) throw new Error("Đường dẫn ảnh không hợp lệ.");
    return `![${encodeURIComponent(alt)}](${url})`;
  };
  const parse = (content) => {
    const parts = [];
    const pattern = /^!\[([^\]\r\n]*)\]\((https:\/\/res\.cloudinary\.com\/[^\s()]+)\)\r?$/gm;
    let offset = 0;
    for (const match of String(content || "").matchAll(pattern)) {
      if (!imageUrlPattern.test(match[2])) continue;
      parts.push({ type: "text", text: content.slice(offset, match.index) });
      let alt;
      try { alt = decodeURIComponent(match[1]); } catch { alt = match[1]; }
      parts.push({ type: "image", url: match[2], alt });
      offset = match.index + match[0].length;
    }
    parts.push({ type: "text", text: String(content || "").slice(offset) });
    return parts;
  };
  const renderLegacy = (content) => parse(content).map((part) => part.type === "text"
    ? `<span class="legal-content-text">${escapeHtml(part.text)}</span>`
    : `<figure class="legal-inline-image"><img src="${escapeHtml(part.url)}" alt="${escapeHtml(part.alt)}" loading="lazy" decoding="async" /></figure>`).join("");
  // Version the stored Delta so existing articles (including literal HTML) keep their meaning.
  const prefix = "NHT-RICH-1\n";
  const fonts = ["Arial", "Calibri", "Times New Roman", "Tahoma", "Verdana", "Georgia"];
  const sizes = [8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 22, 24, 28, 32, 36, 48, 72].map(n => n + "pt");
  const numbers = ["ordered", "paren", "roman", "upper", "lower-paren", "lower", "small-roman"];
  const bullets = { bullet: "●", circle: "○", square: "▪", star: "✦", diamond: "❖", arrow: "➤", check: "✓" };
  const listTypes = [...numbers, ...Object.keys(bullets)];
  function letters(n) {
    let result = "";
    while (n > 0) {
      n--;
      result = String.fromCharCode(65 + n % 26) + result;
      n = Math.floor(n / 26);
    }
    return result;
  }
  function roman(n) {
    if (n > 3999) return String(n);
    let result = "";
    for (const [unit, symbol] of [[1000,"M"],[900,"CM"],[500,"D"],[400,"CD"],[100,"C"],[90,"XC"],[50,"L"],[40,"XL"],[10,"X"],[9,"IX"],[5,"V"],[4,"IV"],[1,"I"]]) {
      result += symbol.repeat(Math.floor(n / unit));
      n %= unit;
    }
    return result;
  }
  function marker(type, n) {
    switch (type) {
      case "ordered": return n + ".";
      case "paren": return n + ")";
      case "roman": return roman(n) + ".";
      case "small-roman": return roman(n).toLowerCase() + ".";
      case "upper": return letters(n) + ".";
      case "lower": return letters(n).toLowerCase() + ".";
      case "lower-paren": return letters(n).toLowerCase() + ")";
      default: return Object.hasOwn(bullets, type) ? bullets[type] : "";
    }
  }
  // Keep numbers independent of the page containers used for A4 previews.
  function listCounter() {
    let previous;
    let index = 0;
    return type => {
      index = type === previous ? index + 1 : 1;
      previous = type;
      return type ? marker(type, index) : "";
    };
  }
  const validColor = value => typeof value === "string" && /^(?:#[a-f0-9]{6}|[a-z]{1,24})$/i.test(value);
  function cleanAttributes(input = {}) {
    const attrs = {};
    for (const key of ["bold", "italic", "underline", "strike"]) {
      if (input[key] === true) attrs[key] = true;
    }
    if (["sub", "super"].includes(input.script)) attrs.script = input.script;
    if (fonts.includes(input.font)) attrs.font = input.font;
    if (sizes.includes(input.size)) attrs.size = input.size;
    if (["center", "right", "justify"].includes(input.align)) attrs.align = input.align;
    if (listTypes.includes(input.list)) attrs.list = input.list;
    for (const key of ["color", "background"]) {
      if (validColor(input[key])) attrs[key] = input[key];
    }
    return attrs;
  }
  const validImage = image => image && typeof image.url === "string" && imageUrlPattern.test(image.url) && typeof image.alt === "string";
  const validWidth = width => Number.isInteger(width) && width >= 10 && width <= 100;
  function readRich(content) {
    if (!content.startsWith(prefix)) return null;
    try {
      const ops = JSON.parse(content.slice(prefix.length));
      if (!Array.isArray(ops)) return null;
      return ops.map(({ insert, attributes }) => {
        if (typeof insert === "string") return { insert, attributes: cleanAttributes(attributes) };
        const image = insert.legalImage;
        if (!validImage(image)) throw new Error("Invalid image");
        const clean = { url: image.url, alt: image.alt };
        if (validWidth(image.width)) clean.width = image.width;
        return { insert: { legalImage: clean } };
      });
    } catch { return null; }
  }
  const encode = ops => prefix + JSON.stringify(ops);
  function contentLength(content) {
    const ops = readRich(content);
    if (!ops) return content.length;
    // Quill ends each document with a mandatory newline.
    const last = ops.at(-1)?.insert;
    const terminator = typeof last === "string" && last.endsWith("\n") ? 1 : 0;
    return ops.reduce((total, op) => total + (typeof op.insert === "string" ? op.insert.length : 1), 0) - terminator;
  }
  function renderText(text, attrs) {
    let html = escapeHtml(text);
    for (const [key, tag] of [["bold", "strong"], ["italic", "em"], ["underline", "u"], ["strike", "s"]]) {
      if (attrs[key]) html = `<${tag}>${html}</${tag}>`;
    }
    if (attrs.script) {
      const tag = attrs.script === "sub" ? "sub" : "sup";
      html = `<${tag}>${html}</${tag}>`;
    }
    const styles = [];
    for (const [key, css] of [["font", "font-family"], ["size", "font-size"], ["color", "color"], ["background", "background-color"]]) {
      if (attrs[key]) styles.push(css + ":" + attrs[key]);
    }
    return styles.length ? `<span style="${styles.join(";")}">${html}</span>` : html;
  }
  function render(content = "") {
    const ops = readRich(content || "");
    if (!ops) return renderLegacy(content);
    const blocks = [];
    let line = [];
    const nextMarker = listCounter();
    const finishLine = ({ align, list } = {}) => {
      let label = nextMarker(list);
      let text = "";
      const flush = () => {
        const style = align ? ` style="text-align:${align}"` : "";
        const item = list ? ` data-marker="${escapeHtml(label)}"` : "";
        blocks.push(`<div class="legal-content-text"${item}${style}>${text || "<br>"}</div>`);
        label = "";
        text = "";
      };
      for (const part of line) {
        if (typeof part === "string") text += part;
        else {
          if (text) flush();
          const width = part.width ? ` style="width:${part.width}%"` : "";
          blocks.push(`<figure class="legal-inline-image"><img src="${escapeHtml(part.url)}" alt="${escapeHtml(part.alt)}"${width} loading="lazy" decoding="async"></figure>`);
        }
      }
      if (text || !line.length) flush();
      line = [];
    };
    for (const { insert, attributes } of ops) {
      if (typeof insert !== "string") {
        line.push(insert.legalImage);
        continue;
      }
      insert.split("\n").forEach((text, index) => {
        if (index) finishLine(attributes);
        if (text) line.push(renderText(text, attributes));
      });
    }
    if (line.length) finishLine();
    return blocks.join("");
  }
  const api = { parse, render, imageToken, encode, readRich, contentLength, fonts, sizes, validImage, validWidth, numbers, bullets, marker, listCounter };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NHTLegalContent = api;
})(typeof window !== "undefined" ? window : globalThis);
