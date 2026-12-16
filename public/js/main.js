"use strict";

(() => {
  const Runner = window.Runner;
  const $ = (id) => document.getElementById(id);
  const canvas = $("game");
  const stage = document.querySelector(".machine");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sharedRank = document.documentElement.dataset.rank === "shared";
  const format = (value) => value.toLocaleString("zh-TW");

  function setNote(id, message) {
    $(id).textContent = message;
    $(id).hidden = !message;
  }

  const { fixedStep, initialHp } = Runner.rules;
  const storage = Runner.storage();
  const { records, persist, topScores } = storage;
  const { newRun } = Runner.simulation({
    feedback, reduceMotion, format, setHint: text => { $("feedback").textContent = text; },
  });
  const state = { mode: "menu", returnFromRanks: "menu", game: newRun() };
  const { syncMusic, playCombo, updateMusicTempo } = Runner.audio({ $, state, storage });
  const { art, sprites, prepareArt } = Runner.sprites($);
  const { render, updateColor } = Runner.render({ $, state, stage, canvas, reduceMotion, sprites });
  const { rankRequest, submitResult, closeRanks, trackOvertakes } = Runner.rank({
    $, state, storage, sharedRank, setNote, format, reduceMotion, show, pauseRun, returnHome,
  });
  Runner.controls({ $, state, canvas, askPlayer, pauseRun, closeRanks, syncMusic, returnHome });

  function updateHud() {
    const hearts = "♥".repeat(state.game.hp) + "♡".repeat(initialHp - state.game.hp);
    $("hearts").textContent = hearts;
    $("hearts").setAttribute("aria-label", state.game.hp + " 格生命");

    $("fever").hidden = state.game.fever <= 0;
    $("fever-time").textContent = Math.ceil(state.game.fever) + "s";
    $("score").textContent = format(state.game.score());
    $("best").textContent = format(records.best);
  }

  function feedback(message) {
    $("feedback").textContent = message;
    state.game.noticeUntil = state.game.elapsed + 1.5;
  }

  // Screens and navigation
  function show(next, focus = true) {
    state.mode = next;
    syncMusic();
    for (const panel of ["paused", "result", "ranking"]) $(panel).hidden = panel !== next;
    const fromCover = next === "ranking" && state.returnFromRanks === "menu";
    document.body.dataset.mode = fromCover ? "menu" : next;
    document.body.classList.toggle("cover-ranking", fromCover);
    if (next === "menu" || next === "ranking") {
      stage.style.filter = "none";
    } else {
      updateColor();
    }
    $("overlay").hidden = next === "running" || next === "menu";
    $("start").hidden = next !== "menu" && !fromCover;
    $("feedback").hidden = next === "menu";
    $("duck").disabled = next !== "running";
    $("show-ranks").disabled = next === "ranking";
    state.game.heldDown = false;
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

  function returnHome() {
    state.game = newRun();
    updateHud();
    show("menu");
  }

  function askPlayer() {
    if ($("start").disabled) return;
    if ($("start").dataset.failed) return location.reload();
    $("player-name").value = records.name;
    $("player-class").value = records.room;
    setNote("player-note", storage.available ? "" : sharedRank
      ? "此瀏覽器無法保存本機紀錄。伺服器仍會儲存姓名、班級與成功送出的成績。"
      : "此瀏覽器無法儲存新資料。本次報到資訊與成績只會保留到重新整理或關閉頁面。");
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
      input.value = Runner.rules.normalizeProfileField(input.value);
      if (!input.reportValidity()) return;
      if (input.value.length > input.maxLength) {
        setNote("start-status", "姓名限 16 個字，班級限 10 個字。");
        input.focus();
        return;
      }
    }
    const name = $("player-name").value;
    const room = $("player-class").value;
    let run;
    if (sharedRank) {
      $("confirm-player").disabled = $("cancel-player").disabled = true;
      setNote("start-status", "正在建立這一局…");
      try {
        run = await rankRequest("/runs", { name, room });
      } catch (error) {
        setNote("start-status", error.status ? error.message : "連線失敗，請再試一次。");
        return;
      } finally {
        $("confirm-player").disabled = $("cancel-player").disabled = false;
      }
    } else {
      const opponents = records.ranks
        .filter(entry => entry.name !== name || entry.room !== room)
        .map(entry => entry.score).reverse();
      run = { opponents };
    }
    records.name = name;
    records.room = room;
    persist();
    $("player-dialog").close();
    startRun(run);
  });

  function startRun({ id, opponents = [] }) {
    state.game = newRun();
    state.game.runId = id;
    state.game.updateOvertakes = trackOvertakes(opponents);
    updateHud();
    feedback("所有牆都能跳過，懸空牆也能蹲著過");
    show("running");
    $("jump").focus({ preventScroll: true, focusVisible: false });
  }

  function pauseRun() {
    if (state.mode === "running") {
      feedback("已暫停");
      show("paused");
    } else if (state.mode === "paused") {
      feedback("跑酷中");
      show("running");
      $("jump").focus({ preventScroll: true });
    }
  }

  function endRun() {
    if (state.mode !== "running" || state.game.registered) return;
    state.game.registered = true;
    const entry = {
      id: state.game.runId ?? globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random(),
      name: records.name,
      room: records.room,
      score: state.game.score(),
    };
    state.game.entry = entry;
    records.lastRun = entry;
    records.best = Math.max(records.best, entry.score);
    records.ranks = topScores([...records.ranks, entry]);
    persist();
    updateHud();
    $("final-score").textContent = format(entry.score);
    $("best-combo").textContent = state.game.bestCombo ? " · 最長 " + state.game.bestCombo + " 連擊" : "";
    feedback("跑酷結束");
    setNote("submit-status", "");
    $("resubmit").hidden = true;
    show("result");
    if (sharedRank) submitResult();
  }

  let previousFrame;
  let accumulator = 0;
  function frame(now) {
    const dt = Math.min(0.05, (now - (previousFrame ?? now)) / 1000);
    previousFrame = now;
    if (state.mode === "running") {
      const previousComboAt = state.game.comboAt;
      accumulator += dt;
      while (accumulator >= fixedStep && state.mode === "running") {
        state.game.step(fixedStep);
        if (state.game.hp === 0) endRun();
        accumulator -= fixedStep;
      }
      // Trigger one note and the visual accent on the first frame with the new count.
      if (state.game.combo && state.game.comboAt !== previousComboAt && state.mode === "running") {
        state.game.comboAt = state.game.elapsed;
        playCombo();
      }
      updateMusicTempo(dt);
      if (state.mode === "running") state.game.updateOvertakes(state.game.score(), state.game.elapsed);
      updateHud();
    } else {
      accumulator = 0;
    }
    render();
    requestAnimationFrame(frame);
  }

  updateHud();
  show("menu", false);
  async function initializeGameArt() {
    const start = $("start");
    const images = [$("cover-image"), art, $("runner"), $("rush"), $("slide"), $("uniform")];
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
      requestAnimationFrame(frame);
      start.textContent = "開始遊戲";
    } catch (error) {
      console.error("Game art failed to load", error);
      start.dataset.failed = "true";
      start.textContent = "載入失敗，重試";
    }
    start.disabled = false;
  }

  initializeGameArt();
})();
