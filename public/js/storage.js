"use strict";

window.Runner.storage = function () {
  const storageKey = "yu-tong-runner-v1";

  const rankLimit = 10;

  function topScores(entries) {
    const best = new Map();
    for (const entry of entries) {
      const key = JSON.stringify([entry.room, entry.name]);
      if (!best.has(key) || entry.score > best.get(key).score) best.set(key, entry);
    }
    return [...best.values()].sort((a, b) => b.score - a.score).slice(0, rankLimit);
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

  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(records));
    } catch {
      storageAvailable = false;
    }
  }

  return { records, persist, topScores, get available() { return storageAvailable; } };
};
