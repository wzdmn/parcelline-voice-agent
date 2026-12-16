(() => {
  "use strict";
  const F = globalThis.ParcelFlow, $ = x => document.getElementById(x);
  let state = F.fresh(), speechAllowed = false, active = null;
  const key = "parcelline.mandarin.demo.v1";
  const read = () => {
    const data = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(data) ? data.filter(x => x && /^PL-[A-Z0-9-]+$/.test(x.id) && /^[0-9]{1,5}[A-H]?$/.test(x.unit ?? "") && Number.isFinite(x.at)).slice(0,20) : [];
  };
  const save = unit => {
    const id = "PL-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2,8)).toUpperCase().slice(0,14);
    const ticket = {id, unit, at:Date.now()};
    localStorage.setItem(key,JSON.stringify([ticket,...read()].slice(0,20)));
    return ticket;
  };
  function status(s) { $("mic-status").textContent=s; }
  function message(role, text) {
    const p=document.createElement("p");p.className="bubble " + role;
    const mark=document.createElement("span");mark.className="role";mark.textContent=role==="bot"?"配送助手":"你";
    p.append(mark, document.createTextNode(text));$("chat").append(p);$("chat").scrollTop=$("chat").scrollHeight;
  }
  function speak(text) {
    if (!$("speak").checked || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    const utterance=new SpeechSynthesisUtterance(text.replace(/[0-9]+[A-H]?/g,s=>s.split("").join(" ")));utterance.lang="zh-CN";
    const voices=window.speechSynthesis.getVoices(); const voice=voices.find(v=>/^zh[-_]CN$/i.test(v.lang)&&v.localService)||voices.find(v=>/^zh[-_]CN$/i.test(v.lang)); if(voice) utterance.voice=voice;
    window.speechSynthesis.cancel();window.speechSynthesis.speak(utterance);
  }
  function display() {
    $("pending").hidden=!state.pending; $("proposed").textContent=state.pending||"";
    $("tickets").replaceChildren();
    let tickets;
    try { tickets=read(); } catch { $("count").textContent="—"; $("tickets").textContent="无法读取本机工单。"; $("clear").hidden=true; return; }
    $("count").textContent=String(tickets.length);
    $("clear").hidden=!tickets.length;
    if(!tickets.length){const p=document.createElement("p");p.className="empty";p.textContent="还没有模拟工单";$("tickets").append(p);}
    for(const ticket of tickets){
      const el=document.createElement("div");el.className="ticket";
      for(const [tag,text] of [["strong","门牌号 "+ticket.unit],["small",F.DEMO_ORDER+" · "+ticket.id],["small",new Date(ticket.at).toLocaleString("zh-CN")]]){const item=document.createElement(tag);item.textContent=text;el.append(item);}
      $("tickets").append(el);
    }
  }
  function submit(text) { if(!String(text).trim()) return; message("user",text);const next=F.reduce(state,text,save);state=next.state;message("bot",next.text);display();speak(next.text); }
  $("form").addEventListener("submit",e=>{e.preventDefault();submit($("utterance").value);$("utterance").value="";});
  $("approve").onclick=()=>submit("确认修改"); $("reject").onclick=()=>submit("取消");
  document.querySelectorAll("[data-utterance]").forEach(b=>b.onclick=()=>submit(b.dataset.utterance));
  $("reset").onclick=()=>{active?.abort(); $("utterance").value="";state=F.fresh();$("chat").replaceChildren();message("bot",F.START);display();};
  $("clear").onclick=()=>{if(window.confirm("清除当前浏览器的全部模拟工单？")){try { localStorage.removeItem(key); } catch { status("无法清除本机存储。"); } display();}};
  const Recognition=window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic=$("mic");
  if(!Recognition || !window.isSecureContext){mic.disabled=true;status("当前浏览器不能使用网页语音识别。请直接打字；体验语音请用支持麦克风的浏览器打开 HTTPS 页面。");}
  mic.onclick=()=>{
    if(!Recognition||!window.isSecureContext)return;
    if(active){active.stop();return;}
    if(!speechAllowed && !window.confirm("语音由浏览器识别，可能由浏览器语音服务商处理。请只说演示门牌号。允许开始吗？"))return;
    speechAllowed=true;
    window.speechSynthesis?.cancel();
    const rec=new Recognition();active=rec;rec.lang="zh-CN";rec.continuous=false;rec.interimResults=false;rec.maxAlternatives=1;
    rec.onstart=()=>{mic.textContent="停止聆听";status("正在听，请只说演示门牌号。");};
    rec.onresult=e=>{const text=e.results[e.resultIndex]?.[0]?.transcript?.trim();if(text){$("utterance").value=text.slice(0,160);status("已填入识别结果，检查后点「发送」。");}else{status("没有识别到内容。请重试或打字。");}};
    rec.onerror=e=>{status(({ "not-allowed":"麦克风权限未开启。请授权，或直接打字。","audio-capture":"找不到麦克风。请检查设备，或直接打字。","network":"浏览器语音服务当前不可用。可以直接打字。","no-speech":"没有听到语音。请重试或打字。","language-not-supported":"当前语音服务不支持普通话。请直接打字。" })[e.error] || "这次没有完成识别。请重试或打字。");};
    rec.onend=()=>{active=null;mic.textContent="开始说话";if($("mic-status").textContent.startsWith("正在听"))status("识别已结束，未收到文字。请重试或打字。");};
    try{rec.start();}catch{active=null;mic.textContent="开始说话";status("无法启动语音识别。请直接打字。");}
  };
  message("bot",F.START); display();
})();
