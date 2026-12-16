"use strict";

window.Runner.obstacles = function (game) {
  const { ground, width, playerX, pace, maxSpeed, wallTravel, minItemGap,
    vendingInterval, wallSpacing, slideHeight, jumpDuration } = window.Runner.rules;

  // Leave time to land and jump again even at the highest difficulty.
  const minWallSeconds = jumpDuration + 0.2;
  const movingWallGapSeconds = 1.15;
  const hangingHeight = 16;
  const hangingClearance = slideHeight + 6;
  let nextFlight = 30;

  const range = (min, max) => min + Math.random() * (max - min);
  const lateStage = () => Math.min(3, Math.max(0, game.level - 1));

  // Obstacle placement and pickup spacing
  function chooseItem() {
    if (game.itemIndex++ === 0) return "white";
    const roll = Math.random();
    if (roll < 0.02) {
      if (
        game.fever ||
        game.objects.some((item) => item.type === "headphones")
      )
        return "white";
      return "headphones";
    }
    if (roll < 0.07) {
      if (game.armor || game.objects.some((item) => item.type === "uniform")) return "white";
      return "uniform";
    }
    return roll < 0.27 ? "black" : "white";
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
        const triple = game.level >= 3 && game.pattern % 2 === 1;
        const topSpeed = maxSpeed * pace;
        // Hanging walls in a pair can be cleared with either a jump or a slide.
        const combo = finalStage ? game.pattern % 3 : 0;
        const separation = topSpeed * (combo ? 1.16 : finalStage ? minWallSeconds : 1.06);
        const offsets = paired ? [vendingOffset(game.nextBrick + separation)] : [];
        if (triple) offsets.push(vendingOffset(game.nextBrick + 2 * separation));
        const conflict = offsets.find(offset => Math.abs(offset) < 115);
        if (conflict !== undefined) {
          game.nextBrick += 116 - conflict;
          continue;
        }
        const addWall = (w, h, hanging = false) => {
          game.lastWallEnd = game.nextBrick + w;
          game.objects.push({
            type: "brick",
            x: game.nextBrick,
            y: ground - h - (hanging ? hangingClearance : 0),
            w,
            h,
            hanging,
            challenge: true,
          });
        };
        if (combo === 1) addWall(36, hangingHeight, true);
        else addWall(finalStage ? 42 : paired ? 38 : 34, finalStage ? 51 : paired ? 49 : 46);
        if (paired) {
          game.nextBrick += separation;
          if (combo === 2) addWall(36, hangingHeight, true);
          else addWall(finalStage ? 34 : 26, finalStage ? 46 : 40);
        }
        if (triple) {
          game.nextBrick += separation;
          if (combo === 0) addWall(36, hangingHeight, true);
          else addWall(42, 51);
        }
        if (finalStage) game.pattern++;
        game.nextBrick += topSpeed * 1.32;
        game.nextChallenge = game.elapsed + (finalStage ? 6 - pressure * 3 : 8);
        continue;
      }
      const levels = game.elapsed < 12 ? [16] : game.elapsed < 34 ? [16, 27] : [16, 27, 40];
      const hanging = !game.movingWallDue && game.elapsed > 9 && Math.random() < 0.25;
      const moving = game.movingWallDue || (!hanging && game.level > 0 && Math.random() < 0.12 + pressure * 0.4);
      const horizontal = game.movingWallDue === "horizontal" ||
        (moving && game.level >= 2 && game.movingWallDue !== "vertical" && Math.random() < 0.5);
      game.movingWallDue = null;
      const movingHeight = horizontal ? 24 : 16;
      const h = moving ? movingHeight : hanging ? hangingHeight : levels[Math.floor(Math.random() * levels.length)];
      const w = moving || h === 40 ? 24 : range(19, 30);
      const travel = horizontal ? wallTravel : 0;
      const arrivalSpeed = game.runSpeed(4);
      const gap = movingWallGapSeconds * arrivalSpeed * pace;
      if (moving) {
        // Reserve the whole horizontal swing, including when both walls move.
        game.nextBrick = Math.max(game.nextBrick, game.lastWallEnd + gap + travel);
        const shiftedOffset = vendingOffset(game.nextBrick);
        if (Math.abs(shiftedOffset) < 115 + travel) game.nextBrick += 116 + travel - shiftedOffset;
      }
      game.objects.push({
        type: "brick",
        x: game.nextBrick,
        y: ground - h - (hanging ? hangingClearance : 0),
        w,
        h,
        hanging,
        liftRate: moving && !horizontal ? 3 + pressure * 3 : 0,
        travel,
      });
      game.lastWallEnd = game.nextBrick + w + travel;
      const spacing = Math.max(minWallSeconds * pace, wallSpacing(difficulty, pressure) + range(0, 0.22));
      game.nextBrick = moving ? game.lastWallEnd + gap : game.nextBrick + arrivalSpeed * spacing;
    }
    while (game.nextItem <= edge) {
      let type = chooseItem();
      if (type === "headphones") {
        addHeadphones(game.nextItem);
        game.nextItem += range(minItemGap, 195);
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
        game.nextItem += range(minItemGap, 195);
        continue;
      }
      game.objects.push({ type, x: game.nextItem, y, w: 22, h: size });
      game.nextItem += range(minItemGap, 195);
    }
  }

  function launchBlackBubble() {
    if (game.elapsed < nextFlight) return false;
    // The full pass fits in one second if the player slides at the warning.
    const lead = game.runSpeed() * pace * 0.8;
    const bubble = game.objects.find(item => {
      const distance = item.x - game.distance - playerX;
      return item.type === "black" && !item.flight && distance >= lead * 0.9 && distance <= lead;
    });
    if (!bubble) return false;
    // Leave room to slide without forcing a jump at the same moment.
    if (game.objects.some(wall => wall.type === "brick" && !wall.hanging &&
      Math.abs(wall.x - bubble.x) < 95 + (wall.travel || 0))) return false;
    const startY = itemY(bubble);
    bubble.flight = {
      start: game.distance,
      length: bubble.x - game.distance - playerX - 20,
      startY,
      targetY: ground - slideHeight - 4 - bubble.h - Math.min(24, game.lift),
    };
    // Shorten the cooldown at 10k, 15k and 20k without reducing reaction time.
    nextFlight = game.elapsed + 3.5 - 0.4 * lateStage();
    return true;
  }

  function flightProgress(item) {
    return Math.min(1, (game.distance - item.flight.start) / item.flight.length);
  }

  function itemX(item) {
    const x = item.x - game.distance;
    if (item.flight) {
      // Accelerate into the original gap instead of overtaking the preceding obstacle.
      const t = flightProgress(item);
      return x + 100 * t * (1 - t);
    }
    if (!item.travel) return x;
    // Narrow the swing near the runner to preserve landing space between walls.
    const approach = Math.max(0, Math.min(1, (x - playerX - 40) / 100));
    const amplitude = 8 + (item.travel - 8) * approach;
    return x + amplitude * Math.sin(game.elapsed * 10 + item.x * 0.04);
  }

  function itemY(item) {
    if (item.flight) {
      const t = flightProgress(item);
      const { startY, targetY } = item.flight;
      return startY + (targetY - startY) * t * t * (3 - 2 * t);
    }
    if (item.liftRate) {
      if (item.passY !== undefined) return item.passY;
      // A 32–42 gap allows a slide at the bottom and a standing pass at the top.
      // The 16-unit wall stays below the jump arc throughout the crossing.
      const minimum = slideHeight + 2;
      const wave = (1 + Math.sin(game.elapsed * item.liftRate + item.x * 0.08)) / 2;
      return item.y - (minimum + 10 * wave ** 2);
    }
    if (item.type === "headphones") {
      return item.y + Math.sin(game.elapsed * pace * 3.4 + item.x * 0.08) * 11;
    }
    if (item.type === "white" || item.type === "black") {
      return item.y + Math.sin(game.elapsed * pace * 5 + item.x * 0.08) * 5;
    }
    return item.y;
  }

  return { spawn, itemX, itemY, launchBlackBubble };
};
