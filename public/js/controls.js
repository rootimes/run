"use strict";

window.Runner.controls = function ({ $, state, canvas, askPlayer, pauseRun, closeRanks, syncMusic, show, newRun, updateHud }) {
  // Keyboard and touch controls
  function requestJump() {
    if (state.mode === "running" && !state.game.crouching()) state.game.jumpBuffer = 0.11;
  }

  function beginSlide() {
    if (state.game.heldDown || state.mode !== "running") return;
    state.game.heldDown = true;
    state.game.slideTime = 0;
    state.game.jumpBuffer = 0;
  }

  $("duck").addEventListener("pointerdown", (event) => {
    $("duck").setPointerCapture(event.pointerId);
    beginSlide();
  });
  for (const eventName of ["lostpointercapture", "pointercancel", "pointerup"]) {
    $("duck").addEventListener(eventName, () => {
      state.game.heldDown = false;
    });
  }
  window.addEventListener("keyup", (event) => {
    if (event.code === "ArrowDown") state.game.heldDown = false;
  });
  window.addEventListener("blur", () => {
    state.game.heldDown = false;
  });
  $("start").addEventListener("click", askPlayer);
  $("home").addEventListener("click", () => {
    state.game = newRun();
    updateHud();
    show("menu");
  });
  $("help-button").addEventListener("click", () => {
    if (state.mode === "running") pauseRun();
    $("policies").showModal();
  });
  $("retry").addEventListener("click", askPlayer);
  $("rank-retry").addEventListener("click", askPlayer);
  $("pause").addEventListener("click", pauseRun);
  $("resume").addEventListener("click", pauseRun);
  $("jump").addEventListener("click", requestJump);
  canvas.addEventListener("pointerdown", requestJump);

  window.addEventListener("keydown", (event) => {
    if ($("player-dialog").open || $("policies").open || $("share-dialog").open) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLInputElement)
      return;
    if (event.code === "ArrowDown" && state.mode === "running") {
      event.preventDefault();
      if (!event.repeat) beginSlide();
      return;
    }
    if (event.code === "KeyP" || event.code === "Escape") {
      if (event.repeat) return;
      if (state.mode === "ranking" && event.code === "Escape") closeRanks();
      else if (state.mode === "running" || state.mode === "paused") pauseRun();
      return;
    }
    if (event.code !== "Space" && event.code !== "ArrowUp") return;
    if (event.code === "Space" && event.target instanceof HTMLButtonElement && state.mode !== "running")
      return;
    if (state.mode === "running" || state.mode === "menu" || state.mode === "paused") {
      event.preventDefault();
      if (event.repeat) return;
      if (state.mode === "menu") askPlayer();
      else if (state.mode === "paused") pauseRun();
      else requestJump();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state.mode === "running") pauseRun();
    else syncMusic();
  });
};
