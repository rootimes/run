"use strict";

const $ = (id) => document.getElementById(id);
const canvas = $("game");
const ctx = canvas.getContext("2d");
const stage = document.querySelector(".machine");
// Timing and distances use seconds and logical canvas units.
const colorDuration = 180;
const width = 480;
const pixelScale = canvas.width / width;
ctx.scale(pixelScale, pixelScale);
const ground = 111;
const baseHeight = 120;
let skyExtra = 0;
let roadExtra = 0;

// Resize the scenery, leaving world coordinates and collision distances unchanged.
new ResizeObserver(([{ contentRect }]) => {
  if (!contentRect.width || !contentRect.height) return;
  const height = Math.max(baseHeight * pixelScale, Math.round(canvas.width * contentRect.height / contentRect.width));
  if (height === canvas.height) return;
  canvas.height = height;
  ctx.scale(pixelScale, pixelScale);
  const extra = height / pixelScale - baseHeight;
  roadExtra = Math.round(extra * 0.2);
  skyExtra = extra - roadExtra;
  ctx.translate(0, skyExtra);
}).observe(canvas);
const playerX = 82;
const vendingInterval = 1000;
const gravity = 460;
const jumpSpeed = 232;
const fixedStep = 1 / 120;
const pace = 1.2;

const paper = "#ffffff";
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const storageKey = "yu-tong-runner-v1";
const sharedRank = document.documentElement.dataset.rank === "shared";

const maxSpeed = 214;
const pointsPerLevel = 5000;
const pointsPerSpeedUp = 10000;
const wallTravel = 28;
const slideHeight = 30;
const movingWallGapSeconds = 1.15;
const rankLimit = 10;
const speedAt = (seconds) => Math.min(maxSpeed, 115 + seconds * 1.42);
function topScores(entries) {
  const best = new Map();
  for (const entry of entries) {
    const key = JSON.stringify([entry.room, entry.name]);
    if (!best.has(key) || entry.score > best.get(key).score) best.set(key, entry);
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, rankLimit);
}

async function rankRequest(path, body) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (response.ok) return response.json();
  const message = response.status === 429
    ? "操作太頻繁，請在 " + (response.headers.get("Retry-After") || 60) + " 秒後再試。"
    : (await response.json()).error;
  const error = new Error(message);
  error.status = response.status;
  throw error;
}

function setNote(id, message) {
  $(id).textContent = message;
  $(id).hidden = !message;
}

// Local player profile and rankings
function readLocal() {
  try {
    const stored = JSON.parse(
      localStorage.getItem(storageKey) ?? localStorage.getItem("longgang-pixel-runner-v1"),
    );
    const ranks = Array.isArray(stored?.ranks)
      ? stored.ranks.filter(
          (entry) =>
            entry &&
            typeof entry.id === "string" &&
            typeof entry.name === "string" &&
            typeof entry.room === "string" &&
            Number.isSafeInteger(entry.score) &&
            entry.score >= 0,
        )
      : [];
    return {
      best: Number.isSafeInteger(stored?.best) && stored.best >= 0 ? stored.best : 0,
      name: typeof stored?.name === "string" ? stored.name.slice(0, 16) : "",
      room: typeof stored?.room === "string" ? stored.room.slice(0, 10) : "",
      musicMuted: stored?.musicMuted === true,
      lastRun: stored?.lastRun ?? null,
      ranks: topScores(ranks),
    };
  } catch {
    return { best: 0, name: "", room: "", ranks: [] };
  }
}

const records = readLocal();
let storageAvailable = true;
let mode = "menu";
let returnFromRanks = "menu";
let heldDown = false;
let game = newRun();
let confetti = [];

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(records));
  } catch {
    storageAvailable = false;
  }
}

// Reuse the same player across scenes so a single user gesture enables music on mobile.
const music = $("music");
const musicToggle = $("music-toggle");
music.volume = 0.55;
music.preservesPitch = true;
let waitingForGesture = false;
let currentTrack = "";
const comboSound = { url: $("combo-sound").src };
let effects;
let activeSound;

async function loadEffect(sound) {
  try {
    const response = await fetch(sound.url);
    if (!response.ok) throw new Error(response.statusText);
    sound.buffer = await effects.decodeAudioData(await response.arrayBuffer());
  } catch {
    sound.audio = new Audio(sound.url);
  }
}

// Unlock audio on a user gesture before the first wall arrives.
function enableEffects() {
  if (records.musicMuted) return;
  if (!effects && !comboSound.audio) {
    try {
      effects = new AudioContext({ latencyHint: "interactive" });
    } catch {
      // Older browsers can still play the clips as ordinary audio.
    }
    if (effects && location.protocol !== "file:") loadEffect(comboSound);
    else comboSound.audio = new Audio(comboSound.url);
  }
  if (effects && effects.state !== "running") effects.resume().catch(() => {});
}

function stopCombo() {
  activeSound?.stop();
  activeSound = null;
  comboSound.audio?.pause();
}

function playCombo() {
  if (records.musicMuted || document.hidden || mode !== "running") return;
  const sound = comboSound;
  stopCombo();
  if (sound.buffer && effects.state === "running") {
    const source = effects.createBufferSource();
    source.buffer = sound.buffer;
    source.connect(effects.destination);
    source.onended = () => {
      if (activeSound === source) activeSound = null;
    };
    activeSound = source;
    source.start();
  } else {
    sound.audio ??= new Audio(sound.url);
    sound.audio.currentTime = 0;
    sound.audio.play().catch(() => {});
  }
}

function syncMusic() {
  const enabled = !records.musicMuted;
  if (records.musicMuted || document.hidden || mode !== "running") stopCombo();
  const active = enabled && !waitingForGesture;
  musicToggle.setAttribute("aria-pressed", String(active));
  musicToggle.toggleAttribute("data-waiting", waitingForGesture);
  musicToggle.title = waitingForGesture ? "點一下播放音樂" : active ? "關閉音樂和音效" : "開啟音樂和音效";
  if (!enabled || waitingForGesture || document.hidden || mode === "paused") {
    music.pause();
    return;
  }

  const track = mode === "running" ? "flowerbed-fields" : "happy-adventure";
  if (currentTrack !== track) {
    currentTrack = track;
    music.src = $(track).src;
    music.playbackRate = 1;
  }
  if (music.paused) {
    music.play().catch(error => {
      if (error.name === "AbortError" || currentTrack !== track || records.musicMuted) return;
      // Autoplay restrictions don't change the player's sound preference.
      waitingForGesture = true;
      syncMusic();
    });
  }
}

function enableMusic(event) {
  if (musicToggle.contains(event.target)) return;
  enableEffects();
  if (!waitingForGesture && !music.paused) return;
  waitingForGesture = false;
  syncMusic();
}

