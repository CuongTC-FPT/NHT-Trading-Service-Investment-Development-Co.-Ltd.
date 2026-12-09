const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("../backend/node_modules/express");
const { PUBLIC_PAGES, createPublicPageRoutes } = require("../backend/routes/public-page-routes");

test("public page URLs and redirects", async (t) => {
  const app = express();
  app.use(createPublicPageRoutes(() => "https://ketoannht.vn"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (url, options) => fetch(`${base}${url}`, { redirect: "manual", ...options });

  await t.test("each clean URL serves its original page and canonical URL", async () => {
    for (const [url] of PUBLIC_PAGES) {
      const response = await request(url);
      assert.equal(response.status, 200, url);
      assert.equal(response.headers.get("link"), `<https://ketoannht.vn${url}>; rel="canonical"`);
      const filename = url === "/" ? "index.html" : `${url.slice(1)}.html`;
      const expected = fs.readFileSync(path.join(__dirname, "..", "HTML", filename), "utf8");
      assert.equal(await response.text(), expected, url);
      const head = await request(url, { method: "HEAD" });
      assert.equal(head.status, 200, url);
      assert.equal(await head.text(), "");
    }
  });

  await t.test("old links and trailing slashes redirect once, retaining query parameters", async () => {
    const query = "?id=a%2Fb&service=ke-toan-tron-goi&utm_source=old-link";
    for (const [url] of PUBLIC_PAGES) {
      const aliases = url === "/" ? ["/index.html", "/index"] : [`${url}.html`, `${url}/`];
      for (const alias of aliases) {
        const response = await request(`${alias}${query}`);
        assert.equal(response.status, 301, alias);
        assert.equal(response.headers.get("location"), `${url}${query}`, alias);
        const destination = await request(response.headers.get("location"));
        assert.equal(destination.status, 200, alias);
        assert.equal(destination.headers.get("location"), null, alias);
        await destination.arrayBuffer();
      }
    }
  });

  await t.test("unknown pages and admin pages are not exposed by public routes", async () => {
    for (const url of ["/missing", "/missing.html", "/admin", "/admin.html", "/admin-login", "/admin-login.html", "/HTML/admin.html", "/backend/index.js"]) {
      assert.equal((await request(url)).status, 404, url);
    }
  });
});
