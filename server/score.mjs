import rules from "../public/js/rules.js";

const {
  playerX, frontReach, firstItem, firstWall, minItemGap, wallTravel, wallSpacing,
  initialHp, hitGuard, pace, speedAt, feverMultiplier,
  distancePerPoint, bubblePoints, wallPoints, comboBonus,
} = rules;

const reach = playerX + frontReach;
// There are no headphones before the first wall. Later hits require the guard to expire.
const firstHit = Math.min(2, (firstWall - reach) / (speedAt(2) * pace));
// Within four seconds only the opening pattern is possible. FEVER prevents damage.
const openingGap = speedAt(0) * wallSpacing(4 / 80, 0);
const openingFinish = (firstWall + (initialHp - 1) * openingGap - reach) / (speedAt(4) * pace);
const earliestFinish = Math.max(firstHit + (initialHp - 1) * hitGuard, Math.min(4, openingFinish));

function pointsAtDistance(distance) {
  const edge = distance + reach;
  const pickups = Math.max(0, 1 + Math.floor((edge - firstItem) / minItemGap));
  const groups = Math.floor(pickups / 3);
  const bonus = (groups >= 1 ? comboBonus(1) : 0) + (groups >= 2 ? comboBonus(2) : 0)
    + Math.max(0, groups - 2) * comboBonus(3);
  // Moving walls and paired challenges have more separation than ordinary walls.
  const gap = speedAt(0) * wallSpacing(1, 1);
  const walls = Math.max(0, 1 + Math.floor((edge + wallTravel - firstWall) / gap));
  return Math.floor(distance / distancePerPoint) + pickups * bubblePoints + bonus + walls * wallPoints;
}

// The server stores whole seconds. Allow for rounding and one frame of simulation.
// Assume an unbroken speed streak, all scoring bubbles, and FEVER after the first wall.
export function maximumScore(elapsedSeconds) {
  const time = elapsedSeconds + 1 + 0.05;
  if (elapsedSeconds < 0 || time < earliestFinish) return -1;
  // The capped linear speed curve is concave, so midpoint speed bounds the average.
  const fullFeverDistance = speedAt(time / 2 + rules.fixedStep) * time * pace * feverMultiplier;
  const distance = fullFeverDistance - speedAt(0) * firstHit * pace * (feverMultiplier - 1);
  return pointsAtDistance(distance);
}
