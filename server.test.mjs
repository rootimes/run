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
  assert.equal(urls.filter(url => url.endsWith(".webp")).length, 6);
  assert.ok(urls.some(url => /^\/assets\/uniform-[\w-]+\.webp$/.test(url)));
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

function loadRunner(files, globals = {}) {
  const context = createContext({ window: {}, ...globals });
  for (const file of ["rules", ...files]) {
    const source = readFileSync(new URL("./public/js/" + file + ".js", import.meta.url), "utf8");
    runInContext(source, context, { filename: file + ".js" });
  }
  return context.window.Runner;
}

function createSimulation(roll = 0.6) {
  const math = Object.create(Math);
  math.random = typeof roll === "function" ? roll : () => roll;
  const { rules, simulation } = loadRunner(["obstacles", "simulation"], { Math: math });
  const { newRun } = simulation({ feedback() {}, setHint() {}, format: String, reduceMotion: true });
  return { rules, newRun };
}

test("running accelerates without obstacles or points and only a wall resets the base speed", () => {
  const { rules, newRun } = createSimulation();
  const game = newRun();
  game.nextBrick = game.nextItem = game.nextVending = Infinity;
  assert.equal(game.runSpeed(), 185);
  assert.equal(game.runSpeed(15), 305);
  assert.equal(game.runSpeed(29), 417);
  assert.equal(game.runSpeed(30), 425);
  for (let tick = 0; tick < 1200; tick++) game.step(rules.fixedStep);
  assert.ok(game.runSpeed() > rules.initialSpeed);
  const hit = type => {
    game.objects.push({ type, x: game.distance + rules.playerX, y: rules.ground - 22, h: 22, w: 22 });
    game.step(rules.fixedStep);
  };
  hit("black");
  assert.equal(game.runSpeed(), rules.speedAt(game.elapsed));
  hit("brick");
  assert.equal(game.runSpeed(), rules.initialSpeed);
  game.bonus = 10000;
  game.step(rules.fixedStep);
  assert.ok(Math.abs(game.runSpeed() - rules.speedAt(rules.fixedStep)) < 1e-8);
  assert.equal(game.runSpeed(100), rules.maxSpeed);
});

test("running music follows speed, eases after hits and FEVER, and resets on the menu", () => {
  const { audio, rules } = loadRunner(["audio"], { document: { addEventListener() {} } });
  const player = { paused: false };
  const button = { setAttribute() {}, toggleAttribute() {}, addEventListener() {} };
  const $ = id => id === "music" ? player : id === "music-toggle" ? button : { src: id };
  let seconds = 0;
  const state = { mode: "running", game: { runSpeed: () => rules.speedAt(seconds), fever: 0 } };
  const { syncMusic, updateMusicTempo } = audio({ $, state, storage: { records: {} } });
  syncMusic();
  assert.equal(player.playbackRate, 1.08);
  assert.equal(player.preservesPitch, true);
  seconds = 15;
  updateMusicTempo(0.5);
  assert.equal(player.playbackRate, 1.165);
  seconds = 30;
  updateMusicTempo(0.5);
  assert.equal(player.playbackRate, 1.25);
  state.game.fever = rules.feverDuration;
  updateMusicTempo(0.5);
  assert.equal(player.playbackRate, 1.35);
  state.game.fever = seconds = 0;
  updateMusicTempo(0.05);
  assert.ok(player.playbackRate > 1.08 && player.playbackRate < 1.35);
  updateMusicTempo(0.5);
  assert.equal(player.playbackRate, 1.08);
  state.mode = "menu";
  syncMusic();
  assert.equal(player.playbackRate, 1);
});

test("the top ten notice requires a strict crossing and fires only once per run", () => {
  const { rank } = loadRunner(["rank"]);
  const notice = { classList: { toggle() {} } };
  const $ = id => id === "overtake" ? notice : { addEventListener() {} };
  const { trackOvertakes } = rank({ $, storage: {}, format: String });
  const scores = [10, 20, 30, 30, 50, 60, 70, 80, 90, 100, 110, 120];
  const update = trackOvertakes(scores);
  update(30, 1);
  assert.match(notice.textContent, /暫居第 11 名/);
  update(31, 2);
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /進入前 10 名.*第 9 名/);
  update(31, 5);
  assert.equal(notice.hidden, true);
  update(10, 6);
  update(31, 7);
  assert.equal(notice.hidden, true);
  update(51, 8);
  assert.match(notice.textContent, /超越 1 人.*第 8 名/);
  trackOvertakes(scores.slice(0, 10))(11, 1);
  assert.match(notice.textContent, /進入前 10 名.*第 10 名/);
  trackOvertakes(scores.slice(3))(31, 1);
  assert.doesNotMatch(notice.textContent, /進入前 10 名/);
});