document.addEventListener("pointerup", enableMusic, { capture: true });
document.addEventListener("click", enableMusic, { capture: true });
document.addEventListener("keydown", enableMusic, { capture: true });
musicToggle.addEventListener("click", () => {
  records.musicMuted = !waitingForGesture && !records.musicMuted;
  waitingForGesture = false;
  enableEffects();
  persist();
  syncMusic();
});

// Run state and score display
function newRun() {
  return {
    distance: 0,
    stride: 0,
    elapsed: 0,
    slideTime: 0,
    bonus: 0,
    combo: 0,
    bestCombo: 0,
    comboAt: 0,
    hp: 3,
    armor: false,
    fever: 0,
    guard: 0,
    lift: 0,
    verticalSpeed: 0,
    jumpBuffer: 0,
    nextBrick: 340,
    lastWallEnd: -Infinity,
    level: 0,
    speedBoost: 0,
    movingWallDue: false,
    nextChallenge: 75,
    pattern: 0,
    nextItem: 344,
    itemIndex: 0,
    objects: [],
    nextVending: playerX + vendingInterval,
    headphonesDue: null,
    sparks: [],
    notices: [],
    registered: false,
  };
}

function score() {
  return Math.max(0, Math.floor(game.distance / 10) + game.bonus);
}

const format = (value) => value.toLocaleString("zh-TW");
const range = (min, max) => min + Math.random() * (max - min);

function updateHud() {
  const hearts = "♥".repeat(game.hp) + "♡".repeat(3 - game.hp);
  $("hearts").textContent = hearts;
  $("hearts").setAttribute("aria-label", game.hp + " 格生命");

  $("fever").hidden = game.fever <= 0;
  $("fever-time").textContent = Math.ceil(game.fever) + "s";
  $("score").textContent = format(score());
  $("best").textContent = format(records.best);
}

function feedback(message) {
  $("feedback").textContent = message;
  game.noticeUntil = game.elapsed + 1.5;
}

// Screens and navigation
function show(next, focus = true) {
  mode = next;
  syncMusic();
  for (const panel of ["paused", "result", "ranking"]) $(panel).hidden = panel !== next;
  const fromCover = next === "ranking" && returnFromRanks === "menu";
  document.body.dataset.mode = fromCover ? "menu" : next;
  document.body.classList.toggle("cover-ranking", fromCover);
  if (next === "menu" || (next === "ranking" && returnFromRanks === "menu")) {
    stage.style.filter = "none";
  } else {
    updateColor();
  }
  $("overlay").hidden = next === "running" || next === "menu";
  $("start").hidden = next !== "menu" && !fromCover;
  $("feedback").hidden = next === "menu";
  $("duck").disabled = next !== "running";
  $("show-ranks").disabled = next === "ranking";
  heldDown = false;
  $("pause").disabled = next !== "running" && next !== "paused";
  $("pause").textContent = next === "paused" ? "繼續" : "暫停";
  $("jump").disabled = next !== "running";
  if (focus && next !== "running") {
    const targets = {
      menu: "start",
      paused: "resume",
      result: "result-board",
      ranking: "close-ranks",
    };
    $(targets[next]).focus({ preventScroll: true });
  }
}

function askPlayer() {
  if ($("start").disabled) return;
  if ($("start").dataset.failed) return location.reload();
  $("player-name").value = records.name;
  $("player-class").value = records.room;
  $("player-note").hidden = storageAvailable;
  setNote("start-status", "");
  $("player-dialog").showModal();
  $(!records.name ? "player-name" : !records.room ? "player-class" : "confirm-player").focus();
}

$("cancel-player").onclick = () => $("player-dialog").close();
$("player-dialog").addEventListener("cancel", (event) => {
  if ($("confirm-player").disabled) event.preventDefault();
});
$("player-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if ($("confirm-player").disabled) return;
  for (const id of ["player-name", "player-class"]) {
    const input = $(id);
    input.value = input.value.trim();
    if (!input.reportValidity()) return;
  }
  const name = $("player-name").value;
  const room = $("player-class").value;
  let runId;
  if (sharedRank) {
    $("confirm-player").disabled = $("cancel-player").disabled = true;
    setNote("start-status", "正在建立這一局…");
    try {
      runId = (await rankRequest("/runs", { name, room })).id;
    } catch (error) {
      setNote("start-status", error.status ? error.message : "連線失敗，請再試一次。");
      return;
    } finally {
      $("confirm-player").disabled = $("cancel-player").disabled = false;
    }
  }
  records.name = name;
  records.room = room;
  persist();
  $("player-dialog").close();
  startRun(runId);
});

function startRun(runId) {
  game = newRun();
  game.runId = runId;
  confetti = [];
  updateHud();
  feedback("跨越矮牆，側滑穿過懸空牆");
  show("running");
  $("jump").focus({ preventScroll: true, focusVisible: false });
}

function pauseRun() {
  if (mode === "running") {
    feedback("已暫停");
    show("paused");
  } else if (mode === "paused") {
    feedback("跑酷中");
    show("running");
    $("jump").focus({ preventScroll: true });
  }
}

function endRun() {
  if (mode !== "running" || game.registered) return;
  game.registered = true;
  const entry = {
    id: game.runId ?? globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random(),
    name: records.name,
    room: records.room,
    score: score(),
  };
  game.entry = entry;
  records.lastRun = entry;
  records.best = Math.max(records.best, entry.score);
  records.ranks = topScores([...records.ranks, entry]);
  persist();
  updateHud();
  $("final-score").textContent = format(entry.score);
  $("best-combo").textContent = game.bestCombo ? " · 最長 " + game.bestCombo + " 連擊" : "";
  feedback("跑酷結束");
  setNote("submit-status", "");
  $("resubmit").hidden = true;
  show("result");
  if (sharedRank) submitResult();
}

function submitResult() {
  if (game.entry && !game.submission) game.submission = saveResult(game);
}

async function saveResult(run) {
  $("resubmit").hidden = true;
  $("result-board").disabled = true;
  setNote("submit-status", "正在送出成績…");
  try {
    await rankRequest("/scores", { id: run.runId, score: run.entry.score });
    run.submitFailed = false;
    if (game === run) setNote("submit-status", "成績已登錄。");
  } catch (error) {
    run.submitFailed = true;
    if (game === run) {
      setNote("submit-status", error.status ? error.message : "未能確認送出結果，可重送這一局。");
      $("resubmit").hidden = [400, 404, 409].includes(error.status);
    }
  } finally {
    run.submission = null;
    if (game === run) $("result-board").disabled = false;
  }
}
$("resubmit").addEventListener("click", submitResult);

