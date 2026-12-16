"use strict";

window.Runner.audio = function ({ $, state, storage }) {
  const { records, persist } = storage;
  const { initialSpeed, maxSpeed } = window.Runner.rules;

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
    if (records.musicMuted || document.hidden || state.mode !== "running") return;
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

  function runningTempo() {
    if (state.game.fever > 0) return 1.35;
    const progress = (state.game.runSpeed() - initialSpeed) / (maxSpeed - initialSpeed);
    // Avoid resetting the audio time-stretcher on every animation frame.
    return Math.round(1080 + progress * 170) / 1000;
  }

  function syncMusic() {
    const enabled = !records.musicMuted;
    if (records.musicMuted || document.hidden || state.mode !== "running") stopCombo();
    const active = enabled && !waitingForGesture;
    musicToggle.setAttribute("aria-pressed", String(active));
    musicToggle.toggleAttribute("data-waiting", waitingForGesture);
    musicToggle.title = waitingForGesture ? "點一下播放音樂" : active ? "關閉音樂和音效" : "開啟音樂和音效";
    if (!enabled || waitingForGesture || document.hidden || state.mode === "paused") {
      music.pause();
      return;
    }

    const track = state.mode === "running" ? "flowerbed-fields" : "happy-adventure";
    if (currentTrack !== track) {
      currentTrack = track;
      music.src = $(track).src;
      music.playbackRate = state.mode === "running" ? runningTempo() : 1;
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

  function updateMusicTempo(dt) {
    if (music.paused || currentTrack !== "flowerbed-fields") return;
    const target = runningTempo();
    const rate = music.playbackRate;
    if (rate === target) return;
    // Smooth out sudden changes after a collision or a FEVER transition.
    const change = dt * 0.6;
    music.playbackRate = rate < target ? Math.min(target, rate + change) : Math.max(target, rate - change);
  }

  return { syncMusic, playCombo, updateMusicTempo };
};