test("local rankings merge equivalent saved profiles and keep each class's best entry", () => {
  const ranks = [
    { id: "old", name: "A同學", room: "701", score: 10 },
    { id: "best", name: " Ａ同學 ", room: "７０１ ", score: 30 },
    { id: "other", name: "A同學", room: "702", score: 20 },
  ];
  const { storage } = loadRunner(["storage"], {
    localStorage: { getItem: () => JSON.stringify({ ranks }), setItem() {}, removeItem() {} },
  });
  const { records, available } = storage();
  assert.equal(available, true);
  assert.deepEqual(Array.from(records.ranks, entry => entry.id), ["best", "other"]);
  assert.equal(records.ranks[0].name, "A同學");
  assert.equal(records.ranks[0].room, "701");
});

test("blocked local storage is reported before the first save", () => {
  const { storage } = loadRunner(["storage"], {
    localStorage: { getItem() { throw new Error("Storage disabled"); } },
  });
  assert.equal(storage().available, false);
});

test("read-only storage still loads the previous best score", () => {
  const { storage } = loadRunner(["storage"], {
    localStorage: {
      getItem: () => JSON.stringify({ best: 500 }),
      setItem() { throw new Error("Quota exceeded"); },
    },
  });
  const { records, available } = storage();
  assert.equal(available, false);
  assert.equal(records.best, 500);
});

function createRankView(globals = {}) {
  const { rank } = loadRunner(["rank"], { document: { querySelector: () => ({}) }, ...globals });
  const titles = [];
  const medals = [];
  const elements = {
    "rank-rows": {
      replaceChildren() { medals.length = 0; }, querySelector() {},
      insertRow: () => ({
        classList: { add(...names) { if (names.includes("medal")) medals.push(names.at(-1)); } },
        insertCell: () => ({}),
      }),
    },
    "award-title": { set textContent(value) { titles.push(value); } },
  };
  const $ = id => elements[id] ??= { addEventListener() {}, dataset: {} };
  return { rank, $, titles, medals };
}

test("closing rankings after a rejected score only keeps the result for a possible retry", async () => {
  for (const status of [422, 429]) {
    let response = Response.json({ error: "Rejected" }, { status });
    const { rank, $ } = createRankView({
      AbortSignal,
      fetch(path) {
        return path === "/scores" ? response : Response.json({ page: 1, pages: 1, offset: 0, entries: [] });
      },
    });
    const entry = { id: "run", score: 150 };
    const game = { registered: true, runId: entry.id, entry, score: () => entry.score };
    const state = { mode: "result", game };
    const { submitResult, showRanks, closeRanks } = rank({
      $, state, storage: {}, sharedRank: true, format: String,
      show(mode) { state.mode = mode; }, setNote() {}, returnHome() { state.mode = "menu"; },
    });
    submitResult();
    await game.submission;
    assert.equal($("result-home").hidden, false);
    await showRanks();
    closeRanks();
    assert.equal(state.mode, status === 422 ? "menu" : "result");
    assert.equal($("resubmit").hidden, status === 422);
    if (status === 429) {
      response = Response.json({ id: entry.id, score: entry.score });
      submitResult();
      await game.submission;
      assert.equal($("resubmit").hidden, true);
      await showRanks();
      closeRanks();
      assert.equal(state.mode, "menu");
    }
  }
});

