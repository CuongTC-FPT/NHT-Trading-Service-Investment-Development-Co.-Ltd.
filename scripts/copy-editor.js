const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const quill = path.dirname(require.resolve("quill/package.json"));
const target = path.join(root, "js/vendor/quill");
fs.mkdirSync(target, { recursive: true });
for (const file of ["dist/quill.js", "dist/quill.js.LICENSE.txt", "dist/quill.core.css", "LICENSE"]) {
  fs.copyFileSync(path.join(quill, file), path.join(target, path.basename(file)));
}