let rankView = 0;
async function showRanks(entry = mode === "result" ? game.entry : null) {
  if (mode === "running") pauseRun();
  returnFromRanks = mode;
  $("rank-retry").hidden = mode !== "result";
  show("ranking");
  const view = ++rankView;
  const rows = $("rank-rows");
  rows.replaceChildren();
  let ranks = records.ranks;
  if (sharedRank) {
    $("share-ranks").disabled = true;
    setNote("ranks-note", "正在讀取排行榜…");
    try {
      // The toolbar can open the board while the result is still being saved.
      if (entry && game.submission) await game.submission;
      ranks = await rankRequest("/rank");
    } catch {
      if (view === rankView && mode === "ranking") setNote("ranks-note", "讀取失敗，請返回後再試一次。");
      return;
    }
    if (view !== rankView || mode !== "ranking") return;
  }
  $("share-ranks").disabled = false;
  ranks.forEach((rank, index) => {
    const row = rows.insertRow();
    if (rank.id === entry?.id) row.classList.add("new-entry");
    for (const value of [index + 1, rank.name, rank.room || "—", rank.score]) {
      row.insertCell().textContent = typeof value === "number" ? format(value) : value;
    }
  });
  if (ranks.length === 0) {
    const cell = rows.insertRow().insertCell();
    cell.colSpan = 4;
    cell.className = "empty";
    cell.textContent = "先跑一局，就能登錄成績。";
  }
  const place = entry ? ranks.findIndex((rank) => rank.id === entry.id) + 1 : 0;
  const result =
    returnFromRanks === "menu"
      ? records.best
        ? "這台裝置的最高分是 " + format(records.best) + " 分！"
        : ""
      : "我本局跑了 " +
        format(score()) +
        " 分" +
        (place ? "，排行榜第 " + place + " 名！" : "！");
  $("share-ranks").dataset.message = "《進擊！葉雨彤 2 號》" + result + "一起來挑戰校園跑酷吧！";
  setNote("ranks-note", sharedRank ? "同班同名只列最高分。" :
    storageAvailable ? "" : "瀏覽器儲存不可用，成績僅保留在此頁面。");
  const list = document.querySelector(".ranking-scroll");
  list.scrollTop = 0;
  const selected = rows.querySelector(".new-entry");
  if (selected) list.scrollTop = Math.max(0, selected.offsetTop - list.clientHeight / 2);
  if (place && !reduceMotion) {
    confetti = Array.from({ length: 70 }, (_, i) => ({
      x: i % 2 ? 12 : width - 12,
      y: range(65, 122),
      vx: range(35, 128) * (i % 2 ? 1 : -1),
      vy: range(-115, -40),
      life: range(0.65, 1.55),
      color: ["#ff3e79", "#ffd12d", "#38aeff", "#9659ff"][i % 4],
    }));
  }
}

function closeRanks() {
  confetti = [];
  if (returnFromRanks === "result" && game.registered && !game.submitFailed && !game.submission) {
    game = newRun();
    updateHud();
    show("menu");
  } else {
    show(returnFromRanks);
  }
}

// Keyboard and touch controls
function requestJump() {
  if (mode === "running" && !crouching()) game.jumpBuffer = 0.11;
}

function crouching() {
  return heldDown && game.slideTime < 1 && game.lift === 0;
}

function beginSlide() {
  if (heldDown || mode !== "running") return;
  heldDown = true;
  game.slideTime = 0;
  game.jumpBuffer = 0;
}

$("duck").addEventListener("pointerdown", (event) => {
  $("duck").setPointerCapture(event.pointerId);
  beginSlide();
});
for (const eventName of ["lostpointercapture", "pointercancel", "pointerup"]) {
  $("duck").addEventListener(eventName, () => {
    heldDown = false;
  });
}
window.addEventListener("keyup", (event) => {
  if (event.code === "ArrowDown") heldDown = false;
});
window.addEventListener("blur", () => {
  heldDown = false;
});
$("start").addEventListener("click", askPlayer);
$("home").addEventListener("click", () => {
  game = newRun();
  updateHud();
  show("menu");
});
$("help-button").addEventListener("click", () => {
  if (mode === "running") pauseRun();
  $("policies").showModal();
});
$("retry").addEventListener("click", askPlayer);
$("rank-retry").addEventListener("click", askPlayer);
$("pause").addEventListener("click", pauseRun);
$("resume").addEventListener("click", pauseRun);
$("jump").addEventListener("click", requestJump);
canvas.addEventListener("pointerdown", requestJump);
$("show-ranks").addEventListener("click", () => {
  if (mode === "ranking") closeRanks();
  else showRanks();
});
function showShareDialog(title, message) {
  $("share-title").textContent = title;
  $("share-text").value = message;
  $("copy-status").textContent = "複製後，就能貼到 LINE 或其他聊天視窗。";
  $("share-dialog").showModal();
}
$("invite").addEventListener("click", () => {
  showShareDialog("找朋友一起玩", "一起玩《進擊！葉雨彤 2 號》，看看誰能跑得更遠！\nhttps://yutong.wkzlife.com/");
});
$("share-ranks").addEventListener("click", () => {
  const text = $("share-ranks").dataset.message;
  const link = /^https?:$/.test(location.protocol)
    ? "\n" + location.origin + location.pathname
    : "";
  showShareDialog("分享成績", text.replace("》", "》\n").replace("！一起", "！\n一起") + link);
});
$("copy-share").addEventListener("click", async () => {
  const field = $("share-text");
  try {
    await navigator.clipboard.writeText(field.value);
    $("copy-status").textContent = "已複製，可以貼上了！";
  } catch {
    field.focus();
    field.select();
    field.setSelectionRange(0, field.value.length);
    $("copy-status").textContent = "請長按選取的文字複製，或按 Ctrl+C／⌘C。";
  }
});
$("close-ranks").addEventListener("click", closeRanks);
$("result-board").addEventListener("click", () => showRanks());

window.addEventListener("keydown", (event) => {
  if ($("player-dialog").open || $("policies").open || $("share-dialog").open) return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLInputElement)
    return;
  if (event.code === "ArrowDown" && mode === "running") {
    event.preventDefault();
    if (!event.repeat) beginSlide();
    return;
  }
  if (event.code === "KeyP" || event.code === "Escape") {
    if (event.repeat) return;
    if (mode === "ranking" && event.code === "Escape") closeRanks();
    else if (mode === "running" || mode === "paused") pauseRun();
    return;
  }
  if (event.code !== "Space" && event.code !== "ArrowUp") return;
  if (event.code === "Space" && event.target instanceof HTMLButtonElement && mode !== "running")
    return;
  if (mode === "running" || mode === "menu" || mode === "paused") {
    event.preventDefault();
    if (event.repeat) return;
    if (mode === "menu") askPlayer();
    else if (mode === "paused") pauseRun();
    else requestJump();
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && mode === "running") pauseRun();
  else syncMusic();
});

