(function () {
  "use strict";
  const R=globalThis.ParcelReplay;
  const $=key=>document.getElementById("h-"+key);
  const set=(key,val)=>{$(key).textContent=val;};
  const node=(tag,content)=>{
    const n=document.createElement(tag);
    n.textContent=content;
    return n;
  };
  const labels={manual:"转人工",chase:"催查",track:"跟进",closed:"已签收"};
  const duration=n=>n==null ? "未知" : n+" 分钟";
  const sample=R.parse(R.SAMPLE);
  let events=sample, selected="T001", now=930, version=0;

  function show(c) {
    $("detail").hidden=!c;
    $("log").replaceChildren();
    set("empty",c ? "" : "此时还没有可见记录。向后调整时间再看。");
    if (!c) {
      for (const key of ["title","owner","task","wait","work","lag","tail"]) set(key,"");
      return;
    }
    set("title",c.ticket+(c.attempt?" / "+c.attempt:"")+" · "+c.status);
    set("owner","建议："+labels[c.code]+" · "+c.owner);
    set("task",c.action);
    set("wait",duration(c.wait)+(c.openWait?"，仍在等":""));
    set("work",duration(c.response));
    set("lag",duration(c.transit));
    const pieces=["原承诺 "+(c.due==null?"未知":R.clock(c.due))];
    if (c.verifyLag!=null) pieces.push("收到接单到记录核实 "+duration(c.verifyLag));
    if (c.signedAt!=null) pieces.push("申请到签收 "+duration(c.finalLag));
    if (c.repeats) pieces.push("已去重 "+c.repeats+" 条");
    if (c.old) pieces.push("已隔离旧回执 "+c.old+" 条");
    set("tail",pieces.join(" · "));
    for (const e of c.log) {
      const li=node("li","");
      li.append(node("strong",e.attempt+" / "+R.KINDS[e.kind]),
        node("span","发生 "+R.clock(e.at)+" · 收到 "+R.clock(e.received)),
        node("small",e.id+(e.note?" · "+e.note:"")));
      $("log").append(li);
    }
  }

  function draw() {
    const data=R.snapshot(events,now);
    const current=data.cases.find(c=>c.ticket===selected)||data.cases[0];
    selected=current?.ticket;
    $("day").value=String(Math.floor(now/1440));
    $("time").value=R.clock(now).slice(-5);
    $("back").disabled=now===0;
    $("next").disabled=now===R.END;
    $("tip").hidden=events!==sample;
    set("source",events===sample ? "虚构样例" : "本地导入 · 未核验");
    set("summary",R.clock(now)+" 可见 "+data.cases.length+" 票：催查 "+data.chase+
      " · 转人工 "+data.manual+" · 跟进 "+data.track+" · 已签收 "+data.closed);
    $("list").replaceChildren();
    for (const c of data.cases) {
      const button=node("button",c.ticket+" · "+labels[c.code]);
      button.type="button";
      button.setAttribute("aria-pressed",String(c===current));
      button.onclick=()=>{
        selected=c.ticket;
        for (const b of Array.from($("list").children)) b.setAttribute("aria-pressed",String(b===button));
        show(c);
      };
      $("list").append(button);
    }
    show(current);
    set("compare","仍无响应且等待已满 10 分钟："+data.at10+" 票；已满 20 分钟："+data.at20+
      " 票。只比较待查范围，不代表实际催办量或能挽回的票数。");
  }

  function move(delta) {
    now=Math.max(0,Math.min(R.END,now+delta));
    draw();
  }
  $("next").onclick=()=>move(5);
  $("back").onclick=()=>move(-5);
  $("time").onchange=$("day").onchange=()=>{
    const value=R.minute("D"+$("day").value+"-"+$("time").value);
    if (value>=0) now=value;
    draw();
  };

  function clear() {
    version++;
    events=sample; selected="T001"; now=930;
    $("file").value="";
    set("error","");
    draw();
  }
  $("reset").onclick=clear;
  $("download").href="data:text/csv;charset=utf-8,"+encodeURIComponent(R.SAMPLE);
  $("file").onchange=async()=>{
    const file=$("file").files?.[0];
    if (!file) return;
    const current=++version;
    $("file").value="";
    set("error","");
    const fail=reason=>set("error","未导入。"+reason+" 当前回放未变。");
    if (file.size>R.MAX_BYTES) return fail("文件不能超过 64 KiB。");
    let source;
    try { source=await file.text(); }
    catch { if (version===current) fail("读取失败。"); return; }
    if (version!==current) return;
    let rows;
    try { rows=R.parse(source); }
    catch (e) { fail(e.message); return; }
    events=rows; selected=null;
    now=Math.min(...rows.map(e=>e.received));
    draw();
  };
  // Do not resurrect a local file or its rows on back/forward cache restoration.
  window.addEventListener?.("pagehide",clear);
  draw();
})();
