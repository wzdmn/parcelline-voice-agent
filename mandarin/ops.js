/* No clock, network or storage here. All times are simulated local minutes from day 0. */
(function (root) {
  "use strict";
  const CUTOFF = 16 * 60, DEADLINE = 20 * 60;
  const scenes = {
    today: {label: "截单前", at: 15 * 60 + 20, atStation: true, sameZone: true, authorized: true},
    late: {label: "已截单", at: 16 * 60 + 20, atStation: true, sameZone: true, authorized: true},
    cross: {label: "跨区改址", at: 14 * 60 + 10, atStation: true, sameZone: false, authorized: true},
    authority: {label: "授权不明", at: 14 * 60 + 45, atStation: true, sameZone: true, authorized: null}
  };
  const windows = {
    today: {label: "今日重派", eta: "今日 17:00–20:00", delivery: 18 * 60 + 30},
    next: {label: "改约明日", eta: "明日 09:00–12:00", delivery: 24 * 60 + 10 * 60 + 30},
    review: {label: "人工核验", eta: "待核验，暂不承诺", delivery: null}
  };
  function time(at) {
    const minute = at % 1440;
    return (at >= 1440 ? "明日 " : "今日 ") + [Math.floor(minute / 60), minute % 60]
      .map(n => String(n).padStart(2, "0")).join(":");
  }
  // Explicit true, never truthy: an unknown or conflicting fact cannot unlock dispatch.
  function decide(facts = {}) {
    const outcome = (route, reason) => ({route, reason, ...windows[route]});
    if (facts.sameZone !== true) return outcome("review", "跨区或派区不明。请人工复核服务范围，不能只改门牌号。");
    if (facts.authorized !== true) return outcome("review", "改址授权未核实。请人工联系寄件方核验，不能直接改址。");
    if (facts.atStation !== true) return outcome("review", "未确认包裹在本站。请人工核对最新扫描记录。");
    if (!Number.isInteger(facts.at) || facts.at < 0 || facts.at >= 1440)
      return outcome("review", "缺少有效的站点时间，请人工核验。");
    if (facts.at >= CUTOFF) return outcome("next", "已过本站截单时间，今日承诺有风险。先征得客户同意，再申请明早重派。");
    return outcome("today", "包裹在站、同区且已授权。客户确认门牌后，可申请今天的重派批次。");
  }

  // A stored case is an action log. Status, owner, event times and ETA are rebuilt on every read.
  const steps = {
    confirm: {name: "客户已确认", actor: "收件人", owner: "站点调度", hint: "已核对门牌和窗口，尚未申请重派。"},
    request: {name: "站点待接单", actor: "站点调度", owner: "承运商调度", hint: "申请已提交，等待承运商回执。"},
    accept: {name: "承运商已受理", actor: "承运商调度", owner: "配送员", hint: "已接单，等待重派结果。"},
    signed: {name: "模拟签收", actor: "配送员", owner: "已结案", hint: "本轮模拟结束，不代表真实包裹已送达。"},
    review: {name: "待人工核验", actor: "站点调度", owner: "人工客服", hint: "暂不补录门牌，不提交重派申请。"},
    unresolved: {name: "未解决", actor: "异常专员", owner: "异常专员", hint: "保留为未结异常，需人工跟进，不计为签收。"}
  };
  const actions = {
    confirm: [["request", "申请重派"]],
    request: [["accept", "模拟承运商受理"], ["unresolved", "承运商拒单"]],
    accept: [["signed", "模拟签收"], ["unresolved", "重派失败"]],
    review: [["unresolved", "核验未通过"]],
    signed: [], unresolved: []
  };
  function assert(ok) { if (!ok) throw new Error("Invalid demo ticket or transition"); }
  const validUnit = unit => typeof unit === "string" && /^(?!0+(?:[A-H])?$)[0-9]{1,5}[A-H]?$/.test(unit);
  function inspect(ticket) {
    const {scene, unit, id, at, history} = ticket;
    assert(typeof scene === "string" && Object.hasOwn(scenes, scene));
    assert(typeof id === "string" && /^PL-[A-Z0-9-]{4,30}$/.test(id) && Number.isSafeInteger(at) && at > 0);
    // A follow-up can only branch from this actual, already requested same-day case.
    // Persist action codes only. Replaying the whole branch prevents re-entering
    // the basic accept/sign path after the receipt was put on hold.
    if (Array.isArray(history) && history[2] === "follow") {
      assert(scene === "today" && history[1] === "request" && history.length > 3 && history.length <= 21);
      const base = inspect({...ticket, history:history.slice(0,2)});
      const receipt = root.ParcelReceipts.replay(history.slice(3));
      const last = receipt.log.at(-1);
      const current = {code:receipt.signed ? "signed" : "follow", name:receipt.status,
        actor:last.actor, owner:receipt.owner, hint:receipt.task, time:time(receipt.now)};
      return {...base, current, events:[...base.events,current], options:[], receipt};
    }
    const facts = scenes[scene], plan = decide(facts);
    const manual = plan.route === "review";
    assert(Array.isArray(history) && history.length >= 1 && history.length <= 4);
    assert(manual ? unit === null && history[0] === "review" : validUnit(unit) && history[0] === "confirm");
    const events = [];
    let minute = facts.at, last = null;
    for (const code of history) {
      if (last) {
        const action = actions[last].find(([next]) => code === next);
        assert(action);
        if (last === "accept") minute = plan.delivery;
        else if (last === "review") minute += 30;
        else if (last === "request") minute += 10;
      }
      const event = {...steps[code], code, time: time(minute)};
      if (code === "unresolved") {
        event.reason = actions[last].find(([next]) => next === code)[1];
        event.actor = steps[last].owner;
      }
      events.push(event);
      last = code;
    }
    return {plan, events, current: events.at(-1), options: actions[last]};
  }
  function start({scene, unit = null, id, at, action}) {
    const ticket = {scene, unit, id, at, history: [action]};
    inspect(ticket);
    return ticket;
  }
  function advance(ticket, action) {
    inspect(ticket);
    const updated = {...ticket, history: [...ticket.history, action]};
    inspect(updated);
    return updated;
  }
  function follow(ticket, action) {
    const {current,receipt} = inspect(ticket);
    assert(ticket.scene === "today" && (current.code === "request" || receipt));
    const history = [...ticket.history,...(receipt ? [] : ["follow"]),action];
    const updated = {...ticket,history};
    inspect(updated);
    return updated;
  }
  function restore(items) {
    if (!Array.isArray(items)) return [];
    const seen = new Set(), out = [];
    for (const item of items) {
      try {
        inspect(item);
        if (seen.has(item.id)) continue;
        const {id, at, scene, unit, history} = item;
        out.push({id, at, scene, unit, history});
        seen.add(id);
        if (out.length === 20) break;
      } catch { /* Ignore malformed or out-of-sequence demo records. */ }
    }
    return out;
  }
  root.ParcelOps = {CUTOFF, DEADLINE, scenes, windows, time, decide, start, advance, follow, inspect, restore};
})(globalThis);
