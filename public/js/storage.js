"use strict";

window.Runner.storage = function () {
  const storageKey = "yu-tong-runner-v1";
  const { normalizeProfileField } = window.Runner.rules;
  let storageAvailable = true;

  function topScores(entries) {
    const best = new Map();
    for (const entry of entries) {
      const name = normalizeProfileField(entry.name);
      const room = normalizeProfileField(entry.room);
      const key = JSON.stringify([room, name]);
      if (!best.has(key) || entry.score > best.get(key).score) best.set(key, { ...entry, name, room });
    }
    return [...best.values()].sort((a, b) => b.score - a.score);
  }

  // Local player profile and rankings
  function readLocal() {
    let raw = null;
    try {
      raw = localStorage.getItem(storageKey) ?? localStorage.getItem("longgang-pixel-runner-v1");
      // Some browsers allow reading saved scores but block new writes.
      const probe = storageKey + "-probe";
      localStorage.setItem(probe, "1");
      localStorage.removeItem(probe);
    } catch {
      storageAvailable = false;
    }
    try {
      const stored = JSON.parse(raw);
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
        name: normalizeProfileField(stored?.name).slice(0, 16),
        room: normalizeProfileField(stored?.room).slice(0, 10),
        musicMuted: stored?.musicMuted === true,
        lastRun: stored?.lastRun ?? null,
        ranks: topScores(ranks),
      };
    } catch {
      return { best: 0, name: "", room: "", ranks: [] };
    }
  }

  const records = readLocal();

  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(records));
      storageAvailable = true;
    } catch {
      storageAvailable = false;
    }
  }

  return { records, persist, topScores, get available() { return storageAvailable; } };
};
