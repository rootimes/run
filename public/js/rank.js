"use strict";

window.Runner.rank = function ({ $, state, storage, sharedRank, setNote, format, reduceMotion, show, pauseRun, returnHome }) {
  const { records } = storage;

  async function rankRequest(path, body) {
    const response = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (response.ok) return response.json();
    const message = response.status === 429
      ? "操作太頻繁，請在 " + (response.headers.get("Retry-After") || 60) + " 秒後再試。"
      : (await response.json()).error;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  // Walk a sorted snapshot only once. Losing points never repeats an announcement.
  function trackOvertakes(scores) {
    const notice = $("overtake");
    let passed = 0;
    let count = 0;
    let until = 0;
    let topTenUntil = 0;
    let previous = 0;
    notice.hidden = true;
    return (score, elapsed) => {
      if (elapsed >= until || score < previous) {
        if (!notice.hidden) notice.hidden = true;
        count = 0;
        topTenUntil = 0;
      }
      previous = score;
      const before = passed;
      while (passed < scores.length && score > scores[passed]) passed++;
      if (before === passed) return;
      const place = scores.length - passed + 1;
      // Only announce a real crossing. The high-water mark also handles tied scores.
      if (scores.length - before >= 10 && place <= 10) topTenUntil = elapsed + 2.4;
      const topTen = elapsed < topTenUntil;
      count += passed - before;
      until = Math.max(topTenUntil, elapsed + 1.6);
      notice.classList.toggle("top-ten", topTen);
      const message = topTen ? "進入前 10 名！" : "超越 " + format(count) + " 人";
      notice.textContent = message + " · 暫居第 " + format(place) + " 名";
      notice.hidden = false;
    };
  }

  function submitResult() {
    if (state.game.entry && !state.game.submission) state.game.submission = saveResult(state.game);
  }

  async function saveResult(run) {
    run.canResubmit = false;
    $("resubmit").hidden = true;
    $("result-home").hidden = true;
    $("result-board").disabled = true;
    setNote("submit-status", "正在送出成績…");
    try {
      await rankRequest("/scores", { id: run.runId, score: run.entry.score });
      if (state.game === run) setNote("submit-status", "成績已登錄。");
    } catch (error) {
      run.canResubmit = ![400, 404, 409, 422].includes(error.status);
      if (state.game === run) {
        setNote("submit-status", error.status ? error.message : "未能確認送出結果，可重送這一局。");
        $("resubmit").hidden = !run.canResubmit;
        $("result-home").hidden = false;
      }
    } finally {
      run.submission = null;
      if (state.game === run) $("result-board").disabled = false;
    }
  }
  $("resubmit").addEventListener("click", submitResult);

  let rankView = 0;
  const pager = $("rank-pages");
  const prev = $("rank-prev");
  const next = $("rank-next");
  const award = $("rank-award");

  // Draw over the dimmer in stage coordinates, including on rotated phones.
  function launchConfetti() {
    const canvas = document.createElement("canvas");
    canvas.className = "rank-confetti";
    canvas.setAttribute("aria-hidden", "true");
    $("overlay").append(canvas);
    const width = canvas.width = canvas.clientWidth;
    const height = canvas.height = canvas.clientHeight;
    const ctx = canvas.getContext("2d");
    const colors = ["#ff487e", "#ffd326", "#5bffff", "#fff", "#ac83ff", "#8bff91"];
    const range = (min, max) => min + Math.random() * (max - min);
    const pieces = Array.from({ length: 112 }, (_, i) => ({
      side: i % 2 ? 1 : -1,
      delay: (i < 72 ? 0 : 0.45) + range(0, 0.12),
      speed: range(0.09, 0.48),
      lift: range(1.7, 2.36),
      spin: range(5, 13),
      size: range(6, 13),
      color: colors[Math.floor(Math.random() * colors.length)],
    }));
    const start = performance.now();
    function draw(now) {
      const age = (now - start) / 1000;
      if (state.mode !== "ranking" || award.hidden || age > 2.6) {
        canvas.remove();
        return;
      }
      ctx.clearRect(0, 0, width, height);
      for (const part of pieces) {
        const t = age - part.delay;
        if (t < 0) continue;
        const angle = t * part.spin;
        const x = part.side * (width * (part.speed * t - 0.48) + 9 * Math.sin(angle));
        const y = height * (0.9 - part.lift * t + 1.3 * t * t);
        if (y > height + 12) continue;
        ctx.save();
        ctx.translate(width / 2 + x, y);
        ctx.rotate(angle * part.side);
        ctx.scale(part.size, part.size * Math.cos(angle * 1.4));
        ctx.fillStyle = part.color;
        ctx.fillRect(-0.5, -0.25, 1, 0.5);
        ctx.restore();
      }
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  }

  function celebrate(place, score) {
    $("award-title").textContent = place === 1 ? "勇奪冠軍！" : place <= 3 ? "榮登前三！" :
      place <= 10 ? "挺進前十！" : "恭喜上榜！";
    $("award-place").textContent = format(place);
    $("award-score").textContent = format(score);
    award.hidden = false;
    if (!reduceMotion) launchConfetti();
  }

  function readPage(page, entry) {
    if (sharedRank) {
      const query = !page && entry ? "entry=" + encodeURIComponent(entry.id) : "page=" + (page || 1);
      return rankRequest("/rank?" + query);
    }
    const { rankPageSize: size } = window.Runner.rules;
    const index = entry ? records.ranks.findIndex(rank => rank.id === entry.id) : -1;
    const pages = Math.max(1, Math.ceil(records.ranks.length / size));
    page = Math.min(page || Math.floor(Math.max(0, index) / size) + 1, pages);
    const offset = (page - 1) * size;
    return { page, pages, offset, entries: records.ranks.slice(offset, offset + size) };
  }

  function showRanks(entry = state.mode === "result" ? state.game.entry : null) {
    if (state.mode === "running") pauseRun();
    state.returnFromRanks = state.mode;
    award.hidden = true;
    $("rank-retry").hidden = state.mode !== "result";
    show("ranking");
    $("rank-rows").replaceChildren();
    pager.hidden = true;
    $("share-ranks").disabled = true;
    return loadPage(entry);
  }

  async function loadPage(entry, requested) {
    const view = ++rankView;
    const current = () => view === rankView && state.mode === "ranking";
    const rows = $("rank-rows");
    const wasFirst = prev.disabled;
    const wasLast = next.disabled;
    prev.disabled = next.disabled = true;
    let resultPage;
    try {
      if (sharedRank) setNote("ranks-note", "正在讀取排行榜…");
      if (entry && state.game.submission) await state.game.submission;
      if (!current()) return;
      resultPage = await readPage(requested, entry);
    } catch {
      if (!current()) return;
      prev.disabled = wasFirst;
      next.disabled = wasLast;
      setNote("ranks-note", requested ? "讀取失敗，請再試一次。" : "讀取失敗，請返回後再試一次。");
      return;
    }
    if (!current()) return;
    const { page, pages, offset, entries: ranks } = resultPage;
    pager.hidden = pages <= 1;
    prev.disabled = page <= 1;
    next.disabled = page >= pages;
    prev.onclick = () => loadPage(entry, page - 1);
    next.onclick = () => loadPage(entry, page + 1);
    $("rank-page").textContent = page + " / " + pages;
    $("share-ranks").disabled = false;
    rows.replaceChildren();
    ranks.forEach((rank, index) => {
      const row = rows.insertRow();
      const position = offset + index + 1;
      if (position <= 3) row.classList.add("medal", "place-" + position);
      if (rank.id === entry?.id) row.classList.add("new-entry");
      for (const value of [position, rank.name, rank.room || "—", rank.score]) {
        row.insertCell().textContent = typeof value === "number" ? format(value) : value;
      }
    });
    if (ranks.length === 0) {
      const cell = rows.insertRow().insertCell();
      cell.colSpan = 4;
      cell.className = "empty";
      cell.textContent = "先跑一局，就能登錄成績。";
    }
    setNote("ranks-note", sharedRank ? "同班同名只列最高分。" :
      storage.available ? "" : "瀏覽器儲存不可用，成績僅保留在此頁面。");
    // A submitted run only wins a place if it is this player's best entry.
    const index = ranks.findIndex(rank => rank.id === entry?.id);
    const place = index < 0 ? 0 : offset + index + 1;
    if (!requested && place) celebrate(place, ranks[index].score);
    const list = document.querySelector(".ranking-scroll");
    list.scrollTop = 0;
    const selected = rows.querySelector(".new-entry");
    if (selected) list.scrollTop = Math.max(0, selected.offsetTop - list.clientHeight / 2);

    if (requested) return;
    const result =
      state.returnFromRanks === "menu"
        ? records.best
          ? "這台裝置的最高分是 " + format(records.best) + " 分！"
          : ""
        : "我本局跑了 " +
          format(state.game.score()) +
          " 分" +
          (place ? "，排行榜第 " + place + " 名！" : "！");
    $("share-ranks").dataset.message = "《進擊！葉雨彤 2 號》" + result + "一起來挑戰校園跑酷吧！";
  }

  function closeRanks() {
    if (state.returnFromRanks === "result" && !state.game.canResubmit && !state.game.submission) {
      returnHome();
    } else {
      show(state.returnFromRanks);
    }
  }

  $("show-ranks").addEventListener("click", () => {
    if (state.mode === "ranking") closeRanks();
    else showRanks();
  });
  function showShareDialog(title, message) {
    $("share-title").textContent = title;
    $("share-text").value = message;
    $("copy-status").textContent = "複製後，就能貼到 LINE 或其他聊天視窗。";
    $("share-dialog").showModal();
  }
  $("invite").addEventListener("click", () => {
    showShareDialog("找朋友一起玩", "一起玩《進擊！葉雨彤 2 號》，看看誰能跑得更遠！\nhttps://yutong.wkzlife.com/");
  });
  $("share-ranks").addEventListener("click", () => {
    const text = $("share-ranks").dataset.message;
    const link = /^https?:$/.test(location.protocol)
      ? "\n" + location.origin + location.pathname
      : "";
    showShareDialog("分享成績", text.replace("》", "》\n").replace("！一起", "！\n一起") + link);
  });
  $("copy-share").addEventListener("click", async () => {
    const field = $("share-text");
    try {
      await navigator.clipboard.writeText(field.value);
      $("copy-status").textContent = "已複製，可以貼上了！";
    } catch {
      field.focus();
      field.select();
      field.setSelectionRange(0, field.value.length);
      $("copy-status").textContent = "請長按選取的文字複製，或按 Ctrl+C／⌘C。";
    }
  });
  $("close-ranks").addEventListener("click", closeRanks);
  $("result-board").addEventListener("click", () => showRanks());

  return { rankRequest, submitResult, showRanks, closeRanks, trackOvertakes };
};
