(() => {
  "use strict";
  const F = globalThis.ParcelFlow, O = globalThis.ParcelOps, C = globalThis.ParcelCases;
  const $ = id => document.getElementById(id);
  const node = (tag, text, className = "") => {
    const el = document.createElement(tag);
    el.textContent = text; el.className = className;
    return el;
  };
  const key = "parcelline.mandarin.demo.v2", oldKey = "parcelline.mandarin.demo.v1";
  const read = () => O.restore(JSON.parse(localStorage.getItem(key) || "[]"));
  function legacy() {
    // Old receipts were not checked for carrier eligibility. Never upgrade them into actions.
    try {
      const rows = JSON.parse(localStorage.getItem(oldKey) || "[]");
      return Array.isArray(rows) ? rows.filter(x => x && /^PL-[A-Z0-9-]{4,30}$/.test(x.id)
        && /^[0-9]{1,5}[A-H]?$/.test(x.unit) && Number.isSafeInteger(x.at)).slice(0,20) : [];
    } catch { return []; }
  }
  const write = tickets => localStorage.setItem(key, JSON.stringify(tickets.slice(0,20)));
  let scene = "today", state = F.fresh(), activeId = null;
  const plan = () => O.decide(O.scenes[scene]);
  function start(action, unit) {
    if (activeId) throw new Error("Already created");
    const suffix = globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2,8);
    const ticket = O.start({scene, action, unit, id:"PL-" + suffix.toUpperCase().slice(0,14), at:Date.now()});
    write([ticket,...read()]);
    activeId = ticket.id;
    return ticket;
  }
  function move(ticket, code, transition = O.advance) {
    try {
      const rows = read(), i = rows.findIndex(row => row.id === ticket.id);
      if (i < 0 || rows[i].id !== activeId || JSON.stringify(rows[i]) !== JSON.stringify(ticket))
        throw new Error("Stale action");
      rows[i] = transition(rows[i], code);
      write(rows);
      render();
      return true;
    } catch {
      $("tracking-error").textContent = "未能推进。请从本机工单重新打开该轮演练，并检查存储权限。";
      return false;
    }
  }

  let active = null, speechAllowed = false;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic = $("mic"), available = !!Recognition && window.isSecureContext;
  mic.disabled = !available;
  const status = s => { $("mic-status").textContent = s; };
  function stopAudio() {
    const old = active;
    active = null;
    old?.abort();
    window.speechSynthesis?.cancel();
    mic.textContent = "开始说话";
    status(available ? "普通话识别结果只填入输入框，不自动发送。" : "当前环境不支持语音识别，请打字。语音需支持麦克风的 HTTPS 浏览器。");
  }
  function speak(text) {
    if (!$("speak").checked || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    try {
      const utterance = new SpeechSynthesisUtterance(text.replace(/[0-9]+[A-H]?/g,s=>s.split("").join(" ")));
      utterance.lang = "zh-CN";
      const voices = window.speechSynthesis.getVoices();
      const voice = voices.find(v => /^zh[-_]CN$/i.test(v.lang) && v.localService) || voices.find(v => /^zh[-_]CN$/i.test(v.lang));
      if (voice) utterance.voice = voice;
      window.speechSynthesis.speak(utterance);
    } catch { status("无法播报，请查看文字回复。"); }
  }
  mic.onclick = () => {
    if (!available || activeId || plan().route === "review") return;
    if (active) { active.stop(); return; }
    if (!speechAllowed && !window.confirm("语音可能由浏览器语音服务商处理。请只说演示门牌号。允许开始吗？")) return;
    speechAllowed = true;
    stopAudio();
    try {
      const rec = new Recognition(); active = rec;
      rec.lang = "zh-CN"; rec.continuous = false; rec.interimResults = false; rec.maxAlternatives = 1;
      rec.onstart = () => {
        if (active !== rec) return;
        mic.textContent = "停止聆听"; status("正在听，请只说演示门牌号。");
      };
      rec.onresult = e => {
        if (active !== rec) return;
        const text = e.results[e.resultIndex]?.[0]?.transcript?.trim();
        if (text) {
          $("utterance").value = text.slice(0,160);
          status("已填入识别结果，请检查后点「发送」。");
        } else status("没有识别到内容，请重试或打字。");
      };
      rec.onerror = e => {
        if (active !== rec) return;
        const error = {"not-allowed":"麦克风权限未开启", "audio-capture":"找不到麦克风",
          network:"语音服务当前不可用", "no-speech":"没有听到语音", "language-not-supported":"当前服务不支持普通话"};
        status((error[e.error] || "未完成识别") + "，可重试或直接打字。");
      };
      rec.onend = () => {
        if (active !== rec) return;
        active = null; mic.textContent = "开始说话";
        if ($("mic-status").textContent.startsWith("正在听")) status("识别已结束，未收到文字。");
      };
      rec.start();
    } catch { active = null; status("无法启动语音识别，请直接打字。"); }
  };
  function message(role, text) {
    const p = node("p","","bubble " + role);
    p.append(node("span", role === "bot" ? "配送助手" : "你", "role"), document.createTextNode(text));
    $("chat").append(p); $("chat").scrollTop = $("chat").scrollHeight;
  }
  function track(ticket) {
    const box = $("progress"), actions = $("actions");
    box.replaceChildren(); actions.replaceChildren();
    const manual = plan().route === "review";
    if (!ticket) {
      $("state").textContent = manual ? "需核验" : "待确认";
      box.append(node("h3", manual ? "暂停自动处理" : "等待门牌确认"),
        node("p", manual ? "负责人：人工客服。转核验后只跟踪处理结果。" : "负责人：收件人。先在客户沟通中核对门牌和窗口。", "sub"));
      const list = node("ol","","track");
      const route = manual ? ["人工核验","未通过则保留未结异常"] : ["客户已确认","站点待接单","承运商已受理","模拟签收或未解决"];
      for (const item of route) list.append(node("li", item, "future"));
      box.append(list);
      return;
    }
    const {current,events,options,receipt} = O.inspect(ticket);
    if (receipt || current.code === "request" || current.code === "unresolved") {
      $("route").textContent = current.name;
      $("reason").textContent = current.hint;
      $("eta-label").textContent = receipt?.eta ? "已受理窗口 · 模拟" : "派送安排 · 模拟";
      $("eta").textContent = receipt?.eta || "暂无已确认窗口";
    } else if (current.code === "accept" || current.code === "signed") {
      $("eta-label").textContent = "已受理窗口 · 模拟";
    }
    $("state").textContent = current.name;
    box.append(node("p", ticket.id + (ticket.unit ? " · 门牌 " + ticket.unit : " · 未补录"), "sub"),
      node("h3", current.code === "signed" ? "本轮模拟已结案" : "负责人：" + current.owner),
      node("p", current.hint, "sub"));
    const list = node("ol","","track");
    for (const event of events) {
      const item = node("li",""), text = node("span",event.name);
      text.append(node("small",event.actor + (event.reason ? " · " + event.reason : "")));
      item.append(text,node("time",event.time)); list.append(item);
    }
    box.append(list);
    for (const [code,label] of options) {
      const button = node("button", label, code === "unresolved" ? "" : "primary");
      button.type = "button";
      button.onclick = () => move(ticket,code);
      actions.append(button);
    }
    if (ticket.scene === "today" && (current.code === "request" || receipt)) {
      const button = node("button",receipt ? "查看本票回执与交接" : "10 分钟未回，转入跟进");
      button.type = "button";
      button.onclick = () => {
        if (!receipt && !move(ticket,"timeout",O.follow)) return;
        $("receipts").focus({preventScroll:true});
        $("receipts").scrollIntoView({block:"start"});
      };
      actions.append(button);
    }
  }
  function render() {
    const decision = plan(), manual = decision.route === "review";
    const currentScene = O.scenes[scene];
    document.querySelectorAll("[data-scene]").forEach(b => b.setAttribute("aria-pressed",String(b.dataset.scene === scene)));
    $("plan").className = "decision" + (decision.route === "today" ? "" : " caution");
    $("facts").textContent = O.time(currentScene.at) + " · 包裹在站 · " + (currentScene.sameZone ? "同区" : "跨区")
      + " · " + (currentScene.authorized ? "已授权" : "授权待核验");
    $("route").textContent = "处置建议：" + decision.label;
    $("reason").textContent = decision.reason; $("eta").textContent = decision.eta;
    $("eta-label").textContent = manual ? "派送安排 · 模拟" : "拟申请窗口 · 模拟";
    $("manual").hidden = !manual || !!activeId;
    $("collect").hidden = manual || !!activeId;
    $("pending").hidden = !state.pending;
    $("proposed").textContent = state.pending || "";
    $("consent").textContent = "我同意申请 " + decision.eta + " 重派。此处只确认信息。";
    $("next").hidden = !activeId;
    $("tickets").replaceChildren();
    $("tracking-error").textContent = "";
    let rows = [];
    try { rows = read(); }
    catch { $("error").textContent = "本机存储不可用，不能保存模拟工单。"; }
    const old = legacy();
    $("count").textContent = String(rows.length + old.length);
    $("clear").hidden = !(rows.length + old.length);
    const activeTicket = rows.find(t => t.id === activeId);
    track(activeTicket);
    globalThis.ParcelReceiptView.show(activeTicket,(ticket,code) => move(ticket,code,O.follow));
    for (const row of rows) {
      const {current} = O.inspect(row);
      const b = node("button","");
      b.type = "button"; b.setAttribute("aria-pressed",String(row.id === activeId));
      b.append(node("strong", O.scenes[row.scene].label + " · " + current.name),
        node("small", (row.unit ? "门牌 " + row.unit : "待核验") + " · " + row.id, "sub"),
        node("small","演练创建于 " + new Date(row.at).toLocaleString("zh-CN"),"sub"));
      b.onclick = () => { open(row.scene,row); focusCase(); };
      $("tickets").append(b);
    }
    for (const row of old) $("tickets").append(node("p", "v1 只读 · " + row.id + " · 门牌 " + row.unit,"sub"));
    if (!rows.length && !old.length) $("tickets").append(node("p","暂无记录。试试输入「五零二」并确认。","sub"));
  }
  function focusCase() { $("outcome").focus({preventScroll:true}); $("outcome").scrollIntoView({block:"nearest"}); }
  function open(name, ticket = null) {
    stopAudio();
    scene = name; state = F.fresh(); activeId = ticket?.id || null;
    $("utterance").value = ""; $("error").textContent = ""; $("chat").replaceChildren();
    if (ticket) message("bot", ticket.unit ? "已确认门牌 " + ticket.unit + "，请查看模拟履约进度。" : "此轮仅转人工核验，没有提交新地址。");
    else if (plan().route === "review") message("bot", "这票不能直接改址。请转人工核验，无需提供新门牌号。");
    else message("bot", F.START);
    render();
  }
  function submit(text) {
    if (activeId || plan().route === "review" || !String(text).trim()) return;
    stopAudio();
    $("utterance").value = "";
    message("user", text);
    const next = F.reduce(state, text, unit => start("confirm",unit));
    state = next.state;
    const reply = next.text + (state.pending ? "拟申请的窗口为" + plan().eta + "，还需承运商受理。" : "");
    message("bot",reply); render(); speak(reply);
    if (next.ticket) focusCase();
  }
  $("form").addEventListener("submit",e => { e.preventDefault(); submit($("utterance").value); });
  $("approve").onclick = () => {
    if (active || $("utterance").value.trim()) {
      status("还有未发送的输入，请先核对并发送，或清空输入框。"); $("utterance").focus(); return;
    }
    submit("确认修改");
  };
  $("reject").onclick = () => submit("取消");
  document.querySelectorAll("[data-utterance]").forEach(b => b.onclick = () => submit(b.dataset.utterance));
  document.querySelectorAll("[data-scene]").forEach(b => b.onclick = () => open(b.dataset.scene));
  $("next").onclick = $("reset").onclick = () => open(scene);
  $("refer").onclick = () => {
    if (activeId || plan().route !== "review") return;
    try { start("review",null); }
    catch { $("error").textContent = "未能保存核验单，请检查浏览器存储权限。"; return; }
    message("bot","已创建模拟核验单，未修改门牌或申请重派。");
    render(); focusCase();
  };
  $("clear").onclick = () => {
    if (!window.confirm("清除当前浏览器全部 ParcelLine 中文模拟工单，包括旧版？")) return;
    try { localStorage.removeItem(key); localStorage.removeItem(oldKey); open(scene); }
    catch { $("error").textContent = "无法清除本机记录。"; }
  };
  function compare() {
    const delay = Number($("delay").value);
    const {total,restricted,matches,baseline:a,policy:b,details} = C.evaluate(delay);
    function row(id,values) {
      const tr = node("tr","");
      values.forEach((v,i) => tr.append(node(i ? "td" : "th",v)));
      $(id).append(tr);
    }
    $("metrics").replaceChildren(); $("audit").replaceChildren();
    const rate = n => n + "/" + restricted + " (" + (100*n/restricted).toFixed(0) + "%)";
    row("metrics",["误放率",rate(a.unsafe),rate(b.unsafe)]);
    row("metrics",["人工工单",a.manual+" 票",b.manual+" 票"]);
    row("metrics",["超时未关闭",a.open+" 票",b.open+" 票"]);
    $("delta").textContent = "规则与预期相符 " + matches + "/" + total + "。假设人工耗时 " + delay + " 分钟，"
      + (a.open === b.open ? "两组超时未关闭量相同。" : "规则组超时未关闭少 " + (a.open-b.open) + " 票。") + "仅为模拟结果。";
    const name = route => O.windows[route].label;
    const statusOf = result => name(result.route) + (result.open ? " · 未结" : " · 已结");
    for (const c of details) row("audit",[c.id+" / "+c.clock,C.labels[c.scenario] + (c.failed ? " · 重派失败" : ""),
      name(c.expected),statusOf(c.baseline),statusOf(c.policy)]);
  }
  $("delay").onchange = compare;
  open("today"); compare();
})();
