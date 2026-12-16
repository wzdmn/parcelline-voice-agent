(function () {
  "use strict";
  const {START, STEP, ROUNDS, replay} = ParcelQueue;
  const $ = id => document.getElementById("q-" + id);
  const clock = minute => ParcelOps.time(minute).slice(-5);
  const ids = rows => rows.map(r => r.id).join("、") || "无";
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  function lane(key, plan) {
    $(key+"-count").textContent = "已受理 " + plan.accepted + " 票";
    $(key+"-stats").textContent = "待排 " + plan.waiting.length + " · 过窗 " + plan.expired +
      " · 拒单 " + plan.refused + " · 核验 " + plan.review;
    const slots = $(key+"-slots");
    slots.replaceChildren();
    for (let i=0; i<ROUNDS; i++) {
      const run = plan.history[i], current = i === plan.history.length;
      const item = node("li", "", run ? "" : current ? "q-current" : "q-future");
      item.append(node("time", clock(START + i*STEP)));
      if (!run) item.append(node("span",current ? "下一轮" : "·"));
      else if (!run.ids.length) item.append(node("span","空闲"));
      else for (const id of run.ids) {
        const refused = plan.rows.find(row => row.id === id).state === "refused";
        item.append(node("span",refused ? id + " 拒" : id,refused ? "q-refused" : ""));
      }
      slots.append(item);
    }
  }
  function outcome(row, now) {
    if (row.state === "review") return "人工核验";
    if (row.state === "expired") return "已过窗 · 待改约";
    if (row.state === "waiting") return "余 " + (row.latest - now) + " 分钟";
    return clock(row.receipt) + (row.state === "accepted" ? " 受理" : " 拒单");
  }
  function audit({fifo, risk}) {
    $("audit").replaceChildren();
    fifo.rows.forEach((row, i) => {
      const tr = node("tr");
      const values = [row.id + " / " + clock(row.arrived), clock(row.promise), row.lead + " 分钟",
        row.latest === null ? "不放行" : clock(row.latest), outcome(row,fifo.now), outcome(risk.rows[i],risk.now)];
      for (const text of values) tr.append(node("td",text));
      $("audit").append(tr);
    });
  }
  function explain({fifo, risk, rounds, capacity, delta, riskOnly, fifoOnly}) {
    if (rounds === ROUNDS) {
      const diff = delta === 0 ? "两种排法受理量相同" :
        "余量优先" + (delta > 0 ? "多" : "少") + "受理 " + Math.abs(delta) + " 票";
      $("result").textContent = "16:00 截单，" + diff + "。";
      const only = "只在余量优先受理：" + (riskOnly.join("、") || "无") +
        "；只在先到先办受理：" + (fifoOnly.join("、") || "无") + "。";
      const first = fifo.rows.find(r => r.id === "Q01"), later = risk.rows.find(r => r.id === "Q01");
      const lag = later.receipt - first.receipt;
      $("why").textContent = capacity === 0 ? "没有名额。两组都没有申请，过窗票转人工跟进。" :
        only + (lag > 0 ? "老单 Q01 在余量优先下多等 " + lag + " 分钟才收到回执。" : "");
      return;
    }
    if (capacity === 0 || (!fifo.next.length && !risk.next.length)) {
      $("result").textContent = capacity === 0 ? "本轮没有名额，只推进时钟。" : "两组均无可排的票。";
      $("why").textContent = "过窗和待核验的票不占申请名额，也不会自动结案。";
      return;
    }
    $("result").textContent = "本轮拟申请：先到先办 " + ids(fifo.next) + "；余量优先 " + ids(risk.next) + "。";
    const first = risk.next[0];
    if (!first) {
      $("why").textContent = "余量优先组已无能赶上原承诺的待排票。";
      return;
    }
    const slack = first.latest - risk.now;
    $("why").textContent = first.id + " 承诺 " + clock(first.promise) + "，预计需 " + first.lead +
      " 分钟，最晚 " + clock(first.latest) + " 申请。还剩 " + slack + " 分钟" +
      (slack < STEP ? "，再等一轮就来不及了。" : "。余量相同，先办入队早的。");
  }
  let active;
  function render(rounds) {
    const view = replay({rounds, capacity:Number($("capacity").value), scenario:$("scenario").value});
    active = view;
    $("clock").textContent = clock(view.risk.now) + " · 已跑 " + rounds + "/" + ROUNDS + " 轮";
    lane("fifo",view.fifo);
    lane("risk",view.risk);
    audit(view);
    explain(view);
    $("held").textContent = "Q00 开始时已过窗，待人工改约。Q07 跨区、Q08 授权不明，先人工核验。";
    $("step").disabled = $("finish").disabled = rounds === ROUNDS;
    // Handlers are bound to the view that rendered them. Delayed events from an
    // older replay cannot apply twice or change a new scenario's clock.
    const go = target => () => { if (active === view && rounds < ROUNDS) render(target); };
    $("step").onclick = go(rounds + 1);
    $("finish").onclick = go(ROUNDS);
  }
  $("capacity").value = "1";
  $("scenario").value = "normal";
  $("capacity").onchange = $("scenario").onchange = $("reset").onclick = () => render(0);
  render(0);
})();
