const fs = require("fs");
const path = require("path");
const { PUBLIC_PAGES } = require("../backend/routes/public-page-routes");

const htmlRoot = path.join(__dirname, "..", "HTML");
const publicFiles = new Map(PUBLIC_PAGES.map(([url]) => [url, url === "/" ? "index.html" : `${url.slice(1)}.html`]));
const missing = [];

for (const filename of fs.readdirSync(htmlRoot).filter((name) => name.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(htmlRoot, filename), "utf8");
  for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
    const url = match[1].split(/[?#]/)[0];
    if (!url || /^(?:https?:|mailto:|tel:|#|data:)/i.test(url)) continue;
    const target = publicFiles.has(url)
      ? path.join(htmlRoot, publicFiles.get(url))
      : url.startsWith("/")
        ? path.join(__dirname, "..", url.slice(1))
        : path.resolve(htmlRoot, url);
    if (!fs.existsSync(target)) missing.push(`${filename}: ${url}`);
  }
}

if (missing.length) {
  console.error(`Missing local assets or pages:\n${missing.join("\n")}`);
  process.exit(1);
}

console.log("All local HTML assets and links exist.");