test("a ranked run gets one static award even beyond page one with reduced motion", async () => {
  const { rank, $, titles, medals } = createRankView();
  const ranks = Array.from({ length: 11 }, (_, i) => ({
    id: String(i), name: "玩家" + i, room: "701", score: 100 - i,
  }));
  const game = { entry: ranks[10], score: () => game.entry.score };
  const state = { mode: "result", game };
  const { showRanks } = rank({
    $, state, storage: { records: { ranks } }, format: String, reduceMotion: true,
    show(mode) { state.mode = mode; }, setNote() {},
  });

  await showRanks();
  assert.equal($("rank-award").hidden, false);
  assert.equal($("award-place").textContent, "11");
  assert.equal($("award-score").textContent, "90");
  assert.deepEqual(medals, []);
  await $("rank-prev").onclick();
  assert.deepEqual(medals, ["place-1", "place-2", "place-3"]);
  assert.equal($("rank-award").hidden, false);
  await $("rank-next").onclick();
  assert.equal(titles.length, 1);

  state.mode = "result";
  game.entry = { ...ranks[10], id: "lower", score: 80 };
  await showRanks();
  assert.equal($("rank-award").hidden, true);
  state.mode = "menu";
  game.entry = ranks[10];
  await showRanks();
  assert.equal($("rank-award").hidden, true);
  assert.deepEqual(medals, ["place-1", "place-2", "place-3"]);
});

test("vending machines appear at regular distances and restore one heart up to the cap", () => {
  const { rules, newRun } = createSimulation();
  const interval = 15000;
  const game = newRun();
  game.nextBrick = game.nextItem = Infinity;
  game.hp = 1;
  const stops = [];
  while (game.distance < 3 * interval + 100) {
    const machine = game.objects.find(item => item.type === "vending");
    game.step(rules.fixedStep);
    if (machine?.used) stops.push([machine.x - rules.playerX, game.hp]);
  }
  assert.deepEqual(stops, [[interval, 2], [2 * interval, 3], [3 * interval, 3]]);
});

test("picking up headphones starts exactly five seconds of FEVER", () => {
  const { rules, newRun } = createSimulation();
  const game = newRun();
  game.nextBrick = game.nextItem = game.nextVending = Infinity;
  game.objects.push({ type: "headphones", x: rules.playerX, y: rules.ground - 30, w: 24, h: 18 });
  game.step(rules.fixedStep);
  assert.equal(game.fever, 5);
  for (let tick = 1; tick < 5 / rules.fixedStep; tick++) game.step(rules.fixedStep);
  assert.ok(game.fever > 0);
  game.step(rules.fixedStep);
  assert.equal(game.fever, 0);
  assert.ok(game.guard > 0);
});

test("FEVER adds 50 percent to current speed and smashing walls keeps the streak", () => {
  const { rules, newRun } = createSimulation();
  for (const elapsed of [0, 15, 30]) {
    const game = newRun();
    game.nextBrick = game.nextItem = game.nextVending = Infinity;
    game.elapsed = elapsed;
    game.fever = rules.feverDuration;
    game.objects.push({ type: "brick", x: rules.playerX, y: rules.ground - 16, w: 24, h: 16 });
    for (const multiplier of [1.5, 1.5, 1]) {
      if (multiplier === 1) game.fever = rules.fixedStep;
      const before = game.distance;
      game.step(rules.fixedStep);
      const expected = rules.speedAt(game.elapsed) * rules.pace * rules.fixedStep * multiplier;
      assert.ok(Math.abs(game.distance - before - expected) < 1e-8);
    }
    assert.equal(game.lastWallHit, 0);
    assert.equal(game.bonus, rules.wallPoints);
    assert.equal(game.hp, rules.initialHp);
  }
});

test("headphones use a two percent roll and are not granted automatically after FEVER", () => {
  for (const roll of [0.019, 0.02]) {
    const { newRun, rules } = createSimulation(roll);
    const game = newRun();
    game.nextBrick = Infinity;
    game.step(rules.fixedStep);
    assert.equal(game.objects.some(item => item.type === "headphones"), roll < 0.02);
  }
  const { rules, newRun } = createSimulation();
  const game = newRun();
  game.fever = rules.fixedStep;
  for (let tick = 0; tick < 100; tick++) game.step(rules.fixedStep);
  assert.ok(!game.objects.some(item => item.type === "headphones"));
});

