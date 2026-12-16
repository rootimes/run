"use strict";

window.Runner.simulation = function ({ feedback, reduceMotion, format, setHint }) {
  const { ground, playerX, pace, speedAt, pointsPerLevel, pointsPerSpeedUp, firstWall, firstItem,
    vendingInterval, speedBoost, bubblePoints, wallPoints, feverMultiplier, comboBonus,
    initialHp, hitGuard, frontReach, distancePerPoint, slideHeight } = window.Runner.rules;

  const gravity = 460;
  const jumpSpeed = 232;

  const rearReach = 7;

  const range = (min, max) => min + Math.random() * (max - min);

  function moveParticles(particles, dt) {
    for (const part of particles) {
      part.life -= dt;
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vy += 150 * dt;
    }
    return particles.filter((part) => part.life > 0);
  }

  function newRun() {
    const game = {
      heldDown: false,
      distance: 0,
      stride: 0,
      elapsed: 0,
      slideTime: 0,
      slideUntil: 0,
      bonus: 0,
      combo: 0,
      bestCombo: 0,
      comboAt: 0,
      hp: initialHp,
      armor: false,
      fever: 0,
      guard: 0,
      lift: 0,
      verticalSpeed: 0,
      jumpBuffer: 0,
      nextBrick: firstWall,
      lastWallEnd: -Infinity,
      level: 0,
      speedBoost: 0,
      movingWallDue: null,
      introducedWalls: 0,
      nextChallenge: 75,
      pattern: 0,
      nextItem: firstItem,
      itemIndex: 0,
      objects: [],
      nextVending: playerX + vendingInterval,
      headphonesDue: null,
      sparks: [],
      notices: [],
      registered: false,
    };

    const { spawn, itemX, itemY } = window.Runner.obstacles(game);

    function score() {
      return Math.max(0, Math.floor(game.distance / distancePerPoint) + game.bonus);
    }

    function crouching() {
      return game.lift === 0 && (game.distance < game.slideUntil || (game.heldDown && game.slideTime < 1));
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
          color: i % 2 ? "#6e7cd7" : "#ffffff",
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
      awardPoints(bubblePoints);
      feedback("白色氣泡 +" + bubblePoints);
      game.combo++;
      game.comboAt = game.elapsed;
      game.bestCombo = Math.max(game.bestCombo, game.combo);
      if (game.combo % 3 !== 0) return;
      const bonus = comboBonus(game.combo / 3);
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
            awardPoints(wallPoints);
            feedback("撞碎磚塊 +" + wallPoints);
            burst(x, y, 13);
          } else if (game.guard > 0) {
            burst(x, y, 8);
          } else {
            game.guard = hitGuard;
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
            const deducted = -awardPoints(-bubblePoints);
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
          feedback(game.hp === initialHp ? "生命已滿" : "販賣機 +1 格生命");
          game.hp = Math.min(initialHp, game.hp + 1);
          break;
      }
    }

    // Fixed-step simulation
    function step(dt) {
      game.elapsed += dt;
      while (game.notices.length && game.elapsed - game.notices[0].start >= 1) {
        game.notices.shift();
      }
      if (game.elapsed > game.noticeUntil) {
        setHint(
          game.fever > 0
            ? "FEVER 無敵暴衝"
            : game.elapsed < 9
              ? "跳過城牆，收集白氣泡"
              : "遇到懸空牆，按住 ↓ 滑行");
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
      const speed = speedAt(game.elapsed) * (game.fever > 0 ? feverMultiplier : 1);
      // Ramp up over several strides. Keep jump range and timed abilities unchanged.
      const speedTier = Math.floor(game.level * pointsPerLevel / pointsPerSpeedUp);
      const targetBoost = speedBoost(speedTier);
      game.speedBoost = Math.min(targetBoost, game.speedBoost + dt * 0.04);
      const motionDt = dt * pace * (1 + game.speedBoost);
      game.distance += speed * motionDt;
      if (!game.heldDown) game.slideTime = 0;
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
        if (x >= playerX + frontReach || x + item.w <= playerX - rearReach) continue;
        if (item.liftRate && (y + item.h <= head || y >= feet - 1)) {
          // Keep a clear path while running underneath or jumping over the wall.
          item.passY = y;
          if (crouching() && y + item.h > feet - 39) {
            // Finish a safe slide before standing up, even if the timer expires mid-wall.
            game.slideUntil = item.x + item.w - playerX + rearReach;
          }
        }
        if (y < feet - 1 && y + item.h > head) {
          collide(item, x + item.w / 2, y + item.h / 2);
          if (game.hp === 0) break;
        }
      }
      // Keep the harder patterns for this run even if a black bubble costs points.
      const nextLevelScore = (game.level + 1) * pointsPerLevel;
      if (score() >= nextLevelScore && game.hp > 0) {
        game.level++;
        game.movingWallDue = game.level === 1 ? "vertical" : game.level === 2 ? "horizontal" : "random";
        game.introducedWalls = Math.max(game.introducedWalls, Math.min(game.level, 2));
        let tip = "難度提升";
        if (game.level === 1) tip = "升降牆可以蹲著過，抬高時能直接跑過";
        else if (game.level === 2) tip = "跑速提升，注意左右移動的牆";
        else if (nextLevelScore % pointsPerSpeedUp === 0) tip = "難度與跑速提升";
        feedback(format(nextLevelScore) + " 分！" + tip);
      } else if (!game.movingWallDue && game.hp > 0) {
        // Preview each motion once without increasing the score-based difficulty.
        if (game.introducedWalls === 0 && game.elapsed >= 15) {
          game.movingWallDue = "vertical";
          game.introducedWalls = 1;
          feedback("升降牆來了，按住蹲就能通過");
        } else if (game.introducedWalls === 1 && game.elapsed >= 35) {
          game.movingWallDue = "horizontal";
          game.introducedWalls = 2;
          feedback("注意左右移動的牆，抓準時機跳過");
        }
      }
      game.objects = game.objects.filter((item) => !item.used && itemX(item) + item.w >= 0);
      game.sparks = moveParticles(game.sparks, dt);
    }

    return Object.assign(game, { step, score, crouching, itemX, itemY });
  }

  return { newRun, moveParticles };
};
