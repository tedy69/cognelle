import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { get } from "node:http";
import { createServer } from "node:net";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { privateRoutePatterns, product, publicPages, siteOrigin } from "../src/lib/public-site.ts";

const reservation = createServer().listen(0, "127.0.0.1");
await once(reservation, "listening");
const { port } = reservation.address();
await new Promise((resolve, reject) => reservation.close((error) => error ? reject(error) : resolve()));

const base = `http://127.0.0.1:${port}`;
const databaseUrl = process.env.COGNELLE_DISCOVERABILITY_DATABASE_URL;
const server = spawn(process.execPath, ["scripts/start.mjs"], {
  env: {
    ...process.env,
    COGNELLE_BIND_HOST: "127.0.0.1",
    PORT: String(port),
    BETTER_AUTH_URL: base,
    BETTER_AUTH_SECRET: "disposable-public-route-test-secret",
    DATABASE_URL: databaseUrl ?? "postgresql://fixture:fixture@127.0.0.1:1/cognelle_seo",
    COGNELLE_PUBLIC_SIGNUP: "true",
  },
  stdio: ["ignore", "inherit", "inherit"],
});

const stopped = once(server, "exit");
const request = (path, host = siteOrigin.host) => new Promise((resolve, reject) => {
  const incoming = get(base + path, { headers: { host, "User-Agent": "Mozilla/5.0" } }, (response) => {
    resolve(new Response(Readable.toWeb(response), {
      status: response.statusCode,
      headers: response.headers,
    }));
  });
  incoming.on("error", reject);
  incoming.setTimeout(5000, () => incoming.destroy(new Error("Timed out checking " + path)));
});
const canonical = (path) => new URL(path, siteOrigin).href;
const noIndex = (response) => assert.match(response.headers.get("x-robots-tag") ?? "", /\bnoindex\b/);

try {
  const stopWaitingAt = performance.now() + 15_000;
  for (;;) {
    try {
      const response = await request("/");
      await response.body?.cancel();
      break;
    } catch (error) {
      if (server.exitCode !== null || performance.now() > stopWaitingAt) throw error;
      await delay(100);
    }
  }

  const titles = new Set();
  for (const [path, page] of Object.entries(publicPages)) {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("x-robots-tag"), null, path);
    const html = await response.text();
    const head = html.slice(0, html.indexOf("</head>"));
    const main = html.match(/<main\b[\s\S]*?<\/main>/)?.[0];
    assert.ok(main, path);
    assert.match(html, /<html lang="en"/);
    assert.equal((main.match(/<h1[\s>]/g) ?? []).length, 1, path);
    assert.match(main, /<h2[\s>]/, path);
    assert.match(html, /href="#main-content"/, path);
    assert.match(html, /href="\/how-it-works"/, path);
    assert.match(html, /href="\/privacy"/, path);
    const title = head.match(/<title>([^<]+)<\/title>/)?.[1];
    assert.equal(title, page.title, path);
    assert.ok(head.includes(`name="description" content="${page.description}"`), path);
    assert.ok(head.includes(`rel="canonical" href="${canonical(path)}"`), path);
    assert.ok(head.includes(`property="og:url" content="${canonical(path)}"`), path);
    assert.ok(head.includes(`property="og:image" content="${canonical(product.image.url)}"`), path);
    assert.match(head, /name="twitter:card" content="summary_large_image"/, path);
    assert.doesNotMatch(head, /name="robots"[^>]*noindex/, path);
    titles.add(title);
    const graph = JSON.parse(main.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)?.[1] ?? "{}");
    assert.equal(graph["@context"], "https://schema.org", path);
    assert.equal(graph["@graph"].find((node) => node["@type"] === "WebPage")?.url, canonical(path));
    if (path === "/") {
      assert.ok(main.includes(product.description));
      assert.match(main, /Knowledge mode requires retrieved support/);
      const application = graph["@graph"].find((node) => node["@type"] === "WebApplication");
      assert.equal(application?.["@id"], canonical("/") + "#app");
      assert.equal(application.creator["@id"], product.creator.id);
      assert.ok(html.includes(product.creator.project));
    }
  }
  assert.equal(titles.size, Object.keys(publicPages).length);
  assert.ok((await readFile("README.md", "utf8")).includes(product.description));

  const image = await request(product.image.url);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/webp");
  await image.body?.cancel();

  const sitemap = await request("/sitemap.xml");
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get("content-type") ?? "", /xml/);
  const xml = await sitemap.text();
  const entries = [...xml.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)]
    .map((match) => [match[1], match[2]]);
  assert.equal((xml.match(/<loc>/g) ?? []).length, entries.length);
  assert.deepEqual(entries, Object.entries(publicPages).map(([path, page]) => [canonical(path), page.lastModified]));

  const robots = await request("/robots.txt");
  assert.equal(robots.status, 200);
  const policy = await robots.text();
  assert.match(policy, /User-Agent: \*/i);
  assert.match(policy, /^Allow: \/$/m);
  assert.match(policy, /^Disallow: \/api\/$/m);
  assert.match(policy, /^Disallow: \/w\/$/m);
  assert.ok(policy.includes(`Sitemap: ${canonical("/sitemap.xml")}`));

  for (const path of Object.keys(publicPages)) {
    const preview = await request(path, "cognelle-preview.example.test");
    assert.equal(preview.status, 200);
    noIndex(preview);
    await preview.body?.cancel();
  }
  const previewRobots = await (await request("/robots.txt", "cognelle-preview.example.test")).text();
  assert.match(previewRobots, /^Disallow: \/$/m);
  assert.doesNotMatch(previewRobots, /Sitemap:/i);
  const previewSitemap = await (await request("/sitemap.xml", "cognelle-preview.example.test")).text();
  assert.doesNotMatch(previewSitemap, /<loc>/);

  const routes = JSON.parse(await readFile(".next/routes-manifest.json", "utf8"));
  for (const pattern of privateRoutePatterns) {
    assert.ok(routes.headers.some(({ source, headers }) => source === pattern && headers.some(
      ({ key, value }) => key.toLowerCase() === "x-robots-tag" && value.includes("noindex"),
    )), pattern);
  }

  const protectedRoutes = [
    ["/login", 200], ["/signup", 200], ["/api/documents", 400], ["/samples/cognelle-release-checklist.pdf", 200],
  ];
  if (databaseUrl) {
    const workspaceId = "46fedcdb-499d-4e87-ba8c-a452e479fcea";
    protectedRoutes.push(["/workspace", 307], [`/w/${workspaceId}/chat`, 307], [`/api/documents?workspaceId=${workspaceId}`, 401]);
  }
  for (const [path, status] of protectedRoutes) {
    const response = await request(path);
    assert.equal(response.status, status, path);
    noIndex(response);
    if (status === 307) assert.equal(response.headers.get("location"), "/login", path);
    if (path === "/login" || path === "/signup") assert.match(await response.text(), /name="robots" content="noindex, nofollow"/);
    else await response.body?.cancel();
  }

  const missing = await request("/absent-discoverability-page");
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /name="robots" content="noindex"/);
  const trailingSlash = await request("/privacy/");
  assert.equal(trailingSlash.status, 308);
  assert.equal(trailingSlash.headers.get("location"), "/privacy");
  await trailingSlash.body?.cancel();
  console.log(`Cognelle production-build discoverability checks passed${databaseUrl ? " with workspace authorization" : ""}.`);
} finally {
  if (server.exitCode === null) server.kill();
  await stopped;
}
