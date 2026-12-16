import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createGameServer } from "./server.mjs";
import { maximumScore } from "./server/score.mjs";

async function openBoard(t, dbFile = ":memory:", options) {
  let time = Date.UTC(2026, 0, 1);
  const server = createGameServer(dbFile, () => time, options);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const close = () => new Promise(resolve => server.close(resolve));
  t.after(() => server.listening && close());
  async function post(path, data, cookie, headers) {
    return fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cookie && { cookie }), ...headers },
      body: JSON.stringify(data),
    });
  }
  async function start(name, cookie, room = "701") {
    const res = await post("/runs", { name, room }, cookie);
    assert.equal(res.status, 201);
    return { id: (await res.json()).id, cookie: res.headers.get("set-cookie").split(";")[0] };
  }
  return {
    base, close, post, start,
    score: (run, score) => post("/scores", { id: run.id, score }, run.cookie),
    ranks: () => fetch(base + "/rank").then(res => res.json()),
    advance: seconds => { time += seconds * 1000; },
  };
}

test("the shared game revalidates HTML and serves hashed Vite assets", async t => {
  const { base } = await openBoard(t);
  const page = await fetch(base);
  assert.equal(page.headers.get("cache-control"), "no-cache");
  const html = await page.text();
  assert.match(html, /data-rank="shared"/);
  assert.match(html, /rel="icon"[^>]+href="\/assets\/favicon-[\w-]+\.svg"/);
  const urls = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), m => m[1]);
  assert.doesNotMatch(html, /\.png"|art\.js"/);
  assert.equal(urls.filter(url => url.endsWith(".webp")).length, 5);
  for (const ext of ["js", "css", "mp3", "wav"]) {
    assert.ok(urls.some(url => url.endsWith("." + ext)), ext);
  }
  for (const url of urls) {
    assert.match(url, /-[\w-]{8,}\.[a-z0-9]+$/);
    const res = await fetch(base + url);
    assert.equal(res.status, 200, url);
    if (url.endsWith(".svg")) assert.equal(res.headers.get("content-type"), "image/svg+xml");
    if (url.endsWith(".webp")) {
      assert.equal(res.headers.get("content-type"), "image/webp");
      const bytes = Buffer.from(await res.arrayBuffer());
      assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
    }
    if (url.endsWith(".js")) assert.doesNotMatch(await res.text(), /data:image\/png;base64,/);
    assert.match(res.headers.get("cache-control"), /immutable/);
    if (!res.bodyUsed) await res.body.cancel();
  }
  assert.equal((await fetch(base + "/game.js")).status, 404);
});

test("music supports byte ranges for browser playback", async t => {
  const { base } = await openBoard(t);
  const html = await (await fetch(base)).text();
  const url = base + html.match(/src="(\/assets\/flowerbed-fields-[\w-]+\.mp3)"/)[1];
  const full = await fetch(url);
  assert.equal(full.headers.get("content-type"), "audio/mpeg");
  const audio = Buffer.from(await full.arrayBuffer());
  const seek = await fetch(url, { headers: { Range: "bytes=1024-2047" } });
  assert.equal(seek.status, 206);
  assert.equal(seek.headers.get("content-range"), `bytes 1024-2047/${audio.length}`);
  assert.deepEqual(Buffer.from(await seek.arrayBuffer()), audio.subarray(1024, 2048));
  const pastEnd = await fetch(url, { headers: { Range: `bytes=${audio.length}-` } });
  assert.equal(pastEnd.status, 416);
});

