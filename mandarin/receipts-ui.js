(function (root) {
  "use strict";
  const R = root.ParcelReceipts, $ = id => document.getElementById("r-" + id);
  const text = (id, value) => { $(id).textContent = value; };
  const node = (tag, value) => {
    const el = document.createElement(tag); el.textContent = value; return el;
  };
  const times = e => e.at === e.received ? R.clock(e.at)
    : "发生 " + R.clock(e.at) + " · 收到 " + R.clock(e.received);
  const describe = e => e.label + "（" + times(e) + "）：" + e.result + "。";
  function address(s) {
    return s.owner + (s.due === null ? "" : " · " + R.clock(s.due) + " 前") + "｜" + s.task;
  }
  function message(s, ticket) {
    const latest = s.log.at(-1);
    const evidence = s.seen.find(e => e.request === s.request && e.kind === "accept");
    return ["【模拟交接】" + (ticket?.id || "示例 R01") + " · 当前申请 " + s.request,
      "原承诺 今日 20:00 前 · " + s.status + (s.eta ? " · " + s.eta : ""),
      s.voidAt == null ? "" : "撤销凭证 A-CANCEL · " + R.clock(s.voidAt),
      evidence ? "接单回执 " + evidence.id + " · " + times(evidence) : "",
      "最近记录：" + describe(latest), address(s), "客户说明：" + s.customer].filter(Boolean).join("\n");
  }

  let sandbox = [], revision = 0;
  function show(ticket, apply) {
    const myRevision = ++revision;
    const bound = ticket?.scene === "today" && ticket.history[1] === "request" &&
      (ticket.history.length === 2 || ticket.history[2] === "follow");
    const s = R.replay(bound ? ticket.history.slice(3) : sandbox);
    const active = bound ? ticket : null;
    const latest = s.log.at(-1);
    text("mode", (bound ? "正在跟进本机工单 " + ticket.id + "，操作会保存。" : "独立演练 R01，不改本机工单。") +
      "客户已确认，15:20 提交申请 A。原承诺今日 20:00 前，等回执 10 分钟。");
    text("clock", "模拟 " + R.clock(s.now));
    $("brief").className = "r-brief" + (s.accepted && s.phase !== "failed" ? " r-ok" : "");
    text("owner", s.owner + (s.due === null ? "" : " · 下次跟进 " + R.clock(s.due)));
    text("status", s.request + " 单 · " + s.status);
    text("task", s.task);
    text("sent", String(s.applications));
    text("accepted", String(Number(s.accepted)));
    text("signed", String(Number(s.signed)));
    text("last", describe(latest));
    text("customer", "可对客户说：「" + s.customer + "」");
    text("error","");
    text("hint", s.phase === "waiting" && s.request === "A" ? "建议先试「仍未回复」，再点「收到迟到的接单回执」。" :
      s.options.length ? "所有操作均为模拟。受理不等于签收，改约不覆盖原承诺。" :
      s.signed ? "演练结束。只有这一条模拟签收才计入结案。" : "模拟到此暂停。此票仍未结案，可展开下方交接单。");
    text("note", message(s, active));
    $("log").replaceChildren();
    for (const e of s.log) {
      const row = node("li","");
      row.append(node("small",times(e) + " · " + e.actor),node("span",e.label + " · " + e.result));
      $("log").append(row);
    }
    $("actions").replaceChildren();
    function button(label, css, action) {
      const b = node("button",label);
      b.type = "button"; b.className = css;
      b.onclick = () => {
        if (revision !== myRevision) return;
        if (action() !== false) $("status").focus({preventScroll:true});
        else text("error","这一步没有保存。请检查本机存储并重新打开工单。");
      };
      $("actions").append(b);
    }
    s.options.forEach(({code,label},i) => button(label,i===0 ? "primary" : "",() => {
      if (bound) return apply(ticket,code);
      sandbox = [...sandbox,code];
      show(null,apply);
    }));
    if (!bound && sandbox.length) button("重来","quiet",() => { sandbox = []; show(null,apply); });
  }

  for (const [label,codes] of [
    ["回执按时",["onTime"]],
    ["回执晚到",["timeout","late","duplicate","scan","verify"]],
    ["始终无回音",["timeout","silent","handover"]]
  ]) {
    const s = R.replay(codes);
    $("cases").append(node("li",label + " · " + R.clock(s.now) + "：" + s.status + "。"
      + s.applications + " 次申请，" + Number(s.accepted) + " 次核实受理，" + Number(s.signed) + " 次签收。"));
  }
  root.ParcelReceiptView = {show};
})(globalThis);
