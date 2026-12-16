(function (root) {
  "use strict";
  const DEMO_ORDER = "PL3003";
  const START = "这票演示包裹缺少门牌号，暂时无法派送。请告诉我正确的门牌号，比如「五零二」。";
  const digit = {"零":"0","〇":"0","○":"0","洞":"0","一":"1","幺":"1","二":"2","两":"2","三":"3","四":"4","五":"5","六":"6","七":"7","八":"8","九":"9"};
  const normalize = text => String(text || "").normalize("NFKC").trim().slice(0, 160);
  const canonical = text => normalize(text).replace(/[，。！？、,.!?；;：:\s]/gu, "");
  function number(s) {
    if (/^[\d零〇○洞一幺二两三四五六七八九]{1,5}$/u.test(s))
      return [...s].map(c => digit[c] ?? c).join("");
    if (!/^[零〇一二两三四五六七八九十百千]{1,9}$/u.test(s)) return null;
    let n = 0, pending = 0, previous = 10000, seen = false;
    for (const c of s) {
      const unit = {十:10, 百:100, 千:1000}[c];
      if (!unit) {
        if (seen && pending !== 0) return null;
        pending = Number(digit[c]); seen = true;
      } else {
        if (unit >= previous || (pending === 0 && (unit !== 10 || n !== 0))) return null;
        n += (pending || 1) * unit; pending = 0; previous = unit;
      }
    }
    return String(n + pending);
  }
  function unitFrom(text) {
    let s = normalize(text).replace(/^[，。！？、,.!?；;：:\s]+|[，。！？、,.!?；;：:\s]+$/gu, "");
    const correction = /^不是\s*([\d零〇○洞一幺二两三四五六七八九十百千]+[A-Ha-h]?)\s*[,，、]?\s*(?:而是|是)\s*(.+)$/u.exec(s);
    if (correction && unitFrom(correction[1])) s = correction[2];
    s = s.replace(/[\s]/gu, "").replace(/^(?:(?:请)?(?:帮我)?(?:更改|改成|改为|换成|更新为|门牌号是|门牌号|房号是|房号|是|正确的门牌号是|我说的是))+/u,"")
      .replace(/(?:号房|号|室|房间|房|好了|就好)$/u,"");
    const m = /^([\d零〇○洞一幺二两三四五六七八九十百千]+)([A-Ha-h]?)$/u.exec(s);
    if (!m) return null;
    const n = number(m[1]);
    return n && !/^0+$/.test(n) && n.length <= 5 ? n + m[2].toUpperCase() : null;
  }
  function fresh() { return {phase:"collect", pending:null}; }
  function reduce(state, raw, save) {
    const input = canonical(raw);
    if (!input) return {state, text:"我没听清，请再说一遍，或直接输入。"};
    if (state.phase === "done") return {state,text:"本次模拟工单已生成。点「重新演练」开始新对话。"};
    if (/^(?:不|不是|不对|不要|不确认|取消|先别改|等一下|先等等|别改|说错了)$/u.test(input)) {
      return {state:fresh(),text:"已取消，没有保存任何修改。请重新说正确的门牌号。"};
    }
    if (/^(?:确认|确认修改|确认保存|确认提交|是的|对|对的|没错|可以保存|同意修改)$/u.test(input)) {
      if (!state.pending) return {state:fresh(),text:"还没有待确认的门牌号。请先说出正确门牌号。"};
      try {
        const ticket = save(state.pending);
        return {state:{phase:"done",pending:null},ticket,text:"已保存模拟工单，门牌号是 " + ticket.unit + "。还需要申请重派。"};
      } catch {
        return {state, text:"浏览器未能保存工单。这次没有显示保存成功。请允许网站存储后再确认。"};
      }
    }
    const unit = unitFrom(raw);
    if (unit) return {state:{phase:"confirm",pending:unit},text:"我复述一下：门牌号改为 " + unit + "。对吗？请核对派送窗口，再选「确认修改」或「取消」。"};
    if (state.pending) return {state:fresh(),text:"这句话我不确定，已撤下待确认的号码，没有保存。请重新说正确的门牌号。"};
    return {state:fresh(),text:"只需要门牌号，例如「五零二」或「502B」。请勿说真实姓名、手机号或完整地址。"};
  }
  root.ParcelFlow = {DEMO_ORDER,START,unitFrom,fresh,reduce};
})(globalThis);
