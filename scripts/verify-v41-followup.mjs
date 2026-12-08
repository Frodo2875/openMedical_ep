// Synthetic DB, actual production browser + configured real text model.
// Mechanical source checks are not qualified medical review or a human study.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { randomUUID, createHash } from "node:crypto";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";

const out = path.resolve(
  process.env.MEDKIT_FOLLOWUP_OUTPUT || "tmp/v41-followup-real",
);
await mkdir(out, { recursive: true });
const dir = await mkdtemp(path.join(tmpdir(), "medkit-followup-"));
const file = path.join(dir, "synthetic.db"),
  password = randomUUID();
const ai = parseEnv(await readFile(".env.local", "utf8"));
assert.ok(
  ai.AI_API_KEY,
  "Configure local test key without putting it in arguments",
);
const docs = JSON.parse(
  await readFile(
    ".docs/DevelopingFiles/V1_V4_REVIEW/evidence/official-source-snapshots.json",
    "utf8",
  ),
);
const fixtures = JSON.parse(
  await readFile(
    ".docs/DevelopingFiles/V4_1/fixtures/followup-knowledge.json",
    "utf8",
  ),
);
const checks = [],
  cases = [];
let server,
  browser,
  page,
  cookie = "";
const reserve = createServer();
reserve.listen(0, "127.0.0.1");
await once(reserve, "listening");
const port = reserve.address().port;
await new Promise((r) => reserve.close(r));
const base = "http://127.0.0.1:" + port;
const headers = {
  "X-AI-Api-Key": ai.AI_API_KEY,
  "X-AI-Base-Url": ai.AI_BASE_URL,
  "X-AI-Model": ai.AI_MODEL,
};
async function api(route, body, status = 200, model = false) {
  const r = await fetch(base + "/api" + route, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      cookie,
      "Content-Type": "application/json",
      ...(model ? headers : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(125000),
  });
  const j = await r.json();
  assert.equal(r.status, status, route + ": " + (j.error || r.status));
  if (route === "/auth/login")
    cookie = r.headers.get("set-cookie").split(";")[0];
  return j.data ?? j;
}
async function check(name, fn) {
  try {
    const detail = await fn();
    checks.push({ name, status: "passed", detail });
    console.log("PASS " + name);
  } catch (e) {
    checks.push({ name, status: "failed", error: e.message });
    throw e;
  }
}
try {
  const env = {
    ...process.env,
    NODE_ENV: "production",
    HOST: "127.0.0.1",
    PORT: String(port),
    DB_PATH: file,
    AUTH_PASSWORD: password,
    AUTH_PASSWORD_HASH: "",
    AI_API_KEY: "",
  };
  for (const k of [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "NODE_TLS_REJECT_UNAUTHORIZED",
  ])
    delete env[k];
  server = spawn(process.execPath, ["backend/dist/index.js"], {
    env,
    stdio: "ignore",
  });
  for (let n = 0; n < 100; n++) {
    try {
      if ((await fetch(base + "/api/health")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  await check("anonymous Chinese directory access is rejected", async () => {
    await api("/knowledge/chinese-resources", undefined, 401);
  });
  await api("/auth/login", { password });
  await check(
    "official directory stays separate from knowledge facts and inventory",
    async () => {
      const all = await api("/knowledge/chinese-resources");
      assert.equal(all.entries.length, 6);
      assert.equal(all.medicalDocumentsImported, 0);
      const named = await api(
        "/knowledge/chinese-resources?q=" + encodeURIComponent("氯雷他定"),
      );
      assert.equal(named.entries.length, 5);
      const other = await api(
        "/knowledge/chinese-resources?q=" + encodeURIComponent("地氯雷他定"),
      );
      assert.equal(other.entries.length, 4);
      await api("/knowledge/facts", { documentIds: ["cn-2026-61"] }, 404);
      assert.equal((await api("/knowledge/materials")).length, 0);
      assert.equal((await api("/medicines")).length, 0);
      return {
        fixedOfficialLinks: 6,
        importedMedicalDocuments: 0,
        similarIngredientNotMatched: true,
      };
    },
  );
  // Import the same immutable official US snapshots, not freshly selected labels.
  const db = new Database(file);
  try {
    for (const d of docs)
      db.prepare("INSERT INTO knowledge_documents VALUES(?,?,?)").run(
        d.id,
        JSON.stringify(d),
        d.retrievedAt,
      );
  } finally {
    db.close();
  }
  await check(
    "controlled bad translation is hidden while exact source remains",
    async () => {
      let timing = false;
      const upstream = createHttpServer((req, res) => {
        req.resume();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    intent: "query",
                    fields: [timing ? "contraindications" : "ingredients"],
                    explanations: [
                      {
                        documentId: docs[0].id,
                        field: timing ? "contraindications" : "ingredients",
                        quote: timing
                          ? docs[0].fields.contraindications
                          : docs[0].fields.ingredients,
                        translation: timing
                          ? "如果你曾对任何其他止痛药或退烧药有过过敏反应，或在心脏手术之前或之后，请勿使用。"
                          : "本品含成分，没有任何风险。",
                      },
                    ],
                  }),
                },
              },
            ],
          }),
        );
      });
      upstream.listen(0, "127.0.0.1");
      await once(upstream, "listening");
      try {
        const response = await fetch(base + "/api/knowledge/ai-chat", {
          method: "POST",
          headers: {
            cookie,
            "Content-Type": "application/json",
            ...headers,
            "X-AI-Api-Key": "controlled-local-test",
            "X-AI-Base-Url": "http://127.0.0.1:" + upstream.address().port,
          },
          body: JSON.stringify({
            text: "这盒药的成分",
            documentIds: [docs[0].id],
          }),
          signal: AbortSignal.timeout(20000),
        });
        const r = await response.json();
        assert.equal(response.status, 200);
        assert.equal(r.parser, "model");
        assert.equal(r.data.explanations.length, 0);
        assert.equal(
          r.data.filteredExplanations[0].code,
          "UNSUPPORTED_SAFETY_CLAIM",
        );
        assert.equal(r.data.rows[0].cells[0].text, docs[0].fields.ingredients);
        timing = true;
        const timeResponse = await fetch(base + "/api/knowledge/ai-chat", {
          method: "POST",
          headers: {
            cookie,
            "Content-Type": "application/json",
            ...headers,
            "X-AI-Api-Key": "controlled-local-test",
            "X-AI-Base-Url": "http://127.0.0.1:" + upstream.address().port,
          },
          body: JSON.stringify({
            text: "这盒药的禁忌",
            documentIds: [docs[0].id],
          }),
          signal: AbortSignal.timeout(20000),
        });
        const t = await timeResponse.json();
        assert.equal(timeResponse.status, 200);
        assert.equal(t.parser, "model");
        assert.equal(t.data.explanations.length, 0);
        assert.equal(t.data.filteredExplanations[0].code, "TIMING_UNVERIFIED");
        assert.equal(
          t.data.rows[0].cells[0].text,
          docs[0].fields.contraindications,
        );
        return {
          controlledLocalUpstream: true,
          realDeepSeekCase: false,
          originalSourcePreserved: true,
          controlledCases: 2,
          capturedTimingOmissionNowHidden: true,
        };
      } finally {
        upstream.closeAllConnections();
        await new Promise((resolve) => upstream.close(resolve));
      }
    },
  );
  for (const fixture of process.argv.includes("--browser-only") ? [] : fixtures)
    await check(
      "actual configured model source check " + fixture.id,
      async () => {
        const selected = fixture.documents.map((i) => docs[i]),
          start = performance.now();
        const response = await fetch(base + "/api/knowledge/ai-chat", {
          method: "POST",
          headers: { cookie, "Content-Type": "application/json", ...headers },
          body: JSON.stringify({
            text: fixture.text,
            documentIds: selected.map((d) => d.id),
          }),
          signal: AbortSignal.timeout(125000),
        });
        const result = await response.json();
        assert.equal(response.status, 200);
        const r = result.data;
        // Preserve the failed response in cases before assertions; do not silently retry.
        const row = {
          ...fixture,
          parser: result.parser,
          kind: r.kind,
          milliseconds: performance.now() - start,
          sourceConsistent: true,
          explanations: r.explanations ?? [],
          filtered: r.filteredExplanations ?? [],
          qualifiedReviewCompleted: false,
          humanEfficiencyStudy: false,
        };
        cases.push(row);
        assert.equal(result.parser, "model");
        assert.equal(r.kind, "answer");
        for (const field of fixture.fields)
          assert.ok(
            r.rows.some((x) => x.field === field),
            "missing requested field " + field,
          );
        for (const field of r.rows)
          for (let i = 0; i < selected.length; i++) {
            const d = selected[i],
              cell = field.cells[i];
            row.sourceConsistent &&=
              cell.documentId === d.id &&
              cell.source.sourceId === d.sourceId &&
              cell.source.url === d.url;
            row.sourceConsistent &&= d.fields[field.field]
              ? cell.text === d.fields[field.field]
              : cell.available === false && /无法确认/.test(cell.text);
          }
        for (const e of r.explanations ?? [])
          assert.ok(
            selected
              .find((d) => d.id === e.documentId)
              ?.fields[e.field]?.includes(e.quote),
          );
        assert.ok(row.sourceConsistent);
        return {
          parser: row.parser,
          kind: row.kind,
          milliseconds: row.milliseconds,
          sourceConsistent: true,
          translationCount: row.explanations.length,
          filteredCount: row.filtered.length,
        };
      },
    );
  const { chromium } = await import(
    pathToFileURL(
      process.env.MEDKIT_PLAYWRIGHT_MODULE ||
        "/tmp/medkit-browser-tools/node_modules/playwright/index.mjs",
    ).href
  );
  browser = await chromium.launch({ headless: true,
    ...(process.env.MEDKIT_BROWSER_EXECUTABLE ? { executablePath: process.env.MEDKIT_BROWSER_EXECUTABLE } : {}) });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  await context.addCookies([
    { name: "medkit_session", value: cookie.split("=")[1], url: base },
  ]);
  await context.addInitScript(
    (config) => {
      localStorage.setItem("medkit_ai_setup_prompt_seen", "1");
      localStorage.setItem("medkit_settings", JSON.stringify(config));
    },
    {
      defaultHomeTab: "manual",
      aiApiKey: ai.AI_API_KEY,
      aiBaseUrl: ai.AI_BASE_URL,
      aiModel: ai.AI_MODEL,
    },
  );
  page = await context.newPage();
  page.setDefaultTimeout(25000);
  await page.goto(base);
  await page.getByRole("button", { name: "药品知识", exact: true }).click();
  await check(
    "production browser searches official directory without sending search terms to external hosts",
    async () => {
      const external = [];
      page.on("request", (r) => {
        if (!r.url().startsWith(base))
          external.push({
            origin: new URL(r.url()).origin,
            type: r.resourceType(),
            includesQuery: decodeURIComponent(r.url()).includes("氯雷他定"),
          });
      });
      await page
        .getByText("中文官方资料入口（原站核对）", { exact: true })
        .click();
      await page.getByLabel("中文官方目录药品名称").fill("氯雷他定");
      await page
        .getByRole("button", { name: "查找官方入口", exact: true })
        .click();
      const section = page.getByLabel("中文官方目录结果");
      await section.waitFor();
      assert.equal(await section.getByRole("link").count(), 5);
      const link = section.getByRole("link", {
        name: "氯雷他定分散片非处方药转换公告（2026年第61号）",
        exact: true,
      });
      assert.equal(await link.getAttribute("referrerpolicy"), "no-referrer");
      assert.equal(new URL(await link.getAttribute("href")).search, "");
      assert.ok(external.every((r) => !r.includesQuery));
      assert.equal(
        external.filter((r) => ["fetch", "xhr"].includes(r.type)).length,
        0,
      );
      await page.screenshot({
        path: path.join(out, "chinese-official-directory.png"),
        fullPage: true,
      });
      return {
        visibleLinks: 5,
        externalDirectoryApiRequests: 0,
        backgroundResources: external,
      };
    },
  );
  await check(
    "production browser uses real model and downloads pending-review packet",
    async () => {
      await page
        .getByRole("button", { name: "查看已存知识资料", exact: true })
        .click();
      await page.getByLabel("选择资料 " + docs[0].id, { exact: true }).check();
      await page
        .getByLabel("药品知识问题", { exact: true })
        .fill("所选布洛芬资料的成分和注意事项");
      await page
        .getByRole("checkbox", {
          name: "使用已配置模型理解问题（发送问题、药品身份及资料片段）",
          exact: true,
        })
        .check();
      const responseReady = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/knowledge/ai-chat") &&
          r.request().method() === "POST",
        { timeout: 125000 },
      );
      await page
        .getByRole("button", { name: "查询药品知识", exact: true })
        .click();
      const r = await (await responseReady).json();
      assert.equal(r.parser, "model");
      assert.equal(r.data.kind, "answer");
      await page.getByLabel("药品资料回答", { exact: true }).waitFor();
      const downloadReady = page.waitForEvent("download");
      await page
        .getByRole("button", { name: "导出资料核对包", exact: true })
        .click();
      const download = await downloadReady,
        packet = JSON.parse(await readFile(await download.path(), "utf8"));
      assert.equal(packet.reviewStatus, "awaiting_qualified_review");
      assert.equal(packet.qualifiedReviewCompleted, false);
      assert.equal(packet.documents[0].sourceId, docs[0].sourceId);
      assert.deepEqual(packet.documents[0].fields, docs[0].fields);
      for (const key of ["medicine", "settings", "text", "ownerId", "aiApiKey"])
        assert.ok(!Object.hasOwn(packet, key));
      assert.ok(!JSON.stringify(packet).includes(ai.AI_API_KEY));
      assert.ok(packet.checklist.every((x) => x.status === "unreviewed"));
      await writeFile(
        path.join(out, "actual-browser-review-packet.json"),
        JSON.stringify(packet, null, 2),
      );
      await page.screenshot({
        path: path.join(out, "review-export-desktop.png"),
        fullPage: true,
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page
        .getByLabel("中文官方资料入口", { exact: true })
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(out, "review-mobile.png"),
        fullPage: true,
      });
      assert.ok(
        await page.getByLabel("中文官方资料入口", { exact: true }).isVisible(),
      );
      return {
        actualModel: true,
        downloaded: true,
        originalFieldsExact: true,
        qualifiedReviewCompleted: false,
      };
    },
  );
  await check(
    "directory usage and review export do not write medicine or knowledge links",
    async () => {
      const db = new Database(file, { readonly: true });
      try {
        assert.equal(db.prepare("SELECT count(*) n FROM medicines").get().n, 0);
        assert.equal(
          db.prepare("SELECT count(*) n FROM knowledge_links").get().n,
          0,
        );
      } finally {
        db.close();
      }
    },
  );
} catch (error) {
  if (page) {
    await page
      .screenshot({ path: path.join(out, "failure.png"), fullPage: true })
      .catch(() => {});
    await writeFile(
      path.join(out, "failure-visible.txt"),
      await page.locator("body").innerText(),
    ).catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  if (server?.exitCode === null) {
    const done = once(server, "exit");
    server.kill();
    await done;
  }
  await rm(dir, { recursive: true, force: true });
  await writeFile(
    path.join(out, "results.json"),
    JSON.stringify(
      {
        at: new Date().toISOString(),
        checks,
        cases,
        backendArtifactSha256: createHash("sha256")
          .update(await readFile("backend/dist/index.js"))
          .digest("hex"),
        model: ai.AI_MODEL,
        realBrowser: !!page,
        personalDataAccessed: false,
        professionalReviewCompleted: false,
        humanStudyCompleted: false,
      },
      null,
      2,
    ),
  );
}
