"use strict";

window.Runner.render = function ({ $, state, stage, canvas, reduceMotion, sprites }) {
  const { ground, width, playerX, pace } = window.Runner.rules;

  const ctx = canvas.getContext("2d");

  const colorDuration = 180;

  const pixelScale = canvas.width / width;
  ctx.scale(pixelScale, pixelScale);
  const baseHeight = 120;
  let skyExtra = 0;
  let roadExtra = 0;

  // Resize the scenery, leaving world coordinates and collision distances unchanged.
  new ResizeObserver(([{ contentRect }]) => {
    if (!contentRect.width || !contentRect.height) return;
    const height = Math.max(baseHeight * pixelScale, Math.round(canvas.width * contentRect.height / contentRect.width));
    if (height === canvas.height) return;
    canvas.height = height;
    ctx.scale(pixelScale, pixelScale);
    const extra = height / pixelScale - baseHeight;
    roadExtra = Math.round(extra * 0.2);
    skyExtra = extra - roadExtra;
    ctx.translate(0, skyExtra);
  }).observe(canvas);

  // Campus scenery
  function drawSchool(ctx) {
    ctx.fillStyle = "#ffe6ce";
    ctx.fillRect(145, 59, 190, 52);
    ctx.fillRect(177, 48, 126, 63);
    for (const [x, y, w] of [
      [144, 58, 192],
      [176, 47, 128],
    ]) {
      ctx.fillStyle = "#da9f9b";
      ctx.fillRect(x, y, w, 3);
      ctx.fillStyle = "#fff5de";
      ctx.fillRect(x, y + 3, w, 2);
      ctx.fillStyle = "#efb6a5";
      for (const column of [x + 2, x + w - 4]) ctx.fillRect(column, y + 5, 2, 106 - y);
    }
    for (let x = 153; x < 330; x += 13) {
      for (let y = 69; y < 111; y += 16) {
        ctx.fillStyle = "#469be0";
        ctx.fillRect(x, y, 8, 9);
        ctx.fillStyle = "#78dafa";
        ctx.fillRect(x, y + 5, 8, 4);
        ctx.fillStyle = "#d6faff";
        ctx.fillRect(x + 3, y, 1, 9);
      }
    }
    ctx.fillStyle = "#faaf94";
    ctx.fillRect(216, 30, 48, 81);
    ctx.fillStyle = "#ffe4c4";
    ctx.fillRect(219, 31, 42, 80);
    ctx.fillStyle = "#9c7893";
    ctx.fillRect(214, 27, 52, 4);
    ctx.fillStyle = "#fff5d6";
    ctx.fillRect(214, 26, 52, 2);
    ctx.fillStyle = "#5375ad";
    ctx.fillRect(228, 81, 24, 30);
    ctx.fillRect(239, 9, 1.5, 17);
    ctx.fillStyle = "#ff355c";
    ctx.fillRect(240, 10, 9, 7);
    ctx.fillRect(249, 12, 7, 7);
    ctx.fillStyle = "#fff9ef";
    ctx.fillRect(239, 81, 2, 30);
    ctx.beginPath();
    ctx.arc(240, 46, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#915979";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(240, 38);
    ctx.lineTo(240, 46);
    ctx.lineTo(246, 49);
    ctx.stroke();
    ctx.save();
    ctx.fillStyle = "#fffaf4";
    ctx.strokeStyle = "#c78978";
    ctx.lineWidth = 1.5;
    ctx.fillRect(202, 61, 76, 21);
    ctx.strokeRect(202, 61, 76, 21);
    ctx.font = '900 14px "Microsoft JhengHei", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#212240";
    ctx.fillText("龍岡國中", 240, 72);
    ctx.restore();
  }

  function background(ctx) {
    const sky = ctx.createLinearGradient(0, -skyExtra, 0, ground);
    sky.addColorStop(0, "#33b7ff");
    sky.addColorStop(1, "#d5faff");
    ctx.fillStyle = sky;
    ctx.fillRect(0, -skyExtra, width, baseHeight + skyExtra + roadExtra);
    for (let x = 20 - ((state.game.distance * 0.05) % 206); x < width; x += 206) {
      ctx.drawImage(sprites.cloud, x, 24 - skyExtra * 0.45, 48, 16);
      ctx.drawImage(sprites.cloud, x + 108, 8 - skyExtra * 0.8, 34, 11);
    }
    for (let x = -((state.game.distance * 0.06) % 94); x < width; x += 94) {
      ctx.drawImage(sprites.tree, x, 61, 56, 53);
      ctx.drawImage(sprites.tree, x + 52, 76, 43, 41);
    }
    ctx.fillStyle = "#d3f7ff48";
    ctx.fillRect(0, -skyExtra, width, ground + skyExtra);
    drawSchool(ctx);
    for (let x = -((state.game.distance * 0.09) % 58); x < width; x += 58) {
      ctx.drawImage(sprites.tree, x, 96, 35, 32);
      ctx.drawImage(sprites.tree, x + 26, 101, 38, 31);
    }
    for (let x = -((state.game.distance * 0.16) % 224); x < width; x += 224) {
      ctx.drawImage(sprites.tree, x, 83, 31, 29);
      ctx.drawImage(sprites.tree, x + 47, 87, 24, 24);
      ctx.drawImage(sprites.tree, x + 143, 85, 29, 27);
    }
    ctx.fillStyle = "#ffffff30";
    ctx.fillRect(0, -skyExtra, width, ground + skyExtra);
    ctx.fillStyle = "#25366b";
    ctx.fillRect(0, ground, width, 10 + roadExtra);
    for (let x = -(state.game.distance % 24); x < width; x += 24) {
      ctx.fillStyle = "#8496de";
      ctx.fillRect(x, ground + 1.5, 23, 8);
      ctx.fillStyle = "#dce8ff";
      ctx.fillRect(x, ground + 1.5, 23, 2);
      ctx.fillStyle = "#586bb5";
      ctx.fillRect(x, ground + 7, 23, 2);
      if (roadExtra > 1) {
        ctx.fillStyle = "#44579b";
        ctx.fillRect(x - 12, ground + 10, 23, roadExtra - 1);
        ctx.fillRect(x + 12, ground + 10, 23, roadExtra - 1);
      }
    }
  }

  // Stagger the glints so protection stays visible throughout the cycle.
  const glints = [
    [-19, -35],
    [9, -47],
    [23, -17],
    [-20, -12],
  ];
  function drawArmorStars(duck) {
    ctx.save();
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#af6300";
    ctx.fillStyle = "#ffea30";
    ctx.lineWidth = 1.6;
    for (const [index, [x, y]] of glints.entries()) {
      const wave = reduceMotion ? 0 : Math.sin(state.game.elapsed * 5 + (index * Math.PI) / 2);
      const size = 2.9 + 1.5 * wave;
      ctx.save();
      ctx.translate(duck && x < 0 ? x - 12 : x, (duck ? y * 0.69 : y) - wave);
      ctx.beginPath();
      for (let point = 0; point < 8; point++) {
        const angle = (point * Math.PI) / 4;
        const radius = point % 2 ? size * 0.38 : size;
        ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius * 1.16);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  // Pivot the original back hair inside its shaded area, behind the fixed head.
  function drawPose(sheet, sx, sy, w, h, x, y, scale, sliding, jumping) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const paint = () => ctx.drawImage(sheet, sx, sy, w, h, 0, 0, w, h);
    if (!reduceMotion) {
      const rootX = sliding ? 258 : 139;
      const rootY = sliding ? 256 : 127;
      const bottom = sliding ? 441 : jumping ? 187 : 218;
      const phase = state.game.elapsed * pace * 7 + state.game.distance * 0.028;
      const sway = 0.059 * Math.sin(phase) + 0.015 * Math.sin(phase * 1.7);
      ctx.save();
      ctx.translate(rootX, rootY);
      ctx.rotate(sway);
      ctx.translate(-rootX, -rootY);
      ctx.beginPath();
      ctx.rect(0, 0, rootX + (sliding ? 38 : 16), bottom);
      ctx.clip();
      paint();
      ctx.restore();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.rect(0, 0, rootX, bottom);
      ctx.clip("evenodd");
    }
    paint();
    ctx.restore();
  }

  const runnerScale = 0.112;
  // Balance the visible silhouette against all six running poses.
  const slideScale = runnerScale * 0.48;
  function drawSlide(powered) {
    const sheet = $("slide");
    const w = sheet.naturalWidth,
      h = sheet.naturalHeight / 2;
    if (!reduceMotion) {
      for (let i = 0; i < 6; i++) {
        const age = (state.game.distance * 0.042 + i / 6) % 1;
        ctx.fillStyle = "rgba(255,255,255," + (1 - age) + ")";
        ctx.fillRect(-22 - age * 21, -1 - age * (2 + (i % 3)), 2 + age * 4, 0.8);
      }
    }
    drawPose(
      sheet,
      0,
      powered ? h : 0,
      w,
      h,
      -610 * slideScale,
      -594 * slideScale,
      slideScale,
      true,
      false,
    );
  }

  // Contact and push-off use the planted shoe. Both flight poses share one arc.
  const strideSupport = [11, 3, -8];
  function drawRunner() {
    const duck = state.game.crouching();
    const powered = state.game.fever > 0;
    const jumping = state.game.lift > 0;
    ctx.save();
    ctx.translate(playerX, ground);
    ctx.fillStyle = "#16285844";
    ctx.beginPath();
    ctx.ellipse(0, 0, (duck ? 25 : 12) - state.game.lift * 0.09, 1.25, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.translate(0, -state.game.lift);
    if (!reduceMotion && state.game.guard > 0 && !powered && Math.floor(state.game.elapsed * 10) % 2)
      ctx.globalAlpha = 0.62;
    if (powered) {
      ctx.fillStyle = "#fff5a4";
      for (let i = 1; i <= 5; i++) {
        ctx.fillRect(-65 + ((state.game.distance / 3 + i * 9) % 14), -i * (duck ? 4 : 8), 26, 1.5);
      }
      ctx.font = "bold 13px sans-serif";
      ctx.fillStyle = "#e51373";
      ctx.fillText("♫", 23, duck ? -22 : -35);
    }
    if (duck) {
      drawSlide(powered);
      if (state.game.armor) drawArmorStars(true);
      ctx.restore();
      return;
    }
    const frame = jumping ? 6 : reduceMotion ? 0 : Math.floor(state.game.stride * 6);
    const col = Math.round((frame % 4) * 443.5);
    const row = frame < 4 ? 0 : 444;
    const scale = runnerScale;
    const baseline = jumping ? 372 : 431;
    const left = -27;
    const top = -baseline * scale;
    ctx.save();
    if (!jumping) {
      const lean = ((powered ? 15 : 12) * Math.PI) / 180;
      // Rotate about the hips, compensating for the shoe's change in height.
      const phase = frame % 3;
      const offset = strideSupport[phase] * Math.sin(lean);
      ctx.translate(0, -16 * Math.cos(lean) - offset);
      ctx.rotate(lean);
      ctx.translate(0, 16);
    }
    drawPose(powered ? $("rush") : $("runner"), col, row, 443, 443, left, top, scale, false, jumping);
    ctx.restore();
    if (state.game.armor) drawArmorStars(duck);
    ctx.restore();
  }

  function drawCombo() {
    if (!state.game.combo) return;
    const age = state.game.elapsed - state.game.comboAt;
    const pulse = reduceMotion ? 1 : 1 + 0.15 * Math.max(0, 1 - age / 0.18) ** 2;
    const milestone = state.game.combo % 3 === 0;
    ctx.save();
    ctx.translate(32, 24 - skyExtra);
    ctx.scale(pulse, pulse);
    ctx.transform(1, 0, -0.18, 1, 0, 0);
    ctx.lineJoin = "round";
    ctx.textAlign = "center";

    const number = "×" + state.game.combo;
    const ink = "#163468";
    ctx.font = "1000 23px Arial, sans-serif";
    ctx.strokeStyle = "white";
    ctx.lineWidth = 5;
    ctx.strokeText(number, 0, 0, 48);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3;
    ctx.strokeText(number, 0, 0, 48);
    const gold = ctx.createLinearGradient(0, -15, 0, 0);
    gold.addColorStop(0, "#fffbd1");
    gold.addColorStop(0.55, "#ffdf43");
    gold.addColorStop(1, "#ff940d");
    ctx.fillStyle = milestone ? gold : "#ffffff";
    ctx.fillText(number, 0, 0, 48);

    ctx.font = "1000 10px Arial, sans-serif";
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "white";
    ctx.strokeText("COMBO", 0, 11);
    ctx.fillStyle = ink;
    ctx.fillText("COMBO", 0, 11);
    ctx.restore();
  }

  function drawScoreNotice(notice) {
    const age = state.game.elapsed - notice.start;
    ctx.save();
    const x = playerX + 47 + Math.floor(notice.lane / 3) * 49;
    const y = 23 - skyExtra + (notice.lane % 3) * 32;
    ctx.translate(x, y - (reduceMotion ? 0 : age * 9));
    ctx.globalAlpha = Math.min(1, (1 - age) * 4);
    ctx.fillStyle = notice.text.startsWith("−")
      ? "#cc1644"
      : notice.text === "免疫"
        ? "#7131bc"
        : "#007954";
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-22, -10, 44, 20, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "900 14px sans-serif";
    ctx.fillText(notice.text, 0, 1);
    ctx.restore();
  }

  // Only active gameplay advances elapsed time. Keep the cover in full color.
  function updateColor() {
    const saturation = Math.min(1, state.game.elapsed / colorDuration);
    stage.style.filter = saturation >= 1 ? "none" : "saturate(" + saturation.toFixed(4) + ")";
  }

  function render() {
    if (state.mode === "menu") return;
    if (state.mode === "running") updateColor();
    background(ctx);
    for (const item of state.game.objects) {
      const x = state.game.itemX(item);
      const y = state.game.itemY(item);
      if (item.flight && !reduceMotion) {
        ctx.save();
        ctx.strokeStyle = "#ed3755";
        ctx.lineWidth = 1.6;
        ctx.lineCap = "round";
        const cx = x + item.w / 2;
        const cy = y + item.h / 2;
        ctx.beginPath();
        ctx.moveTo(cx + 16, cy - 4);
        ctx.lineTo(cx + 32, cy - 6);
        ctx.moveTo(cx + 16, cy + 2);
        ctx.lineTo(cx + 25, cy + 1);
        ctx.stroke();
        ctx.restore();
      }
      if (item.type === "brick") {
        const name = item.h < 23 ? "low" : item.h < 35 ? "medium" : "high";
        ctx.drawImage(sprites[name], x, y, item.w, item.h);
      } else {
        const tile = sprites[item.type];
        const h = Math.min(item.h, (item.w * tile.height) / tile.width);
        ctx.drawImage(tile, x, y + item.h - h, item.w, h);
      }
    }
    drawRunner();
    drawCombo();
    for (const notice of state.game.notices) drawScoreNotice(notice);
    for (const part of [...state.game.sparks, ...state.confetti]) {
      ctx.fillStyle = part.color;
      ctx.fillRect(part.x, part.y, 3, 3);
    }
  }

  return { render, updateColor };
};
