const assert = require("node:assert/strict");
const { test } = require("node:test");
const express = require("../backend/node_modules/express");
const createRoutes = require("../backend/routes/legal-documents-routes");

const documentId = "12345678-1234-4234-8234-123456789abc";

test("public legal reads share a per-IP quota without limiting admin or unrelated routes", async (t) => {
  const previousLimit = process.env.LEGAL_READS_PER_MINUTE;
  const originalWarn = console.warn;
  const warnings = [];
  let queries = 0;
  process.env.LEGAL_READS_PER_MINUTE = "3";
  console.warn = (message) => warnings.push(JSON.parse(message));
  const app = express();
  app.set("trust proxy", 1);
  app.use("/api", createRoutes({
    query: async (_sql, params) => {
      queries++;
      return { rows: [{ id: params?.[0] || documentId, title: "Thông tư thử nghiệm", content: "Nội dung" }] };
    },
  }));
  app.get("/healthz", (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    console.warn = originalWarn;
    if (previousLimit === undefined) delete process.env.LEGAL_READS_PER_MINUTE;
    else process.env.LEGAL_READS_PER_MINUTE = previousLimit;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (pathname, ip = "192.0.2.1", method = "GET") => fetch(`${base}${pathname}`, {
    method,
    headers: { "X-Forwarded-For": ip },
  });

  const listing = await request("/api/legal-documents");
  assert.equal(listing.status, 200);
  assert.match(listing.headers.get("cache-control"), /no-store/);
  assert.ok(listing.headers.has("ratelimit"));
  assert.equal((await request(`/api/legal-documents/${documentId}`)).status, 200);
  assert.equal((await request(`/api/legal-documents/${documentId}`, "192.0.2.1", "HEAD")).status, 200);
  const queriesBeforeBlock = queries;
  const blocked = await request(`/api/legal-documents/${documentId}?cache-bust=1`);
  assert.equal(blocked.status, 429);
  assert.match(blocked.headers.get("cache-control"), /no-store/);
  assert.ok(Number(blocked.headers.get("retry-after")) > 0);
  assert.deepEqual(await blocked.json(), {
    ok: false, error: "Bạn đang tra cứu quá nhanh. Vui lòng chờ một lát rồi thử lại.",
  });
  assert.equal((await request("/api/legal-documents")).status, 429);
  assert.equal(queries, queriesBeforeBlock, "Blocked traffic must not reach the database");
  assert.equal(warnings.length, 1, "Repeated blocks must not flood logs");
  assert.equal(warnings[0].event, "legal_documents_rate_limit");
  assert.equal(warnings[0].ip, "192.0.2.1");
  assert.equal(warnings[0].path, `/legal-documents/${documentId}`);

  assert.equal((await request(`/api/legal-documents/${documentId}`, "192.0.2.2")).status, 200);
  assert.equal((await request("/api/admin/legal-documents")).status, 401);
  assert.equal((await request("/healthz")).status, 200);
  assert.equal((await request("/api/legal-documents/not-a-uuid", "192.0.2.3")).status, 400);
});

test("invalid limit configuration falls back to the default", async (t) => {
  const previousLimit = process.env.LEGAL_READS_PER_MINUTE;
  process.env.LEGAL_READS_PER_MINUTE = "0";
  const app = express();
  app.use("/api", createRoutes({ query: async () => ({ rows: [] }) }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    if (previousLimit === undefined) delete process.env.LEGAL_READS_PER_MINUTE;
    else process.env.LEGAL_READS_PER_MINUTE = previousLimit;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/legal-documents`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("ratelimit-policy"), /q=60;\s*w=60/);
});