test("black bubbles attack after 30 seconds and can be dodged throughout the speed curve", () => {
  const { rules, newRun } = createSimulation();
  for (const seconds of [30, 70]) {
    for (const action of ["stand", "slide", "fever"]) {
      const game = newRun();
      game.elapsed = seconds - rules.fixedStep * 1.5;
      game.combo = 4;
      game.bonus = 100;
      game.nextItem = game.nextBrick = Infinity;
      const x = rules.playerX + rules.speedAt(seconds) * rules.pace * 0.8;
      const bubble = { type: "black", x, y: rules.ground - 85, w: 22, h: 22 };
      game.objects.push(bubble);
      game.step(rules.fixedStep);
      if (seconds === 30) assert.equal(bubble.flight, undefined);
      game.step(rules.fixedStep);
      assert.ok(bubble.flight);
      const target = bubble.flight.targetY;
      if (action === "slide") game.heldDown = true;
      if (action === "fever") game.fever = rules.feverDuration;
      for (let i = 0; i < 120; i++) game.step(rules.fixedStep);
      assert.equal(bubble.flight.targetY, target);
      assert.ok(game.itemX(bubble) + bubble.w < rules.playerX - 7);
      assert.equal(Boolean(bubble.used), action !== "slide");
      assert.equal(game.hp, rules.initialHp);
      assert.equal(game.bonus, action === "stand" ? 50 : 100);
      assert.equal(game.combo, action === "stand" ? 0 : 4);
    }
  }
});

test("black bubbles leave a clear path near a ground wall", () => {
  const { rules, newRun } = createSimulation();
  const game = newRun();
  game.elapsed = 31;
  const bubble = { type: "black", x: 270, y: 30, w: 22, h: 22 };
  game.objects.push(bubble, { type: "brick", x: 300, y: 95, w: 24, h: 16 });
  for (let i = 0; i < 50; i++) game.step(rules.fixedStep);
  assert.equal(bubble.flight, undefined);
});

test("late-game black bubbles launch more often without shortening the dodge window", () => {
  const { rules, newRun } = createSimulation();
  for (const [level, cooldown] of [[0, 3.5], [1, 3.5], [2, 3.1], [3, 2.7], [4, 2.3], [30, 2.3]]) {
    const game = newRun();
    game.elapsed = 80;
    game.level = level;
    game.nextItem = game.nextBrick = game.nextVending = Infinity;
    const lead = rules.maxSpeed * rules.pace * 0.8;
    const bubble = { type: "black", x: rules.playerX + lead, y: 30, w: 22, h: 22 };
    game.objects.push(bubble);
    game.step(rules.fixedStep);
    assert.ok(bubble.flight);
    const first = game.elapsed;
    while (game.elapsed < first + cooldown - 2 * rules.fixedStep) game.step(rules.fixedStep);
    const next = { type: "black", x: game.distance + rules.playerX + lead, y: 30, w: 22, h: 22 };
    game.objects.push(next);
    for (let tick = 0; tick < 4 && !next.flight; tick++) game.step(rules.fixedStep);
    assert.ok(next.flight);
    assert.ok(Math.abs(game.elapsed - first - cooldown) <= rules.fixedStep + 1e-9);
  }
});

test("a low-scoring first minute previews both wall types without raising the level", () => {
  const { rules, newRun } = createSimulation();
  const game = newRun();
  const seen = new Map();
  for (let tick = 0; tick < 60 / rules.fixedStep; tick++) {
    game.guard = 10;
    game.step(rules.fixedStep);
    for (const item of game.objects) {
      if (!(item.liftRate || item.travel) || game.itemX(item) > rules.width || seen.has(item)) continue;
      assert.ok(!(item.liftRate && item.travel));
      seen.set(item, game.elapsed);
    }
  }
  assert.equal(seen.size, 2);
  const [[lift, first], [side, second]] = seen;
  assert.ok(lift.liftRate && first >= 15 && first < 30);
  assert.ok(side.travel && second >= 35 && second < 60);
  assert.equal(lift.h, 16);
  assert.equal(side.h, 24);
  assert.equal(game.level, 0);
  assert.equal(game.runSpeed(), rules.speedAt(game.elapsed - game.lastWallHit));
});

