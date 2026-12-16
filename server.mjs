import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { isIP } from "node:net";
import { dirname, extname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { maximumScore } from "./server/score.mjs";
import rules from "./public/js/rules.js";

const root = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(root, "dist");
const assetTypes = new Map([
  [".css", "text/css"],
  [".js", "text/javascript"],
  [".mp3", "audio/mpeg"],
  [".wav", "audio/wav"],
  [".png", "image/png"],
  [".webp", "image/webp"],
  [".svg", "image/svg+xml"],
]);
if (!existsSync(resolve(publicDir, "index.html"))) {
  throw new Error("Missing dist/index.html. Run npm run build first.");
}
const assets = new Map();
for (const file of readdirSync(resolve(publicDir, "assets"))) {
  const type = assetTypes.get(extname(file));
  if (type) assets.set("/assets/" + file, type);
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const day = 86400;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

// Browsers request byte ranges when seeking or resuming audio.
function sendMusic(req, res, audio) {
  res.setHeader("Accept-Ranges", "bytes");
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (!range || (!range[1] && !range[2])) return res.end(audio);

  const size = audio.length;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) {
    res.writeHead(416, { "Content-Range": "bytes */" + size });
    return res.end();
  }
  res.statusCode = 206;
  res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
  res.end(audio.subarray(start, end + 1));
}

async function readJson(req) {
  if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json")
    throw new RequestError(415, "請使用 JSON 送出資料。");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2048) throw new RequestError(413, "送出的資料太大。");
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw new RequestError(400, "資料格式有誤。");
}

function profileField(value, maxLength) {
  const text = typeof value === "string" ? value.normalize("NFKC").trim() : "";
  if (!text || text.length > maxLength || /[\u0000-\u001f\u007f]/u.test(text))
    throw new RequestError(400, "請確認姓名與班級的格式。");
  return text;
}

function clientIp(req, trustProxy) {
  const peer = req.socket.remoteAddress;
  const ip = req.headers["x-real-ip"];
  if (trustProxy && peer === "127.0.0.1" && typeof ip === "string" && isIP(ip)) return ip;
  return peer;
}

