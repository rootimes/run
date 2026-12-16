"use strict";

// Shared by the browser (including file://) and the Node score validator.
(() => {
  const initialSpeed = 185;
  const maxSpeed = 425;
  const acceleration = (maxSpeed - initialSpeed) / 30;
  const rules = Object.freeze({
    rankPageSize: 10,
    normalizeProfileField: value => typeof value === "string" ? value.normalize("NFKC").trim() : "",
    width: 480, ground: 111, playerX: 82, pace: 1.2, fixedStep: 1 / 120,
    initialSpeed, maxSpeed, speedAt: seconds => Math.min(maxSpeed, initialSpeed + seconds * acceleration),
    pointsPerLevel: 5000,
    initialHp: 3, hitGuard: 0.83, frontReach: 9, distancePerPoint: 10,
    jumpHeight: 68, jumpDuration: 0.85, slideHeight: 30,
    wallSpacing: (difficulty, pressure) => 1.76 - difficulty * 0.5 - pressure * 0.14,
    vendingInterval: 15000, firstWall: 340, firstItem: 344, minItemGap: 102, wallTravel: 28,
    bubblePoints: 50, wallPoints: 100, feverMultiplier: 1.5, feverDuration: 5,
    comboBonus: group => Math.min(200, 50 + 50 * group),
  });
  if (typeof window === "undefined") module.exports = rules;
  else window.Runner = { rules };
})();