test("a timed jump clears the taller horizontal wall at different speeds and phases", () => {
  const { rules, newRun } = createSimulation();
  for (const seconds of [0, 15, 30]) {
    for (let phase = 0; phase < 12; phase++) {
      const game = newRun();
      game.elapsed = seconds + phase * Math.PI / 60;
      game.movingWallDue = "horizontal";
      game.step(rules.fixedStep);
      const wall = game.objects.find(item => item.travel);
      assert.equal(wall.y + wall.h, rules.ground);
      game.distance = wall.x + wall.w / 2 - rules.playerX - rules.speedAt(game.elapsed) / 2;
      game.jumpBuffer = 0.11;
      for (let tick = 0; tick < 110; tick++) game.step(rules.fixedStep);
      assert.ok(game.itemX(wall) + wall.w < rules.playerX);
      assert.equal(game.hp, rules.initialHp);
    }
  }
});

test("a jump lasts 0.85 seconds and clears a lift at every phase with timing leeway", () => {
  const { rules, newRun } = createSimulation();
  for (const speedTime of [0, 15, 30]) {
    for (let phase = 0; phase < 24; phase++) {
      for (const offset of [-0.06, 0, 0.06]) {
        const game = newRun();
        game.nextItem = game.nextBrick = game.nextVending = Infinity;
        const wall = { type: "brick", liftRate: 6, x: 340, y: rules.ground - 16, h: 16, w: 24 };
        game.objects.push(wall);
        game.elapsed = 100 + phase * Math.PI / (12 * wall.liftRate);
        game.lastWallHit = game.elapsed - speedTime;
        const lead = rules.jumpDuration / 2 + offset;
        game.distance = wall.x + wall.w / 2 - rules.playerX - game.runSpeed(lead / 2) * rules.pace * lead;
        game.jumpBuffer = 0.11;
        for (let tick = 1; tick <= 102; tick++) {
          game.step(rules.fixedStep);
          if (tick === 51) assert.equal(game.lift, rules.jumpHeight);
        }
        assert.equal(game.lift, 0);
        assert.ok(game.itemX(wall) + wall.w < rules.playerX);
        assert.equal(game.hp, rules.initialHp);
      }
    }
  }
});

test("generated courses through triple walls can be cleared with jumps alone", () => {
  let seed = 17;
  const { rules, newRun } = createSimulation(() => (seed = seed * 16807 % 2147483647) / 2147483647);
  const seen = new Set();
  for (const level of [0, 2, 3, 4, 50]) {
    const game = newRun();
    game.nextItem = game.nextVending = Infinity;
    game.level = level;
    game.bonus = level * rules.pointsPerLevel;
    // Also exercise endgame patterns at the initial speed after a reset.
    game.elapsed = level ? 180 : 0;
    game.lastWallHit = game.elapsed;
    let jumped;
    const groups = new Set();
    for (let tick = 0; tick < 120 / rules.fixedStep; tick++) {
      const wall = game.objects.find(item => item !== jumped && item.x > game.distance + rules.playerX);
      const lead = rules.jumpDuration / 2;
      if (wall && wall.x + wall.w / 2 - game.distance - rules.playerX <= game.runSpeed(lead / 2) * rules.pace * lead) {
        assert.equal(game.lift, 0, "must land before the next takeoff");
        game.jumpBuffer = 0.11;
        jumped = wall;
        seen.add(wall.liftRate ? "lift" : wall.travel ? "side" : wall.hanging ? "hanging" : wall.h);
      }
      // A wall behind the runner can still be visible when the next group spawns.
      const nextBrick = game.nextBrick;
      const levelAtSpawn = game.level;
      game.step(rules.fixedStep);
      const group = game.objects.filter(item => item.challenge && item.x >= nextBrick);
      if (group.length) {
        assert.ok(group.length <= (levelAtSpawn >= 3 ? 3 : 2));
        if (levelAtSpawn === level) groups.add(group.length);
      }
      assert.equal(game.hp, rules.initialHp, "collision at level " + level + " on tick " + tick);
    }
    if (level >= 3) assert.deepEqual(groups, new Set([2, 3]));
    if (level === 2) assert.deepEqual(groups, new Set([2]));
  }
  for (const kind of ["lift", "side", "hanging", 16, 27, 40, 46, 51]) assert.ok(seen.has(kind), kind);
});