export function createGameServer(dbFile, clock = Date.now, { trustProxy = false } = {}) {
  const db = new DatabaseSync(dbFile);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 3000;
    BEGIN IMMEDIATE;
  `);
  try {
    const columns = db.prepare("PRAGMA table_info(runs)").all();
    const oldTimeColumns = [["started", "start"], ["finished", "end"], ["Start_at", "start"], ["End_at", "end"]];
    for (const [oldName, newName] of oldTimeColumns) {
      if (columns.some(column => column.name === oldName)) {
        db.exec(`ALTER TABLE runs RENAME COLUMN "${oldName}" TO "${newName}"`);
      }
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, room TEXT NOT NULL,
        "start" INTEGER NOT NULL, score INTEGER, "end" INTEGER
      );
      CREATE INDEX IF NOT EXISTS pending_runs ON runs("start") WHERE score IS NULL;
      CREATE INDEX IF NOT EXISTS ranked_runs ON runs(score DESC, "end", id) WHERE score IS NOT NULL;
      CREATE INDEX IF NOT EXISTS personal_best ON runs(room, name, score DESC, "end", id)
        WHERE score IS NOT NULL;
      CREATE TABLE IF NOT EXISTS limits (
        subject TEXT NOT NULL, action TEXT NOT NULL, window INTEGER NOT NULL, hits INTEGER NOT NULL,
        PRIMARY KEY(subject, action)
      );
      COMMIT;
    `);
  } catch (error) {
    db.exec("ROLLBACK");
    db.close();
    throw error;
  }
  const quota = db.prepare(`
    INSERT INTO limits VALUES (?, ?, ?, 1)
    ON CONFLICT(subject, action) DO UPDATE SET window = excluded.window,
      hits = CASE WHEN limits.window = excluded.window THEN hits + 1 ELSE 1 END
    WHERE limits.window <> excluded.window OR hits < ? RETURNING hits
  `);
  const insert = db.prepare('INSERT INTO runs(id, owner, name, room, "start") VALUES (?, ?, ?, ?, ?)');
  const find = db.prepare('SELECT score, "start" FROM runs WHERE id = ? AND owner = ?');
  const finish = db.prepare('UPDATE runs SET score = ?, "end" = ? WHERE id = ? AND score IS NULL');
  const bestRuns = `
    FROM runs r WHERE r.score IS NOT NULL
    AND r.id = (SELECT p.id FROM runs p WHERE p.room = r.room AND p.name = r.name AND p.score IS NOT NULL
                ORDER BY p.score DESC, p."end", p.id LIMIT 1)
  `;
  const rankOrder = 'ORDER BY r.score DESC, r."end", r.id';
  const ranks = db.prepare(`
    SELECT r.id, r.name, r.room, r.score ${bestRuns} ${rankOrder} LIMIT ? OFFSET ?
  `);
  const rankCount = db.prepare(`
    SELECT COUNT(*) AS total FROM (SELECT room, name FROM runs WHERE score IS NOT NULL GROUP BY room, name)
  `);
  const opponents = db.prepare(`
    SELECT MAX(score) AS best FROM runs
    WHERE score IS NOT NULL AND NOT (room = ? AND name = ?)
    GROUP BY room, name ORDER BY best
  `);
  const entryPosition = db.prepare(`
    SELECT place FROM (SELECT r.id, ROW_NUMBER() OVER (${rankOrder}) AS place ${bestRuns}) WHERE id = ?
  `);
  function rankPage(params) {
    const { rankPageSize: size } = rules;
    const requested = params.get("page");
    const entry = params.get("entry");
    if (requested === null && entry === null) return ranks.all(size, 0);
    if (requested !== null && (!/^[1-9]\d*$/.test(requested) || !Number.isSafeInteger(Number(requested))))
      throw new RequestError(400, "頁碼必須為正整數。");
    if (entry !== null && !uuid.test(entry)) throw new RequestError(400, "局號有誤。");
    const pages = Math.max(1, Math.ceil(rankCount.get().total / size));
    const place = entry && !requested ? entryPosition.get(entry)?.place : undefined;
    const page = Math.min(pages, requested ? Number(requested) : Math.ceil((place ?? 1) / size));
    const offset = (page - 1) * size;
    return { page, pages, offset, entries: ranks.all(size, offset) };
  }
  const purgeLimits = db.prepare("DELETE FROM limits WHERE window < ?");
  const purgeRuns = db.prepare('DELETE FROM runs WHERE score IS NULL AND "start" <= ?');
  let cleanedWindow = -1;
  function limit(subject, action, max, now, res) {
    const window = Math.floor(now / 60);
    if (!quota.get(subject, action, window, max)) {
      res.setHeader("Retry-After", 60 - now % 60);
      throw new RequestError(429, "操作太頻繁");
    }
  }

  const index = readFileSync(resolve(publicDir, "index.html"), "utf8")
    .replace('data-rank="local"', 'data-rank="shared"');
  const server = createServer(async (req, res) => {
    try {
      const path = req.url.split("?")[0];
      if (req.method === "GET") {
        if (path === "/rank") return sendJson(res, 200, rankPage(new URL(req.url, "http://localhost").searchParams));
        if (path === "/" || path === "/index.html") {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
          return res.end(index);
        }
        if (assets.has(path)) {
          const content = await readFile(resolve(publicDir, path.slice(1)));
          const type = assets.get(path);
          res.setHeader("Content-Type", type);
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          if (type.startsWith("audio/")) return sendMusic(req, res, content);
          return res.end(content);
        }
      }
      if (req.method !== "POST" || (path !== "/runs" && path !== "/scores"))
        throw new RequestError(404, "找不到這個路徑。");

      const received = Math.floor(clock() / 1000);
      const window = Math.floor(received / 60);
      if (cleanedWindow !== window) {
        purgeLimits.run(window);
        purgeRuns.run(received - day);
        cleanedWindow = window;
      }
      // A generous network limit also covers clients that repeatedly discard their cookie.
      limit(clientIp(req, trustProxy), "network", 360, received, res);
      const body = await readJson(req);
      const now = Math.floor(clock() / 1000);
      let owner = /(?:^|;\s*)runner_session=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
      if (path === "/runs") {
        const name = profileField(body.name, 16);
        const room = profileField(body.room, 10);
        if (!uuid.test(owner)) owner = randomUUID();
        limit(owner, "start", 8, now, res);
        res.setHeader("Set-Cookie", "runner_session=" + owner + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400");
        const id = randomUUID();
        insert.run(id, owner, name, room, now);
        return sendJson(res, 201, { id, opponents: opponents.all(room, name).map(row => row.best) });
      }
      if (!uuid.test(owner) || typeof body.id !== "string" || !uuid.test(body.id) ||
          !Number.isSafeInteger(body.score) || body.score < 0)
        throw new RequestError(400, "局號、瀏覽器工作階段或成績有誤。");
      db.exec("BEGIN IMMEDIATE");
      let status;
      try {
        const run = find.get(body.id, owner);
        if (!run || (run.score === null && run.start <= now - day))
          throw new RequestError(404, "這一局不存在或已過期。");
        if (run.score !== null && run.score !== body.score)
          throw new RequestError(409, "這一局已經結算。");
        status = run.score === null ? 201 : 200;
        if (run.score === null) {
          if (body.score > maximumScore(received - run.start))
            throw new RequestError(422, "成績與遊玩時間不符，本局未列入排行榜。");
          limit(owner, "finish", 8, now, res);
          finish.run(body.score, now, body.id);
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      sendJson(res, status, { id: body.id, score: body.score });
    } catch (error) {
      if (!(error instanceof RequestError)) console.error(error);
      sendJson(res, error.status ?? 500, { error: error.status ? error.message : "排行榜暫時無法使用。" });
    }
  });
  server.on("close", () => db.close());
  return server;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const dbFiles = ["yu-tong-runner.sqlite", "longgang-runner.sqlite", "rank.sqlite", "leaderboard.sqlite"]
    .map(name => resolve(root, "data", name));
  const dbFile = resolve(process.env.RUNNER_DB || dbFiles.find(existsSync) || dbFiles[0]);
  mkdirSync(dirname(dbFile), { recursive: true });
  const host = process.env.HOST || "127.0.0.1";
  const server = createGameServer(dbFile, Date.now, { trustProxy: process.env.TRUST_PROXY === "1" });
  server.listen(Number(process.env.PORT || 8000), host, () => {
    console.log("Game: http://" + host + ":" + server.address().port);
  });
}