// Obstacle placement and pickup spacing
function chooseItem() {
  if (game.itemIndex++ === 0) return "white";
  const roll = Math.random();
  if (roll < 0.04) {
    if (
      game.fever ||
      game.headphonesDue !== null ||
      game.objects.some((item) => item.type === "headphones")
    )
      return "white";
    return "headphones";
  }
  if (roll < 0.09) {
    if (game.armor || game.objects.some((item) => item.type === "uniform")) return "white";
    return "uniform";
  }
  return roll < 0.29 ? "black" : "white";
}

// Reserve a clear stretch of road around each fixed pickup.
function vendingOffset(x) {
  const index = Math.max(1, Math.round((x - playerX) / vendingInterval));
  return x - (playerX + index * vendingInterval);
}

function addHeadphones(x) {
  const blocked = game.objects.find((item) => item.hanging && Math.abs(x - item.x) < 65);
  if (blocked) x = blocked.x - 66;
  game.objects.push({ type: "headphones", x, y: ground - 82, w: 24, h: 18 });
}

function spawn() {
  const edge = game.distance + width + 12;
  const difficulty = Math.min(1, game.elapsed / 80);
  // Each milestone increases pressure, with smaller steps near the jump timing limit.
  const pressure = game.level / (game.level + 2);
  while (game.nextVending <= edge) {
    game.objects.push({ type: "vending", x: game.nextVending, y: ground - 39, w: 22, h: 39 });
    game.nextVending += vendingInterval;
  }
  // Plan the next wall before placing airborne pickups near the screen edge.
  while (game.nextBrick <= edge + 90) {
    const offset = vendingOffset(game.nextBrick);
    if (Math.abs(offset) < 115) {
      game.nextBrick += 116 - offset;
      continue;
    }
    if (!game.movingWallDue && game.elapsed >= game.nextChallenge) {
      const finalStage = game.level > 0 || game.elapsed >= 165;
      const paired = finalStage || game.elapsed >= 105;
      const topSpeed = maxSpeed * pace;
      // Alternate double jumps with a slide on either side of a high jump.
      const combo = finalStage ? game.pattern % 3 : 0;
      const separation = topSpeed * (combo ? 1.16 : finalStage ? 0.99 : 1.06);
      const secondOffset = vendingOffset(game.nextBrick + separation);
      if (paired && Math.abs(secondOffset) < 115) {
        game.nextBrick += 116 - secondOffset;
        continue;
      }
      const addWall = (w, h, hanging = false) => {
        game.lastWallEnd = game.nextBrick + w;
        game.objects.push({
          type: "brick",
          x: game.nextBrick,
          y: ground - h - (hanging ? 38 : 0),
          w,
          h,
          hanging,
          challenge: true,
        });
      };
      if (combo === 1) addWall(36, 20, true);
      else addWall(finalStage ? 42 : paired ? 38 : 34, finalStage ? 51 : paired ? 49 : 46);
      if (paired) {
        // A full jump takes 0.85 s, leaving a short landing window before takeoff.
        game.nextBrick += separation;
        if (combo === 2) addWall(36, 20, true);
        else addWall(finalStage ? 34 : 26, finalStage ? 46 : 40);
      }
      if (finalStage) game.pattern++;
      game.nextBrick += topSpeed * 1.32;
      game.nextChallenge = game.elapsed + (finalStage ? 6 - pressure * 3 : 8);
      continue;
    }
    const levels = game.elapsed < 12 ? [16] : game.elapsed < 34 ? [16, 27] : [16, 27, 40];
    const hanging = !game.movingWallDue && game.elapsed > 9 && Math.random() < 0.25;
    const moving = game.movingWallDue || (!hanging && game.level > 0 && Math.random() < 0.12 + pressure * 0.4);
    // Introduce horizontal walls at 10,000, then choose one axis per moving wall.
    const horizontal = moving && game.level >= 2 &&
      ((game.level === 2 && game.movingWallDue) || Math.random() < 0.5);
    game.movingWallDue = false;
    const h = moving ? 16 : hanging ? 20 : levels[Math.floor(Math.random() * levels.length)];
    const w = moving || h === 40 ? 24 : range(19, 30);
    const travel = horizontal ? wallTravel : 0;
    const arrivalSpeed = speedAt(game.elapsed + 4);
    const gap = movingWallGapSeconds * arrivalSpeed * pace * (1 + game.speedBoost);
    if (moving) {
      // Reserve the whole horizontal swing, including when both walls move.
      game.nextBrick = Math.max(game.nextBrick, game.lastWallEnd + gap + travel);
      const shiftedOffset = vendingOffset(game.nextBrick);
      if (Math.abs(shiftedOffset) < 115 + travel) game.nextBrick += 116 + travel - shiftedOffset;
    }
    game.objects.push({
      type: "brick",
      x: game.nextBrick,
      y: ground - h - (hanging ? 38 : 0),
      w,
      h,
      hanging,
      liftRate: moving && !horizontal ? 3 + pressure * 3 : 0,
      travel,
    });
    game.lastWallEnd = game.nextBrick + w + travel;
    const spacing = range(1.76, 1.98) - difficulty * 0.5 - pressure * 0.14;
    game.nextBrick = moving ? game.lastWallEnd + gap : game.nextBrick + arrivalSpeed * spacing;
  }
  if (game.headphonesDue !== null && game.elapsed >= game.headphonesDue) {
    addHeadphones(game.distance + width - 2);
    game.headphonesDue = null;
    game.nextItem = Math.max(game.nextItem, edge + 72);
  }
  while (game.nextItem <= edge) {
    // Leave an open lane for the pair due to enter after FEVER.
    if (game.headphonesDue !== null && game.headphonesDue - game.elapsed < 0.42) break;
    let type = chooseItem();
    if (type === "headphones") {
      addHeadphones(game.nextItem);
      game.nextItem += range(102, 195);
      continue;
    }
    const air = type === "white" || type === "black";
    const size = 22;
    const y = air ? ground - range(73, 89) : ground - size;
    const conflicts = game.objects.find(
      (item) =>
        item.type === "brick" &&
        game.nextItem + 38 > item.x - (item.travel || 0) &&
        game.nextItem < item.x + item.w + 8 + (item.travel || 0),
    );
    if (conflicts && (!air || conflicts.hanging)) {
      game.nextItem = conflicts.x + conflicts.w + (conflicts.travel || 0) + 12;
    }
    if (
      type === "black" &&
      game.objects.some(
        (item) =>
          item.type === "brick" &&
          !item.hanging &&
          game.nextItem > item.x - 85 - (item.travel || 0) &&
          game.nextItem < item.x + item.w + 65 + (item.travel || 0),
      )
    )
      type = "white";
    if (!air && Math.abs(vendingOffset(game.nextItem)) < 48) {
      game.nextItem += range(102, 195);
      continue;
    }
    game.objects.push({ type, x: game.nextItem, y, w: 22, h: size });
    game.nextItem += range(102, 195);
  }
}