test("sliding clears every lift phase even when the slide expires under a low wall", () => {
  const { rules, newRun } = createSimulation();
  for (const speedTime of [0, 80]) {
    for (let phase = 0; phase < 24; phase++) {
      const game = newRun();
      game.heldDown = true;
      game.combo = 4;
      game.slideTime = 0.98;
      const wall = { type: "brick", liftRate: 4, x: rules.playerX + 8, y: rules.ground - 16, h: 16, w: 24 };
      game.elapsed = speedTime + (phase * Math.PI / 12 + 4 * Math.PI - wall.x * 0.08) / wall.liftRate;
      game.objects.push(wall);
      game.step(rules.fixedStep);
      assert.ok(game.itemY(wall) + wall.h <= rules.ground - rules.slideHeight);
      for (let tick = 0; tick < 40; tick++) game.step(rules.fixedStep);
      assert.equal(game.hp, rules.initialHp);
      assert.equal(game.combo, 4);
      assert.equal(game.crouching(), false);
    }
  }
});

test("low lifts still hit a standing runner and floor bricks still hit a sliding runner", () => {
  const { rules, newRun } = createSimulation();
  for (const liftRate of [0, 4]) {
    const game = newRun();
    game.heldDown = !liftRate;
    game.objects.push({ type: "brick", liftRate, x: rules.playerX - 10, y: rules.ground - 16, h: 16, w: 24 });
    game.step(rules.fixedStep);
    assert.equal(game.hp, rules.initialHp - 1);
  }
});

test("the score bound covers accelerated play with uninterrupted FEVER and combos", () => {
  const { rules, newRun } = createSimulation();
  const game = newRun();
  // Stress the bound by granting continuous protection and collecting every white bubble.
  for (let frame = 0; frame < 180 / rules.fixedStep; frame++) {
    if (game.elapsed >= 2) game.fever = rules.feverDuration;
    for (const item of game.objects) {
      if (item.type === "white") item.y = rules.ground - item.h;
    }
    game.step(rules.fixedStep);
    if (game.elapsed >= 3) assert.ok(game.score() <= maximumScore(Math.floor(game.elapsed)));
  }
  assert.ok(game.score() > 50000);
  assert.ok(game.bestCombo > 100);
  assert.ok(game.runSpeed() <= rules.maxSpeed);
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

test("run start returns sorted opponent bests without the current player or names", async t => {
  const board = await openBoard(t);
  for (const [name, room, score] of [["A", "701", 100], ["A", "702", 99], ["B", "701", 10], ["B", "701", 50]]) {
    const run = await board.start(name, undefined, room);
    board.advance(6);
    assert.equal((await board.score(run, score)).status, 201);
  }
  const res = await board.post("/runs", { name: "A", room: "701" });
  assert.deepEqual((await res.json()).opponents, [50, 99]);
});

test("rank pages deduplicate players, preserve ties and locate a result beyond the top ten", async t => {
  const board = await openBoard(t);
  const read = query => fetch(board.base + "/rank?" + query).then(res => res.json());
  assert.deepEqual(await read("page=1"), { page: 1, pages: 1, offset: 0, entries: [] });
  for (const page of ["0", "-1", "1.5", "abc", "99999999999999999999"]) {
    assert.equal((await fetch(board.base + "/rank?page=" + page)).status, 400);
  }
  const runs = [];
  for (let i = 0; i < 23; i++) {
    const run = await board.start("玩家" + i);
    board.advance(6);
    assert.equal((await board.score(run, 100)).status, 201);
    runs.push(run);
  }
  const lower = await board.start("玩家0");
  board.advance(6);
  await board.score(lower, 90);
  const pages = await Promise.all([1, 2, 3].map(n => read("page=" + n)));
  assert.deepEqual(pages.map(p => [p.page, p.pages, p.offset, p.entries.length]),
    [[1, 3, 0, 10], [2, 3, 10, 10], [3, 3, 20, 3]]);
  assert.deepEqual(pages.flatMap(p => p.entries.map(e => e.id)), runs.map(r => r.id));
  assert.deepEqual(await read("entry=" + runs[10].id), pages[1]);
  assert.deepEqual(await read("entry=" + lower.id), pages[0]);
  assert.deepEqual(await read("page=999"), pages[2]);
  assert.deepEqual(await board.ranks(), pages[0].entries);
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
