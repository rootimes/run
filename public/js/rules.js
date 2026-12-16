"use strict";

// Shared by the browser (including file://) and the Node score validator.
(() => {
  const maxSpeed = 214;
  const maxBoost = 0.25;
  const rules = Object.freeze({
    width: 480, ground: 111, playerX: 82, pace: 1.2, fixedStep: 1 / 120,
    maxSpeed, speedAt: seconds => Math.min(maxSpeed, 115 + seconds * 1.42),
    pointsPerLevel: 5000, pointsPerSpeedUp: 10000,
    maxBoost, speedBoost: tier => maxBoost * tier / (tier + 4),
    initialHp: 3, hitGuard: 0.83, frontReach: 9, distancePerPoint: 10,
    wallSpacing: (difficulty, pressure) => 1.76 - difficulty * 0.5 - pressure * 0.14,
    vendingInterval: 1000, firstWall: 340, firstItem: 344, minItemGap: 102, wallTravel: 28,
    bubblePoints: 50, wallPoints: 100, feverMultiplier: 2,
    comboBonus: group => Math.min(200, 50 + 50 * group),
  });
  if (typeof window === "undefined") module.exports = rules;
  else window.Runner = { rules };
})();