function burst(x, y, amount) {
  if (reduceMotion) return;
  for (let i = 0; i < amount; i++) {
    game.sparks.push({
      x,
      y,
      vx: range(-82, 75),
      vy: range(-100, -18),
      life: range(0.15, 0.38),
      color: i % 2 ? "#6e7cd7" : paper,
    });
  }
}

function showScoreNotice(text) {
  const active = new Set(game.notices.map((notice) => notice.lane));
  let lane = 0;
  while (active.has(lane)) lane++;
  game.notices.push({ text, lane, start: game.elapsed });
}

function awardPoints(amount) {
  amount = Math.max(-score(), amount);
  game.bonus += amount;
  showScoreNotice(amount > 0 ? "+" + amount : amount < 0 ? "−" + Math.abs(amount) : "0");
  return amount;
}

function collectWhiteBubble() {
  awardPoints(50);
  feedback("白色氣泡 +50");
  game.combo++;
  game.comboAt = game.elapsed;
  game.bestCombo = Math.max(game.bestCombo, game.combo);
  if (game.combo % 3 !== 0) return;
  const bonus = Math.min(200, 50 + 50 * (game.combo / 3));
  awardPoints(bonus);
  feedback(game.combo + " 連擊！+" + bonus);
  burst(playerX, ground - game.lift - 16, 10);
}

function collide(item, x, y) {
  if (item.used) return;
  item.used = true;
  if (!game.fever && (item.type === "brick" || item.type === "black")) game.combo = 0;
  switch (item.type) {
    case "brick":
      if (game.fever > 0) {
        awardPoints(100);
        feedback("撞碎磚塊 +100");
        burst(x, y, 13);
      } else if (game.guard > 0) {
        burst(x, y, 8);
      } else {
        game.guard = 0.83;
        if (game.armor) {
          game.armor = false;
          feedback("護甲抵擋了一次碰撞");
        } else {
          game.hp--;
          feedback("碰到磚塊 −1 格生命");
        }
        burst(x, y, 8);
      }
      break;
    case "white":
      collectWhiteBubble();
      break;
    case "black":
      if (game.fever > 0) {
        showScoreNotice("免疫");
        feedback("FEVER 免疫黑色氣泡");
      } else {
        const deducted = -awardPoints(-50);
        feedback("黑色氣泡扣 " + deducted + " 分");
      }
      break;
    case "headphones":
      game.fever = 8;
      feedback("FEVER！速度加倍");
      break;
    case "uniform":
      feedback(game.armor ? "已持有護甲" : "星星護體，可擋一次碰撞");
      game.armor = true;
      break;
    case "vending":
      feedback(game.hp === 3 ? "生命已滿" : "販賣機 +1 格生命");
      game.hp = Math.min(3, game.hp + 1);
      break;
  }
}

function itemX(item) {
  const x = item.x - game.distance;
  if (!item.travel) return x;
  // Narrow the swing near the runner to preserve landing space between walls.
  const approach = Math.max(0, Math.min(1, (x - playerX - 40) / 100));
  const amplitude = 8 + (item.travel - 8) * approach;
  return x + amplitude * Math.sin(game.elapsed * 10 + item.x * 0.04);
}

function itemY(item) {
  if (item.liftRate) {
    if (item.passY !== undefined) return item.passY;
    // Leave room above the full running sprite, including its stride.
    const wave = Math.sin(game.elapsed * item.liftRate + item.x * 0.08);
    return item.y - Math.min(56, 36 * (1 + wave));
  }
  if (item.type === "headphones") {
    return item.y + Math.sin(game.elapsed * pace * 3.4 + item.x * 0.08) * 11;
  }
  if (item.type === "white" || item.type === "black") {
    return item.y + Math.sin(game.elapsed * pace * 5 + item.x * 0.08) * 5;
  }
  return item.y;
}

function moveParticles(particles, dt) {
  for (const part of particles) {
    part.life -= dt;
    part.x += part.vx * dt;
    part.y += part.vy * dt;
    part.vy += 150 * dt;
  }
  return particles.filter((part) => part.life > 0);
}

// Fixed-step simulation
function step(dt) {
  game.elapsed += dt;
  while (game.notices.length && game.elapsed - game.notices[0].start >= 1) {
    game.notices.shift();
  }
  if (game.elapsed > game.noticeUntil) {
    $("feedback").textContent =
      game.fever > 0
        ? "FEVER 無敵暴衝"
        : game.elapsed < 9
          ? "跳過城牆，收集白氣泡"
          : "遇到懸空牆，按住 ↓ 滑行";
  }
  game.guard = Math.max(0, game.guard - dt);
  if (game.fever > 0) {
    game.fever = Math.max(0, game.fever - dt);
    if (game.fever === 0) {
      game.headphonesDue = game.elapsed + 0.48;
      game.guard = Math.max(game.guard, 0.85);
      feedback("FEVER 結束，短暫保護中");
    }
  }
  const speed = speedAt(game.elapsed) * (game.fever > 0 ? 2 : 1);
  // Ramp up over several strides. Keep jump range and timed abilities unchanged.
  const speedTier = Math.floor(game.level * pointsPerLevel / pointsPerSpeedUp);
  const targetBoost = 0.25 * speedTier / (speedTier + 4);
  game.speedBoost = Math.min(targetBoost, game.speedBoost + dt * 0.04);
  const motionDt = dt * pace * (1 + game.speedBoost);
  game.distance += speed * motionDt;
  if (!heldDown) game.slideTime = 0;
  if (crouching()) {
    game.slideTime += dt;
    if (game.slideTime >= 1 - 1e-9) game.slideTime = 1;
  }
  if (!crouching() && game.lift === 0) {
    game.stride = (game.stride + Math.min(speed / 52, 2.8) * motionDt) % 1;
  }
  if (game.jumpBuffer > 0 && game.lift === 0 && !crouching()) {
    game.verticalSpeed = jumpSpeed;
    game.lift = 0.01;
    game.jumpBuffer = 0;
  }
  game.jumpBuffer = Math.max(0, game.jumpBuffer - dt);
  if (game.lift > 0) {
    game.lift += game.verticalSpeed * motionDt;
    game.verticalSpeed -= gravity * motionDt;
    if (game.lift <= 0) {
      game.lift = 0;
      game.stride = 0;
      game.verticalSpeed = 0;
    }
  }
  spawn();
  const feet = ground - game.lift;
  const head = feet - (crouching() ? slideHeight : 39);
  for (const item of game.objects) {
    const x = itemX(item);
    const y = itemY(item);
    if (x >= playerX + 9 || x + item.w <= playerX - 7) continue;
    if (item.liftRate && (y + item.h <= head || y >= feet - 1)) {
      // Keep a clear path while running underneath or jumping over the wall.
      item.passY = y;
    }
    if (y < feet - 1 && y + item.h > head) {
      collide(item, x + item.w / 2, y + item.h / 2);
      if (game.hp === 0) {
        endRun();
        break;
      }
    }
  }
  // Keep the harder patterns for this run even if a black bubble costs points.
  const nextLevelScore = (game.level + 1) * pointsPerLevel;
  if (score() >= nextLevelScore && game.hp > 0) {
    game.level++;
    game.movingWallDue = true;
    let tip = "難度提升";
    if (game.level === 1) tip = "升降牆抬高時可以直接跑過";
    else if (game.level === 2) tip = "跑速提升，注意左右移動的牆";
    else if (nextLevelScore % pointsPerSpeedUp === 0) tip = "難度與跑速提升";
    feedback(format(nextLevelScore) + " 分！" + tip);
  }
  game.objects = game.objects.filter((item) => !item.used && itemX(item) + item.w >= 0);
  game.sparks = moveParticles(game.sparks, dt);
}

