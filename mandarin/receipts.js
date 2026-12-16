/* Synthetic, per-ticket exercise. Actions, not user-supplied statuses, are replayed.
 * Minutes use ParcelOps' local demo clock; no network, wall clock, or dispatch. */
(function (root) {
  "use strict";
  const {scenes, windows, CUTOFF, DEADLINE, time} = root.ParcelOps;
  const START = scenes.today.at, WAIT = 10, CHECK = 15;
  const clock = at => time(at).replace("今日 ", "");
  const slot = id => id === "A" ? windows.today : windows.next;
  const assert = ok => { if (!ok) throw new Error("Invalid receipt history"); };

  // "Received" is when this station knew. A pre-timeout event arriving after
  // escalation must not retroactively bypass the manual reconciliation.
  function classify(state, receipt) {
    const {request, kind, id, at, received} = receipt;
    assert(["A", "B"].includes(request) && ["accept", "scan"].includes(kind));
    assert(typeof id === "string" && id.length && Number.isInteger(at) && Number.isInteger(received));
    assert(at >= START && at <= received && received >= state.now);
    const prior = state.seen.find(r => r.id === id);
    if (prior) {
      assert(prior.request === request && prior.kind === kind && prior.at === at);
      return "duplicate";
    }
    if (request !== state.request) {
      // A late notification dated BEFORE the verified cancellation is historical.
      // No way to infer the fate of B from A, or silently resolve a contradiction.
      assert(request === "A" && state.voidAt != null && at < state.voidAt);
      return "superseded";
    }
    assert(at >= state.submitted);
    if (kind === "scan") return "scan";
    if (state.phase === "waiting" && received <= state.submitted + WAIT) return "accept";
    return "check";
  }

  function options(s) {
    const items = [];
    const add = (code, label) => items.push({code, label});
    if (s.phase === "waiting") {
      if (s.request === "B" && !s.oldSeen) add("old", "收到已撤销的 A 单旧回执");
      add("timeout", "等到 " + clock(s.submitted + WAIT) + "，仍未回复");
      add("onTime", "模拟按时受理");
    } else if (s.phase === "checking") {
      add("late", "收到迟到的接单回执");
      add("silent", "到复核点仍无回复");
    } else if (s.phase === "lead") {
      if (s.request === "A") add("void", "核实 A 单已撤销");
      add("handover", "仍查不到，移交晚班");
    } else if (s.phase === "proposal") {
      add("consent", "客户同意明早窗口");
      add("decline", "客户不同意改约");
    } else if (s.phase === "consented") {
      add("submit", "提交明早申请 B");
    } else if (s.phase === "reconcile" || s.phase === "accepted") {
      if (s.phase === "reconcile") {
        add("verify", "核实原单仍有效");
        add("silent", "仍无法核实，转值班长");
      }
      if (s.phase === "accepted") {
        add("signed", "模拟签收");
        add("failed", "模拟重派失败");
      }
      if (!s.duplicated) add("duplicate", "重复收到接单回执");
      if (!s.scan) add("scan", "补到更早的在站扫描");
    }
    return items;
  }

  function describe(s) {
    const slotInfo = slot(s.request), replyBy = s.submitted + WAIT, checkBy = replyBy + CHECK;
    const follow = (status, owner, due, task, customer) => ({status, owner, due, task, customer});
    switch (s.phase) {
      case "waiting": return follow("已申请，等回执", "站点调度", replyBy,
        "核查 " + s.request + " 单。到时没回音就转异常专员，不重复提交。",
        "重派申请已提交，派送时间还需等承运商确认。");
      case "checking": return follow("回执超时，暂停补发", "异常专员", checkBy,
        "向承运商查原单是否生效。超时不代表拒单，不另派一票。",
        "暂时还没收到回复，我们正在核实原申请。");
      case "reconcile": return follow("迟到回执，待核实", "异常专员", checkBy,
        "接单发生在超时前，消息却到得晚。先核实这单是否仍有效，避免重复派送。",
        "收到了延迟的回执，正在核对派送安排。");
      case "lead": return follow("状态不明，移交值班长", "站点值班长", checkBy + CHECK,
        "联系承运商核对原单。没有撤销凭证，不能改派或承诺新时间。",
        "原申请仍在核查中，暂不改约。");
      case "handover": return follow("晚班接手，仍未解决", "晚班值班长", s.now + CHECK,
        "继续核对原单，记录承运商答复并回访客户。不要补发。",
        "暂时未能核实派送安排，我们会继续跟进。");
      case "proposal": return follow("已撤销，等客户选择", "人工客服", CUTOFF + 5,
        "A 单已核实撤销。征询客户能否改到明日 09:00–12:00，未同意不申请。",
        "原申请已撤销，可以为您申请明早的派送吗？");
      case "consented": return follow("已同意改约，尚未提交", "站点调度", CUTOFF + 5,
        "仅提交一次明早申请。新窗口还没有得到承运商确认。",
        "已记录您的改约意向，新申请还未提交。");
      case "declined": return follow("客户拒绝改约", "人工客服", s.now + CHECK,
        "记录客户诉求，另行协商。没有新的派送安排。",
        "已保留您的反馈，不会代您提交新的申请。");
      case "accepted": return follow("已受理，待签收", "配送员", s.request === "A" ? DEADLINE : 1440 + 12 * 60,
        "跟进派送结果。只有实际签收回执才能结案。",
        "承运商已受理，预计" + slotInfo.eta + " 派送。");
      case "failed": return follow("重派失败，未结案", "异常专员", s.now + CHECK,
        "核实本次失败原因，联系客户协商后续处理。", "本次重派未完成，将由专员跟进。");
      case "signed": return follow("模拟签收", "已结案", null,
        s.now > DEADLINE ? "晚于原承诺。改约没有覆盖原来的考核时间。" : "在原承诺内收到模拟签收回执。",
        "包裹已模拟签收。");
      default: throw new Error("Unknown receipt state");
    }
  }

  function record(s, at, received, label, result, actor, request = s.request) {
    assert(at <= received && received >= s.now);
    s.now = received;
    s.log.push({at, received, label, result, actor, request});
  }

  function apply(s, code) {
    assert(options(s).some(x => x.code === code));
    const request = s.request, t = s.submitted;
    const local = (minute, phase, label, result, actor) => {
      s.phase = phase;
      record(s, minute, minute, label, result, actor);
    };
    switch (code) {
      case "timeout": return local(t+WAIT,"checking","回执超时","冻结补发，转异常专员","站点调度");
      case "silent": return local(t+WAIT+CHECK,"lead","复核未果","交给站点值班长，原申请仍待核实","异常专员");
      case "handover": return local(t+WAIT+2*CHECK,"handover","交班时仍无回复","保留未结异常，不创建新单","站点值班长");
      case "void":
        s.voidAt = t+35;
        return local(s.voidAt,"proposal","核实撤销凭证 A-CANCEL","A 单失效，可征询改约意向","站点值班长");
      case "consent": return local(CUTOFF+3,"consented","客户同意改约","只确认意向，没有改派","收件人");
      case "decline": return local(CUTOFF+3,"declined","客户不同意改约","停止改派，保留未解决记录","收件人");
      case "submit":
        assert(request === "A" && s.voidAt != null && s.phase === "consented");
        s.request = "B"; s.submitted = CUTOFF+5;
        s.duplicated = s.scan = false;
        return local(s.submitted,"waiting","申请 B 已提交","明日窗口待承运商确认","站点调度");
      case "verify": return local(t+20,"accepted","查单确认 " + request + " 仍有效","沿用原申请，不重复提交","异常专员");
      case "signed": return local(slot(request).delivery,"signed","收到模拟签收凭证","本票结案","配送员");
      case "failed": return local(slot(request).delivery,"failed","重派未完成","保留未结异常","配送员");
    }
    const incoming = {
      onTime: {id:request+"-ACK", request, kind:"accept", at:t+6, received:t+WAIT},
      late: {id:request+"-ACK", request, kind:"accept", at:t+6, received:t+14},
      duplicate: {id:request+"-ACK", request, kind:"accept", at:t+6, received:s.now+1},
      scan: {id:request+"-SCAN", request, kind:"scan", at:t+2, received:s.now+1},
      old: {id:"A-ACK", request:"A", kind:"accept", at:START+6, received:t+4}
    }[code];
    const decision = classify(s,incoming);
    if (decision !== "duplicate") s.seen.push(incoming);
    if (code === "old") s.oldSeen = true;
    let result;
    switch (decision) {
      case "accept": s.phase = "accepted"; result = "在时限内收到，等待签收"; break;
      case "check": s.phase = "reconcile"; result = "已升级，须先查原单"; break;
      case "duplicate":
        if (incoming.request === s.request) s.duplicated = true;
        result = "同一回执重复到达，不重复派单"; break;
      case "scan": s.scan = true; result = "补记在站扫描，不回退处理进度"; break;
      case "superseded": result = "发生在 A 撤销前，不能用来确认 B"; break;
    }
    record(s,incoming.at,incoming.received,incoming.id,result,"承运商",incoming.request);
  }

  function replay(codes = []) {
    assert(Array.isArray(codes) && codes.length <= 18);
    const s = {now:START, submitted:START, request:"A", phase:"waiting", log:[], seen:[], voidAt:null};
    record(s, START, START, "申请 A 已提交", "客户已确认，承运商还没接单", "站点调度");
    for (const code of codes) apply(s,code);
    const accepted = ["accepted","failed","signed"].includes(s.phase);
    return {...s, ...describe(s), options:options(s), applications:s.request === "B" ? 2 : 1,
      accepted, signed:s.phase === "signed", eta:accepted && s.phase !== "failed" ? slot(s.request).eta : null,
      deadline:DEADLINE};
  }
  root.ParcelReceipts = {START, WAIT, CHECK, clock, replay, classify};
})(globalThis);