async function checkTimeMigration(t, oldStart, oldEnd) {
  const dir = mkdtempSync(join(tmpdir(), "runner-migration-"));
  const file = join(dir, "scores.sqlite");
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      CREATE TABLE runs (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, room TEXT NOT NULL,
        "${oldStart}" INTEGER NOT NULL, score INTEGER, "${oldEnd}" INTEGER
      );
      CREATE INDEX ranked_runs ON runs(score DESC, "${oldEnd}", id) WHERE score IS NOT NULL;
      INSERT INTO runs VALUES ('1', 'owner', '小明', '701', 100, 25, 110);
      INSERT INTO runs VALUES ('2', 'owner', '小美', '701', 120, NULL, NULL);
    `);
    const board = await openBoard(t, file);
    try {
      assert.deepEqual(await board.ranks(), [{ id: "1", name: "小明", room: "701", score: 25 }]);
      const times = db.prepare('SELECT "start", "end" FROM runs ORDER BY id').all();
      assert.deepEqual(times.map(row => [row.start, row.end]), [[100, 110], [120, null]]);
      assert.deepEqual(db.prepare("PRAGMA index_info(ranked_runs)").all().map(row => row.name),
        ["score", "end", "id"]);
    } finally { await board.close(); }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [start, end] of [["started", "finished"], ["Start_at", "End_at"]]) {
  test(`migrates ${start} and ${end} for completed and pending runs`,
    t => checkTimeMigration(t, start, end));
}

test("the server rejects early finishes and impossible scores without ranking them", async t => {
  const board = await openBoard(t);
  const run = await board.start("測試");
  board.advance(2);
  assert.equal((await board.score(run, 0)).status, 422);
  board.advance(8);
  const upper = maximumScore(10);
  assert.ok(upper > 100 && upper < 10000);
  const bogus = await board.post("/scores", { id: run.id, score: upper + 1, elapsed: 86400 }, run.cookie);
  assert.equal(bogus.status, 422);
  assert.deepEqual(await board.ranks(), []);
  assert.equal((await board.score(run, upper)).status, 201);
  assert.equal((await board.score(run, upper)).status, 200);
  assert.equal((await board.score(run, upper + 1)).status, 409);
  assert.equal((await board.ranks())[0].score, upper);
});

test("the score bound covers accelerated play with uninterrupted FEVER and combos", () => {
  const context = createContext({ window: {} });
  runInContext("Math.random = () => 0.6", context);
  for (const file of ["rules", "obstacles", "simulation"]) {
    const source = readFileSync(new URL("./public/js/" + file + ".js", import.meta.url), "utf8");
    runInContext(source, context, { filename: file + ".js" });
  }
  const { rules, simulation } = context.window.Runner;
  const game = simulation({ feedback() {}, setHint() {}, format: String, reduceMotion: true }).newRun();
  // Stress the bound by granting continuous protection and collecting every white bubble.
  for (let frame = 0; frame < 180 / rules.fixedStep; frame++) {
    if (game.elapsed >= 2) game.fever = 8;
    for (const item of game.objects) {
      if (item.type === "white") item.y = rules.ground - item.h;
    }
    game.step(rules.fixedStep);
    if (game.elapsed >= 3) assert.ok(game.score() <= maximumScore(Math.floor(game.elapsed)));
  }
  assert.ok(game.score() > 50000);
  assert.ok(game.bestCombo > 100);
  assert.ok(game.speedBoost > 0);
});

test("long runs allow high scores while expired pending runs stay invalid", async t => {
  const board = await openBoard(t);
  const run = await board.start("長跑");
  const expired = await board.start("過期");
  board.advance(300);
  assert.equal((await board.score(run, Number.MAX_SAFE_INTEGER)).status, 422);
  assert.equal((await board.score(run, 50000)).status, 201);
  board.advance(86400);
  assert.equal((await board.score(expired, 1)).status, 404);
  assert.equal((await board.score(run, 50000)).status, 200);
});

test("concurrent retries, ownership, conflicting scores and persistence", async t => {
  const dir = mkdtempSync(join(tmpdir(), "runner-test-"));
  try {
    const file = join(dir, "scores.sqlite");
    const board = await openBoard(t, file);
    const run = await board.start("小明");
    const other = await board.start("小美");
    board.advance(10);
    assert.equal((await board.score({ ...run, cookie: other.cookie }, 90)).status, 404);
    const responses = await Promise.all(Array.from({ length: 12 }, () => board.score(run, 75)));
    assert.equal(responses.filter(r => r.status === 201).length, 1);
    assert.equal(responses.filter(r => r.status === 200).length, 11);
    assert.equal((await board.score(run, 90)).status, 409);
    await board.close();
    const reopened = await openBoard(t, file);
    try {
      assert.equal((await reopened.score(run, 75)).status, 200);
      assert.deepEqual(await reopened.ranks(), [{ id: run.id, name: "小明", room: "701", score: 75 }]);
    } finally { await reopened.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("GET /rank shows ten distinct profiles, keeping each best score", async t => {
  const board = await openBoard(t);
  async function finish(name, score, room) {
    const run = await board.start(name, undefined, room);
    board.advance(10);
    assert.equal((await board.score(run, score)).status, 201);
  }
  for (const score of [90, 21, 100]) await finish("阿文", score);
  await finish("阿文", 99, "702");
  for (let i = 0; i < 10; i++) await finish("玩家" + i, i);
  const ranks = await board.ranks();
  assert.equal(ranks.length, 10);
  assert.deepEqual(ranks.map(row => row.score), [100, 99, 9, 8, 7, 6, 5, 4, 3, 2]);
});

test("start and finish quotas are separate, retries remain safe, the next minute recovers", async t => {
  const board = await openBoard(t);
  const first = await board.start("玩家");
  board.advance(60);
  const runs = await Promise.all(Array.from({ length: 8 }, () => board.start("玩家", first.cookie)));
  const blockedStart = await board.post("/runs", { name: "改名", room: "702" }, first.cookie);
  assert.equal(blockedStart.status, 429);
  assert.equal(blockedStart.headers.get("retry-after"), "60");
  board.advance(10);
  for (const run of runs) assert.equal((await board.score(run, 15)).status, 201);
  assert.equal((await board.score(first, 30)).status, 429);
  assert.equal((await board.score(runs[0], 15)).status, 200);
  await board.start("同網路的另一台裝置");
  board.advance(60);
  assert.equal((await board.score(first, 30)).status, 201);
  await board.start("玩家", first.cookie);
});

async function fillNetworkQuota(board) {
  for (let group = 0; group < 12; group++) {
    const attempts = await Promise.all(Array.from({ length: 30 }, () => board.post("/scores", {})));
    assert.ok(attempts.every(r => r.status === 400));
  }
}

test("the network quota covers attempts without a session and clears after the window", async t => {
  const board = await openBoard(t);
  await fillNetworkQuota(board);
  assert.equal((await board.post("/runs", { name: "新名字", room: "701" })).status, 429);
  const direct = await board.post("/scores", {}, undefined, { "X-Real-IP": "192.0.2.1" });
  assert.equal(direct.status, 429);
  assert.deepEqual(await board.ranks(), []);
  board.advance(60);
  await board.start("正常玩家");
});

test("Trusted proxy mode separates IP quotas and ignores invalid or chained addresses", async t => {
  const board = await openBoard(t, ":memory:", { trustProxy: true });
  await fillNetworkQuota(board);
  const attempt = ip => board.post("/runs", { name: "玩家", room: "701" }, undefined, { "X-Real-IP": ip });
  assert.equal((await attempt("invalid")).status, 429);
  assert.equal((await attempt("192.0.2.1, 192.0.2.2")).status, 429);
  assert.equal((await attempt("192.0.2.1")).status, 201);
  assert.equal((await attempt("2001:db8::1")).status, 201);
});