// Regions in the supplied 1672 × 941 concept sheet, in original pixels.
const art = $("art");
const regions = {
  white: [339, 151, 70, 61],
  black: [864, 99, 71, 62],
  headphones: [752, 164, 61, 46],
  uniform: [891, 226, 71, 55],
  vending: [1106, 207, 87, 139],
  party: [666, 788, 70, 46],
  low: [385, 308, 81, 37],
  medium: [524, 277, 82, 68],
  high: [762, 249, 78, 96],
  cloud: [54, 117, 136, 46],
  tree: [48, 205, 106, 91],
  crown: [1432, 528, 61, 41],
};
const sprites = {};

// Clear only light pixels connected to the perimeter, keeping the white uniform and face.
function cutout([left, top, w, h], threshold) {
  const tile = document.createElement("canvas");
  tile.width = w;
  tile.height = h;
  const brush = tile.getContext("2d");
  brush.drawImage(art, left, top, w, h, 0, 0, w, h);
  const pixels = brush.getImageData(0, 0, w, h);
  const stack = [];
  function visit(i) {
    if (pixels.data[i * 4 + 3] && pixels.data[i * 4] > threshold) {
      pixels.data[i * 4 + 3] = 0;
      stack.push(i);
    }
  }
  for (let x = 0; x < w; x++) {
    visit(x);
    visit((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    visit(y * w);
    visit(y * w + w - 1);
  }
  while (stack.length) {
    const i = stack.pop();
    if (i % w) visit(i - 1);
    if (i % w < w - 1) visit(i + 1);
    visit(i - w);
    visit(i + w);
  }
  brush.putImageData(pixels, 0, 0);
  return tile;
}

function prepareArt() {
  for (const [name, box] of Object.entries(regions)) {
    sprites[name] = cutout(box, ["tree", "cloud"].includes(name) ? 238 : 132);
  }
  colorCampus();
  const tree = sprites.tree.getContext("2d");
  tree.clearRect(0, 60, 22, 31);
  tree.clearRect(22, 79, 17, 12);
  document.querySelector(".crown").style.backgroundImage = "url(" + sprites.crown.toDataURL() + ")";
  for (const icon of document.querySelectorAll("[data-icon]")) {
    const tile = sprites[icon.dataset.icon];
    icon.width = 120;
    icon.height = 100;
    const scale = Math.min(120 / tile.width, 100 / tile.height);
    const w = tile.width * scale;
    const h = tile.height * scale;
    icon.getContext("2d").drawImage(tile, (120 - w) / 2, (100 - h) / 2, w, h);
  }
  requestAnimationFrame(frame);
}

// Map the original sprite tones once at load time.
function tint(tile, stops) {
  const pen = tile.getContext("2d");
  const pixels = pen.getImageData(0, 0, tile.width, tile.height);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const color = stops.find(([limit]) => data[i] <= limit)[1];
    data[i] = color >> 16;
    data[i + 1] = (color >> 8) & 255;
    data[i + 2] = color & 255;
  }
  pen.putImageData(pixels, 0, 0);
}

function colorCampus() {
  const wall = [
    [85, 0x142455],
    [155, 0x47599f],
    [187, 0x748ad0],
    [218, 0xabbaf7],
    [255, 0xedf4ff],
  ];
  for (const name of ["low", "medium", "high"]) tint(sprites[name], wall);
  tint(sprites.tree, [
    [165, 0x187d67],
    [185, 0x23a96d],
    [202, 0x61c955],
    [218, 0xace54e],
    [255, 0xeaff85],
  ]);
  tint(sprites.cloud, [
    [186, 0x9be1ff],
    [255, 0xffffff],
  ]);
  tint(sprites.vending, [
    [80, 0x20285b],
    [150, 0xe43570],
    [190, 0x45c5fb],
    [238, 0xff86af],
    [255, 0xffe9f3],
  ]);
  tint(sprites.uniform, [
    [80, 0x172253],
    [180, 0x2d99ec],
    [255, 0xf4faff],
  ]);
  tint(sprites.headphones, [
    [85, 0x23183f],
    [175, 0xf74292],
    [255, 0xffa2dd],
  ]);
  tint(sprites.crown, [
    [120, 0x6a3914],
    [255, 0xffcd34],
  ]);
  tint(sprites.party, [
    [95, 0x23306b],
    [190, 0xff4594],
    [255, 0xffda39],
  ]);
}

// Campus scenery
function drawSchool(ctx) {
  ctx.fillStyle = "#ffe6ce";
  ctx.fillRect(145, 59, 190, 52);
  ctx.fillRect(177, 48, 126, 63);
  for (const [x, y, w] of [
    [144, 58, 192],
    [176, 47, 128],
  ]) {
    ctx.fillStyle = "#da9f9b";
    ctx.fillRect(x, y, w, 3);
    ctx.fillStyle = "#fff5de";
    ctx.fillRect(x, y + 3, w, 2);
    ctx.fillStyle = "#efb6a5";
    for (const column of [x + 2, x + w - 4]) ctx.fillRect(column, y + 5, 2, 106 - y);
  }
  for (let x = 153; x < 330; x += 13) {
    for (let y = 69; y < 111; y += 16) {
      ctx.fillStyle = "#469be0";
      ctx.fillRect(x, y, 8, 9);
      ctx.fillStyle = "#78dafa";
      ctx.fillRect(x, y + 5, 8, 4);
      ctx.fillStyle = "#d6faff";
      ctx.fillRect(x + 3, y, 1, 9);
    }
  }
  ctx.fillStyle = "#faaf94";
  ctx.fillRect(216, 30, 48, 81);
  ctx.fillStyle = "#ffe4c4";
  ctx.fillRect(219, 31, 42, 80);
  ctx.fillStyle = "#9c7893";
  ctx.fillRect(214, 27, 52, 4);
  ctx.fillStyle = "#fff5d6";
  ctx.fillRect(214, 26, 52, 2);
  ctx.fillStyle = "#5375ad";
  ctx.fillRect(228, 81, 24, 30);
  ctx.fillRect(239, 9, 1.5, 17);
  ctx.fillStyle = "#ff355c";
  ctx.fillRect(240, 10, 9, 7);
  ctx.fillRect(249, 12, 7, 7);
  ctx.fillStyle = "#fff9ef";
  ctx.fillRect(239, 81, 2, 30);
  ctx.beginPath();
  ctx.arc(240, 46, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#915979";
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(240, 38);
  ctx.lineTo(240, 46);
  ctx.lineTo(246, 49);
  ctx.stroke();
  ctx.save();
  ctx.fillStyle = "#fffaf4";
  ctx.strokeStyle = "#c78978";
  ctx.lineWidth = 1.5;
  ctx.fillRect(202, 61, 76, 21);
  ctx.strokeRect(202, 61, 76, 21);
  ctx.font = '900 14px "Microsoft JhengHei", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#212240";
  ctx.fillText("龍岡國中", 240, 72);
  ctx.restore();
}

function background(ctx) {
  const sky = ctx.createLinearGradient(0, -skyExtra, 0, ground);
  sky.addColorStop(0, "#33b7ff");
  sky.addColorStop(1, "#d5faff");
  ctx.fillStyle = sky;
  ctx.fillRect(0, -skyExtra, width, baseHeight + skyExtra + roadExtra);
  for (let x = 20 - ((game.distance * 0.05) % 206); x < width; x += 206) {
    ctx.drawImage(sprites.cloud, x, 24 - skyExtra * 0.45, 48, 16);
    ctx.drawImage(sprites.cloud, x + 108, 8 - skyExtra * 0.8, 34, 11);
  }
  for (let x = -((game.distance * 0.06) % 94); x < width; x += 94) {
    ctx.drawImage(sprites.tree, x, 61, 56, 53);
    ctx.drawImage(sprites.tree, x + 52, 76, 43, 41);
  }
  ctx.fillStyle = "#d3f7ff48";
  ctx.fillRect(0, -skyExtra, width, ground + skyExtra);
  drawSchool(ctx);
  for (let x = -((game.distance * 0.09) % 58); x < width; x += 58) {
    ctx.drawImage(sprites.tree, x, 96, 35, 32);
    ctx.drawImage(sprites.tree, x + 26, 101, 38, 31);
  }
  for (let x = -((game.distance * 0.16) % 224); x < width; x += 224) {
    ctx.drawImage(sprites.tree, x, 83, 31, 29);
    ctx.drawImage(sprites.tree, x + 47, 87, 24, 24);
    ctx.drawImage(sprites.tree, x + 143, 85, 29, 27);
  }
  ctx.fillStyle = "#ffffff30";
  ctx.fillRect(0, -skyExtra, width, ground + skyExtra);
  ctx.fillStyle = "#25366b";
  ctx.fillRect(0, ground, width, 10 + roadExtra);
  for (let x = -(game.distance % 24); x < width; x += 24) {
    ctx.fillStyle = "#8496de";
    ctx.fillRect(x, ground + 1.5, 23, 8);
    ctx.fillStyle = "#dce8ff";
    ctx.fillRect(x, ground + 1.5, 23, 2);
    ctx.fillStyle = "#586bb5";
    ctx.fillRect(x, ground + 7, 23, 2);
    if (roadExtra > 1) {
      ctx.fillStyle = "#44579b";
      ctx.fillRect(x - 12, ground + 10, 23, roadExtra - 1);
      ctx.fillRect(x + 12, ground + 10, 23, roadExtra - 1);
    }
  }
}

// Stagger the glints so protection stays visible throughout the cycle.
const glints = [
  [-19, -35],
  [9, -47],
  [23, -17],
  [-20, -12],
];
function drawArmorStars(duck) {
  ctx.save();
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#af6300";
  ctx.fillStyle = "#ffea30";
  ctx.lineWidth = 1.6;
  for (const [index, [x, y]] of glints.entries()) {
    const wave = reduceMotion ? 0 : Math.sin(game.elapsed * 5 + (index * Math.PI) / 2);
    const size = 2.9 + 1.5 * wave;
    ctx.save();
    ctx.translate(duck && x < 0 ? x - 12 : x, (duck ? y * 0.69 : y) - wave);
    ctx.beginPath();
    for (let point = 0; point < 8; point++) {
      const angle = (point * Math.PI) / 4;
      const radius = point % 2 ? size * 0.38 : size;
      ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius * 1.16);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

// Pivot the original back hair inside its shaded area, behind the fixed head.
function drawPose(sheet, sx, sy, w, h, x, y, scale, sliding, jumping) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const paint = () => ctx.drawImage(sheet, sx, sy, w, h, 0, 0, w, h);
  if (!reduceMotion) {
    const rootX = sliding ? 258 : 139;
    const rootY = sliding ? 256 : 127;
    const bottom = sliding ? 441 : jumping ? 187 : 218;
    const phase = game.elapsed * pace * 7 + game.distance * 0.028;
    const sway = 0.059 * Math.sin(phase) + 0.015 * Math.sin(phase * 1.7);
    ctx.save();
    ctx.translate(rootX, rootY);
    ctx.rotate(sway);
    ctx.translate(-rootX, -rootY);
    ctx.beginPath();
    ctx.rect(0, 0, rootX + (sliding ? 38 : 16), bottom);
    ctx.clip();
    paint();
    ctx.restore();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.rect(0, 0, rootX, bottom);
    ctx.clip("evenodd");
  }
  paint();
  ctx.restore();
}

const runnerScale = 0.112;
// Balance the visible silhouette against all six running poses.
const slideScale = runnerScale * 0.48;
function drawSlide(powered) {
  const sheet = $("slide");
  const w = sheet.naturalWidth,
    h = sheet.naturalHeight / 2;
  if (!reduceMotion) {
    for (let i = 0; i < 6; i++) {
      const age = (game.distance * 0.042 + i / 6) % 1;
      ctx.fillStyle = "rgba(255,255,255," + (1 - age) + ")";
      ctx.fillRect(-22 - age * 21, -1 - age * (2 + (i % 3)), 2 + age * 4, 0.8);
    }
  }
  drawPose(
    sheet,
    0,
    powered ? h : 0,
    w,
    h,
    -610 * slideScale,
    -594 * slideScale,
    slideScale,
    true,
    false,
  );
}

// Contact and push-off use the planted shoe. Both flight poses share one arc.
const strideSupport = [11, 3, -8];
function drawRunner() {
  const duck = crouching();
  const powered = game.fever > 0;
  const jumping = game.lift > 0;
  ctx.save();
  ctx.translate(playerX, ground);
  ctx.fillStyle = "#16285844";
  ctx.beginPath();
  ctx.ellipse(0, 0, (duck ? 25 : 12) - game.lift * 0.09, 1.25, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(0, -game.lift);
  if (!reduceMotion && game.guard > 0 && !powered && Math.floor(game.elapsed * 10) % 2)
    ctx.globalAlpha = 0.62;
  if (powered) {
    ctx.fillStyle = "#fff5a4";
    for (let i = 1; i <= 5; i++) {
      ctx.fillRect(-65 + ((game.distance / 3 + i * 9) % 14), -i * (duck ? 4 : 8), 26, 1.5);
    }
    ctx.font = "bold 13px sans-serif";
    ctx.fillStyle = "#e51373";
    ctx.fillText("♫", 23, duck ? -22 : -35);
  }
  if (duck) {
    drawSlide(powered);
    if (game.armor) drawArmorStars(true);
    ctx.restore();
    return;
  }
  const frame = jumping ? 6 : reduceMotion ? 0 : Math.floor(game.stride * 6);
  const col = Math.round((frame % 4) * 443.5);
  const row = frame < 4 ? 0 : 444;
  const scale = runnerScale;
  const baseline = jumping ? 372 : 431;
  const left = -27;
  const top = -baseline * scale;
  ctx.save();
  if (!jumping) {
    const lean = ((powered ? 15 : 12) * Math.PI) / 180;
    // Rotate about the hips, compensating for the shoe's change in height.
    const phase = frame % 3;
    const offset = strideSupport[phase] * Math.sin(lean);
    ctx.translate(0, -16 * Math.cos(lean) - offset);
    ctx.rotate(lean);
    ctx.translate(0, 16);
  }
  drawPose(powered ? $("rush") : $("runner"), col, row, 443, 443, left, top, scale, false, jumping);
  ctx.restore();
  if (game.armor) drawArmorStars(duck);
  ctx.restore();
}

function drawCombo() {
  if (!game.combo) return;
  const age = game.elapsed - game.comboAt;
  const pulse = reduceMotion ? 1 : 1 + 0.15 * Math.max(0, 1 - age / 0.18) ** 2;
  const milestone = game.combo % 3 === 0;
  ctx.save();
  ctx.translate(32, 24 - skyExtra);
  ctx.scale(pulse, pulse);
  ctx.transform(1, 0, -0.18, 1, 0, 0);
  ctx.lineJoin = "round";
  ctx.textAlign = "center";

  const number = "×" + game.combo;
  const ink = "#163468";
  ctx.font = "1000 23px Arial, sans-serif";
  ctx.strokeStyle = "white";
  ctx.lineWidth = 5;
  ctx.strokeText(number, 0, 0, 48);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 3;
  ctx.strokeText(number, 0, 0, 48);
  const gold = ctx.createLinearGradient(0, -15, 0, 0);
  gold.addColorStop(0, "#fffbd1");
  gold.addColorStop(0.55, "#ffdf43");
  gold.addColorStop(1, "#ff940d");
  ctx.fillStyle = milestone ? gold : "#ffffff";
  ctx.fillText(number, 0, 0, 48);

  ctx.font = "1000 10px Arial, sans-serif";
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "white";
  ctx.strokeText("COMBO", 0, 11);
  ctx.fillStyle = ink;
  ctx.fillText("COMBO", 0, 11);
  ctx.restore();
}

function drawScoreNotice(notice) {
  const age = game.elapsed - notice.start;
  ctx.save();
  const x = playerX + 47 + Math.floor(notice.lane / 3) * 49;
  const y = 23 - skyExtra + (notice.lane % 3) * 32;
  ctx.translate(x, y - (reduceMotion ? 0 : age * 9));
  ctx.globalAlpha = Math.min(1, (1 - age) * 4);
  ctx.fillStyle = notice.text.startsWith("−")
    ? "#cc1644"
    : notice.text === "免疫"
      ? "#7131bc"
      : "#007954";
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(-22, -10, 44, 20, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "900 14px sans-serif";
  ctx.fillText(notice.text, 0, 1);
  ctx.restore();
}

// Only active gameplay advances elapsed time. Keep the cover in full color.
function updateColor() {
  const saturation = Math.min(1, game.elapsed / colorDuration);
  stage.style.filter = saturation >= 1 ? "none" : "saturate(" + saturation.toFixed(4) + ")";
}

function render() {
  if (mode === "menu") return;
  if (mode === "running") updateColor();
  background(ctx);
  for (const item of game.objects) {
    const x = itemX(item);
    const y = itemY(item);
    if (item.type === "brick") {
      const name = item.h < 23 ? "low" : item.h < 35 ? "medium" : "high";
      ctx.drawImage(sprites[name], x, y, item.w, item.h);
    } else {
      const tile = sprites[item.type];
      const h = Math.min(item.h, (item.w * tile.height) / tile.width);
      ctx.drawImage(tile, x, y + item.h - h, item.w, h);
    }
  }
  drawRunner();
  drawCombo();
  for (const notice of game.notices) drawScoreNotice(notice);
  for (const part of [...game.sparks, ...confetti]) {
    ctx.fillStyle = part.color;
    ctx.fillRect(part.x, part.y, 3, 3);
  }
}

// Frame loop and asset loading
function updateMusicTempo(dt) {
  if (music.paused || currentTrack !== "flowerbed-fields") return;
  const target = game.fever > 0 ? 1.12 : 1;
  const rate = music.playbackRate;
  if (rate === target) return;
  // Ease into and out of FEVER over 0.4 seconds without seeking or reloading.
  const change = dt * 0.3;
  music.playbackRate = rate < target ? Math.min(target, rate + change) : Math.max(target, rate - change);
}

let previousFrame;
let accumulator = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - (previousFrame ?? now)) / 1000);
  previousFrame = now;
  if (mode === "running") {
    const previousComboAt = game.comboAt;
    accumulator += dt;
    while (accumulator >= fixedStep && mode === "running") {
      step(fixedStep);
      accumulator -= fixedStep;
    }
    // Trigger one note and the visual accent on the first frame with the new count.
    if (game.combo && game.comboAt !== previousComboAt && mode === "running") {
      game.comboAt = game.elapsed;
      playCombo();
    }
    updateMusicTempo(dt);
    updateHud();
  } else {
    accumulator = 0;
    confetti = moveParticles(confetti, dt);
  }
  render();
  requestAnimationFrame(frame);
}

updateHud();
show("menu", false);
async function initializeGameArt() {
  const start = $("start");
  const images = [$("cover-image"), art, $("runner"), $("rush"), $("slide")];
  let ready = 0;
  try {
    await Promise.all(images.map(async image => {
      await image.decode();
      if (start.dataset.failed) return;
      const percent = Math.round(++ready / images.length * 100);
      start.style.setProperty("--loaded", percent + "%");
      start.textContent = "載入中 " + percent + "%";
    }));
    prepareArt();
    start.textContent = "開始遊戲";
  } catch (error) {
    console.error("Game art failed to load", error);
    start.dataset.failed = "true";
    start.textContent = "載入失敗，重試";
  }
  start.disabled = false;
}

initializeGameArt();
