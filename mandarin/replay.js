// A bounded, single-attempt retrospective. No clock, storage, network, or write-back.
(function (root) {
  "use strict";
  const HEADER = "ticket,attempt,event,kind,occurred,received,due";
  const MAX_BYTES = 65536, END = 2879, WAIT = 10, ESCALATE = WAIT + 15;
  const KINDS = Object.freeze({sent:"站点提交", ack:"承运商接单", verify:"查单核实",
    reject:"承运商拒单", signed:"签收凭证", scan:"在站扫描"});
  // Use the same shape for the template and the live example. Never export imports.
  const SAMPLE = [
    HEADER,
    "T001,A,E001,sent,D0-15:20,D0-15:20,D0-20:00",
    "T001,A,E002,ack,D0-15:26,D0-15:34,-",
    "T001,A,E002,ack,D0-15:26,D0-15:35,-",
    "T001,A,E003,scan,D0-15:22,D0-15:36,-",
    "T001,A,E004,verify,D0-15:40,D0-15:40,-",
    "T001,A,E005,signed,D0-18:30,D0-18:31,-",
    "T002,A,E001,sent,D0-15:05,D0-15:05,D0-19:00",
    "T003,A,E001,sent,D0-15:25,D0-15:25,D0-20:00",
    "T003,A,E002,ack,D0-15:28,D0-15:30,-",
    "T003,A,E003,signed,D0-20:03,D0-20:05,-",
    "T004,A,E001,sent,D0-15:24,D0-15:24,D0-20:00",
    "T004,A,E002,reject,D0-15:36,D0-15:37,-",
    "T005,A,E001,sent,D0-13:00,D0-13:00,D0-15:00",
    "T005,A,E002,ack,D0-13:04,D0-13:06,-",
    "T005,A,E003,signed,D0-14:58,D0-15:03,-",
    "T006,B,E001,sent,D0-16:05,D0-16:05,D0-20:00",
    "T006,A,E002,ack,D0-15:26,D0-16:09,-",
    "T006,B,E003,ack,D0-16:11,D0-16:15,-",
    "T006,B,E004,signed,D1-10:30,D1-10:31,-"
  ].join("\n") + "\n";

  function minute(raw) {
    const m = /^D([01])-([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(raw);
    return m ? +m[1]*1440 + +m[2]*60 + +m[3] : -1;
  }
  function clock(n) {
    return (n >= 1440 ? "次日 " : "") + [Math.floor(n/60)%24, n%60]
      .map(v => String(v).padStart(2,"0")).join(":");
  }
  function parse(source) {
    if (typeof source !== "string" || source.length > MAX_BYTES)
      throw new Error("请选择不超过 64 KiB 的 CSV。");
    const lines = source.replace(/^\uFEFF/,"").replace(/\r\n/g,"\n").replace(/\n$/,"").split("\n");
    if (lines.shift() !== HEADER) throw new Error("表头不符。仅限模板的七列，不要附加任何个人信息。");
    if (!lines.length || lines.length > 500) throw new Error("需有 1 至 500 条事件。");
    const tickets = new Set();
    const rows = lines.map((line,i) => {
      // This is deliberately NOT a free-form CSV importer. Reject quotes,
      // unexpected delimiters, formula payloads, arbitrary strings and extra fields.
      const cols=line.split(","), [ticket,attempt,id,kind,a,b,d]=cols;
      const at=minute(a), received=minute(b), due=minute(d);
      if (cols.length!==7 || !/^T[0-9]{3}$/.test(ticket) || !/^[AB]$/.test(attempt) ||
          !/^E[0-9]{3}$/.test(id) || !Object.hasOwn(KINDS,kind) || at<0 || received<at ||
          (kind==="sent" ? (at!==received || due<0) : d!=="-"))
        throw new Error("第 "+(i+2)+" 行格式或时间不符。请对照模板，不要填写真实标识或备注。");
      tickets.add(ticket);
      return {ticket,attempt,id,kind,at,received,due:kind==="sent" ? due : null};
    });
    if (tickets.size>50) throw new Error("每批最多 50 票，按申请轮次单独抽样。");
    return rows;
  }

  function inspect(ticket, rows, now) {
    // Duplicate copies use the earliest receipt known by now, even for unsorted feeds.
    const log=[], seen=new Map(), kinds=new Map();
    let conflict=false, repeats=0, old=0;
    const sent=rows.find(e => e.kind==="sent");
    for (const e of rows) {
      let note="";
      const key=e.attempt+e.id, prior=seen.get(key);
      if (prior && (prior.kind!==e.kind || prior.at!==e.at || prior.due!==e.due)) {
        conflict=true; note="同号冲突";
      } else if (prior) {
        repeats++; note="重复，未计入";
      } else {
        seen.set(key,e);
        if (sent && sent.attempt!==e.attempt) {
          // Only earlier A events can be archived once B is the sampled attempt.
          if (sent.attempt==="B" && e.kind!=="sent" && e.at<sent.at) {
            old++; note="旧申请，未计入";
          } else { conflict=true; note="申请轮次冲突"; }
        } else if (e.kind==="scan") note="只作旁证";
        else if (kinds.has(e.kind)) {
          // An event ID is stable within one attempt. Never merge two sends.
          conflict=true; note="多个同类事件";
        } else kinds.set(e.kind,e);
      }
      log.push({...e,note});
    }
    const ack=kinds.get("ack"), verify=kinds.get("verify"), reject=kinds.get("reject");
    const signed=kinds.get("signed"), reply=ack || reject;
    const base={ticket,log,repeats,old,attempt:sent?.attempt??null,due:sent?.due??null};
    const advice=(code,status,owner,action) => ({...base,code,status,owner,action});
    if (conflict || (reject && (ack || verify || signed)) ||
        (sent && [...kinds.values()].some(e => e.at < sent.at)) ||
        (ack && verify && verify.at < ack.received) || (ack && signed && signed.at < ack.at))
      return advice("manual","记录冲突","异常专员","核对事件编号、轮次与原始凭证，不据此结案。");
    if (!sent || (verify && !ack))
      return advice("manual","证据不全","异常专员","补查申请及回执，缺失时段不按零分钟计算。");

    // A signed receipt can close the order without a complete ACK feed;
    // missing durations stay unknown, never infer or impute an acceptance.
    const elapsed = now - sent.at;
    base.elapsed=elapsed;
    base.response=reply ? reply.at-sent.at : null;
    base.transit=reply ? reply.received-reply.at : null;
    base.wait=reply ? reply.received-sent.at : signed ? null : elapsed;
    base.openWait=!reply && !signed;
    base.verifyLag=verify ? verify.received-ack.received : null;
    base.finalLag=signed ? signed.at - sent.at : null;
    base.signedAt=signed?.at??null;
    base.late=!!signed && signed.at>sent.due;
    base.noProof=!signed && now>sent.due;
    if (signed) return advice("closed",base.late ? "签收晚于原承诺" : "按原承诺签收",
      "无需催办",reply ? "按签收发生时间对照原承诺。" : "已有签收凭证。接单回执缺失，不能拆算等待时长。");
    if (reject) return advice("manual","已拒单，未结案","人工客服","先核实原因，再与客户协商，不自动改派。");
    if (base.noProof) return advice("manual","已过承诺，无签收凭证","异常专员",
      "核对实际派送状态。缺回传不等于实际未送达。");
    if (ack && base.wait>WAIT && !verify) return advice("manual","接单回执晚到","异常专员",
      "核实原申请是否仍有效，不重派，也不直接确认窗口。");
    if (ack) return advice("track",verify ? "受理已核实" : "收到接单回执","配送员","跟进签收凭证，接单不算签收。");
    if (elapsed>=ESCALATE) return advice("manual","仍无回执","站点值班长",
      "已等满 25 分钟。核对原申请，不据超时判定拒单。");
    if (elapsed>=WAIT) return advice("chase","未见回执","异常专员",
      "催查原申请，不补发。满 25 分钟仍无回执再交值班长。");
    return advice("track","等待回执","站点调度","还差 "+(WAIT-elapsed)+" 分钟到催查点，先等回复。");
  }

  function snapshot(events,now) {
    if (!Number.isInteger(now) || now<0 || now>END) throw new Error("请选择两天内的回放时间。");
    const groups=new Map();
    // Filter first: future events cannot affect even flags, counts, or ticket existence.
    const visible=events.filter(e=>e.received<=now)
      .sort((a,b)=>a.received-b.received || a.at-b.at || a.id.localeCompare(b.id));
    for (const row of visible) {
      if (!groups.has(row.ticket)) groups.set(row.ticket,[]);
      groups.get(row.ticket).push(row);
    }
    const cases=[...groups].map(([name,rows])=>inspect(name,rows,now))
      .sort((a,b)=>a.ticket.localeCompare(b.ticket));
    const count=code=>cases.filter(c=>c.code===code).length;
    const pending=cases.filter(c=>c.openWait);
    return {now,cases,chase:count("chase"),manual:count("manual"),track:count("track"),closed:count("closed"),
      // Queue pressure at a point, not the number of actual follow-ups or an effect estimate.
      at10:pending.filter(c=>c.wait>=WAIT).length, at20:pending.filter(c=>c.wait>=20).length};
  }
  root.ParcelReplay={HEADER,SAMPLE,MAX_BYTES,END,KINDS,parse,minute,clock,snapshot};
})(globalThis);
