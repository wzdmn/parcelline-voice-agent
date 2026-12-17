// Dependency-free UI wiring smoke tests, not a substitute for live browser/microphone QA.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const load = file => fs.readFileSync(path.join(__dirname,file),"utf8");
const html = load("index.html");
class Element {
  constructor() { this.hidden = false; this.dataset = {}; this.value = ""; this.children = []; this.textContent = ""; }
  append(...items) { this.children.push(...items); }
  replaceChildren() { this.children = []; }
  setAttribute(key,val) { this[key] = val; }
  addEventListener(type,fn) { this["on"+type] = fn; }
  focus() {}
  scrollIntoView() {}
}
function boot(storage = new Map(), speech = false) {
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  const get = id => { assert.ok(elements.has(id),"missing id: "+id); return elements.get(id); };
  get("delay").value = "60";
  const choices = {scene:{},utterance:{}};
  for (const [,attr,val] of html.matchAll(/data-(scene|utterance)="([^"]+)"/g)) {
    const button = new Element();
    button.dataset[attr] = val; choices[attr][val] = button;
  }
  const document = {
    getElementById:get, createElement:()=>new Element(), createTextNode:text=>({textContent:text}),
    querySelectorAll:s=>Object.values(choices[s.slice(6,-1)])
  };
  const localStorage = {
    getItem:k=>storage.get(k) ?? null, setItem:(k,v)=>storage.set(k,v), removeItem:k=>storage.delete(k)
  };
  let recognition;
  const window = {confirm:()=>true,isSecureContext:true};
  if (speech) window.SpeechRecognition = class {
    start() { recognition = this; this.onstart(); }
    abort() { this.onend(); }
    stop() { this.onend(); }
  };
  const context = vm.createContext({document,window,localStorage});
  for (const [,script] of html.matchAll(/<script defer src="([^"]+)"/g)) vm.runInContext(load(script),context,{filename:script});
  const send = value => { get("utterance").value = value; get("form").onsubmit({preventDefault(){}}); };
  const result = transcript => recognition.onresult({resultIndex:0,results:[[{transcript}]]});
  const read = () => JSON.parse(storage.get("parcelline.mandarin.demo.v2") || "[]");
  return {get,send,choices,read,result};
}

test("page: correct before confirming, continue after reload, cannot double-submit", () => {
  const storage = new Map();
  const {get,choices,read} = boot(storage);
  assert.equal(get("mic").disabled,true);
  choices.utterance["四零二"].onclick();
  choices.utterance["不是四零二，是五零二"].onclick();
  assert.equal(get("proposed").textContent,"502");
  assert.equal(read().length,0);
  get("approve").onclick(); get("approve").onclick();
  assert.equal(read().length,1);
  assert.equal(read()[0].unit,"502");
  assert.deepEqual(read()[0].history,["confirm"]);
  assert.equal(JSON.stringify(read()).includes("四零二"),false);
  const action = get("actions").children[0];
  action.onclick(); action.onclick();
  assert.deepEqual(read()[0].history,["confirm","request"]);
  const reopened = boot(storage).get;
  reopened("tickets").children[0].onclick();
  reopened("actions").children[0].onclick();
  reopened("actions").children[0].onclick();
  assert.equal(reopened("state").textContent,"模拟签收");
  assert.equal(reopened("actions").children.length,0);
  reopened("clear").onclick();
  assert.equal(read().length,0);
});
test("page: cutover clears drafts; review paths have no dispatch controls", () => {
  const {get,choices,read,send} = boot();
  send("四零二");
  choices.scene.late.onclick();
  assert.equal(get("eta").textContent,"明日 09:00–12:00");
  assert.equal(get("pending").hidden,true);
  send("确认修改");
  assert.equal(read().length,0);
  for (const scene of ["cross","authority"]) {
    choices.scene[scene].onclick();
    assert.equal(get("collect").hidden,true);
    send("502"); send("确认修改");
    get("refer").onclick();
    assert.equal(read()[0].unit,null);
    assert.deepEqual(read()[0].history,["review"]);
    assert.equal(get("actions").children.length,1);
    get("actions").children[0].onclick();
    assert.equal(get("state").textContent,"未解决");
  }
});
test("page: simulated voice is prefill only; delayed callbacks cannot leak to a new scene", () => {
  const {get,result,choices,read} = boot(new Map(),true);
  get("mic").onclick();
  result("五零二");
  assert.equal(get("utterance").value,"五零二");
  assert.equal(get("pending").hidden,true);
  choices.scene.late.onclick();
  result("确认修改");
  assert.equal(get("utterance").value,"");
  assert.equal(read().length,0);
});
test("page: unsubmitted correction blocks stale approval; delayed review sensitivity is wired", () => {
  const {get,send,read} = boot();
  send("四零二");
  get("utterance").value = "五零二";
  get("approve").onclick();
  assert.equal(read().length,0);
  assert.equal(get("audit").children.length,30);
  get("delay").value = "0"; get("delay").onchange();
  assert.match(get("delta").textContent,/相同/);
});
test("page: storage write failure cannot advance a case", () => {
  const storage = new Map();
  const {get,send,read} = boot(storage);
  send("五零二");
  storage.set = () => {throw new Error("simulated quota");};
  get("approve").onclick();
  assert.equal(get("pending").hidden,false);
  assert.equal(read().length,0);
  assert.equal(get("actions").children.length,0);
});

test("queue page: advance, stale click, finish, inspect old and refused parcels, reset", () => {
  const {get,send,read} = boot();
  const q = key => get("q-"+key);
  assert.match(q("result").textContent,/先到先办 Q01.*余量优先 Q04/);
  assert.match(q("why").textContent,/15:23.*3 分钟/);
  assert.equal(q("audit").children.length,9);
  assert.match(q("audit").children[0].children[5].textContent,/待改约/);
  assert.match(q("audit").children[7].children[5].textContent,/人工核验/);
  send("五零二");
  const first = q("step").onclick;
  first(); first();
  assert.match(q("clock").textContent,/15:30/);
  assert.match(q("result").textContent,/Q02.*Q05/);
  const finish = q("finish").onclick;
  finish(); finish();
  assert.equal(q("finish").disabled,true);
  assert.match(q("result").textContent,/多受理 1 票/);
  assert.match(q("why").textContent,/Q04、Q05.*Q02.*Q01.*30 分钟/);
  q("scenario").value = "blocked"; q("scenario").onchange(); finish();
  assert.match(q("clock").textContent,/15:20/);
  assert.equal(q("step").disabled,false);
  q("finish").onclick();
  assert.match(q("result").textContent,/少受理 1 票/);
  assert.match(q("audit").children[4].children[5].textContent,/15:30 拒单/);
  q("capacity").value = "0"; q("capacity").onchange();
  assert.match(q("result").textContent,/没有名额/);
  q("finish").onclick();
  assert.match(q("risk-stats").textContent,/过窗 7/);
  q("reset").onclick();
  assert.match(q("clock").textContent,/15:20/);
  assert.equal(q("capacity").value,"0");
  assert.equal(get("proposed").textContent,"502");
  assert.equal(read().length,0);
  get("approve").onclick();
  assert.equal(read().length,1);
  assert.equal(read()[0].unit,"502");
  assert.equal(get("audit").children.length,30);
});

const byLabel = (ui,pattern) => {
  const match = ui.get("r-actions").children.find(x => pattern.test(x.textContent));
  assert.ok(match,"missing receipt action: " + pattern);
  return match.onclick;
};
function requestToday(storage = new Map()) {
  const ui = boot(storage);
  ui.send("五零二");
  ui.get("approve").onclick();
  ui.get("actions").children[0].onclick();
  assert.equal(ui.get("eta").textContent,"暂无已确认窗口");
  assert.match(ui.get("r-mode").textContent,/正在跟进本机工单/);
  return ui;
}
test("page: delayed receipt sticks to the real local ticket, deduplicates stale clicks, and survives reload", () => {
  const storage = new Map();
  const ui = requestToday(storage);
  const earlier = ui.get("actions").children[0].onclick;
  ui.get("actions").children[2].onclick();
  earlier();
  assert.equal(ui.read().length,1);
  assert.match(ui.get("r-owner").textContent,/异常专员.*15:45/);
  assert.equal(ui.get("r-accepted").textContent,"0");
  const old = byLabel(ui,/迟到/);
  old(); old();
  assert.match(ui.get("r-last").textContent,/发生 15:26.*收到 15:34/);
  assert.equal(ui.get("eta").textContent,"暂无已确认窗口");
  assert.equal(ui.read()[0].history.filter(code=>code==="late").length,1);
  byLabel(ui,/重复/)();
  byLabel(ui,/补到/)();
  assert.equal(ui.get("r-sent").textContent,"1");
  assert.equal(ui.get("r-accepted").textContent,"0");
  const restored = boot(storage);
  restored.get("tickets").children[0].onclick();
  assert.match(restored.get("state").textContent,/待核实/);
  assert.doesNotMatch(restored.get("r-note").textContent,/502|五零二/);
  byLabel(restored,/核实原单/)();
  assert.equal(restored.get("r-accepted").textContent,"1");
  assert.equal(restored.get("r-signed").textContent,"0");
  assert.equal(restored.get("eta").textContent,"今日 17:00–20:00");
  byLabel(restored,/模拟签收/)();
  assert.equal(restored.get("state").textContent,"模拟签收");
  assert.equal(restored.get("r-signed").textContent,"1");
  assert.equal(restored.get("r-actions").children.length,0);
  assert.equal(restored.read().length,1);
});

test("page: independent replay cannot overwrite a draft or rebind a stale action; old A cannot confirm B", () => {
  const ui=boot();
  ui.send("五零二");
  const old=byLabel(ui,/按时/);
  for (const pattern of [/仍未回复/,/仍无回复/,/核实 A 单/,/同意明早/,/提交明早/,/旧回执/]) byLabel(ui,pattern)();
  assert.match(ui.get("r-last").textContent,/不能用来确认 B/);
  assert.equal(ui.get("r-sent").textContent,"2");
  assert.equal(ui.get("r-accepted").textContent,"0");
  assert.equal(ui.get("r-cases").children.length,3);
  byLabel(ui,/按时/)();
  assert.match(ui.get("r-customer").textContent,/明日 09:00/);
  byLabel(ui,/模拟签收/)();
  assert.match(ui.get("r-task").textContent,/晚于原承诺/);
  byLabel(ui,/重来/)();
  assert.equal(ui.get("r-log").children.length,1);
  assert.equal(ui.get("proposed").textContent,"502");
  assert.equal(ui.read().length,0);
  ui.get("approve").onclick();
  ui.get("actions").children[0].onclick();
  old();
  assert.deepEqual(ui.read()[0].history,["confirm","request"]);
});

test("page: refused storage and stale tab cannot promote a pending receipt", () => {
  const storage = new Map();
  const ui=requestToday(storage);
  const second = boot(storage);
  second.get("tickets").children[0].onclick();
  byLabel(ui,/仍未回复/)();
  byLabel(second,/按时/)();
  assert.match(second.get("r-error").textContent,/没有保存/);
  assert.equal(ui.read()[0].history.at(-1),"timeout");
  storage.set=()=>{ throw new Error("quota"); };
  byLabel(ui,/迟到/)();
  assert.match(ui.get("r-error").textContent,/没有保存/);
  assert.match(ui.get("r-status").textContent,/超时/);
  assert.equal(ui.get("r-accepted").textContent,"0");
});

test("page: example back/forward, ticket selection and empty snapshot preserve the active draft",()=>{
  const {get,read,send}=boot();
  const h=key=>get("h-"+key);
  send("五零二");
  assert.match(h("summary").textContent,/15:30 可见 5 票/);
  assert.equal(h("log").children.length,1);
  assert.equal(h("work").textContent,"未知");
  assert.match(h("wait").textContent,/10 分钟，仍在等/);
  h("next").onclick();
  assert.match(h("title").textContent,/接单回执晚到/);
  assert.equal(h("wait").textContent,"14 分钟");
  assert.equal(h("work").textContent,"6 分钟");
  assert.equal(h("lag").textContent,"8 分钟");
  assert.match(h("tail").textContent,/去重 1 条/);
  h("back").onclick();
  assert.equal(h("log").children.length,1);
  h("list").children[1].onclick();
  assert.match(h("owner").textContent,/站点值班长/);
  h("time").value="00:00"; h("time").onchange();
  assert.equal(h("detail").hidden,true);
  assert.equal(h("title").textContent,"");
  assert.equal(h("log").children.length,0);
  h("reset").onclick();
  assert.equal(h("time").value,"15:30");
  assert.equal(get("proposed").textContent,"502");
  assert.equal(read().length,0);
});

test("page: CSV import is isolated, template is synthetic, no labels persist and resets beat pending reads",async()=>{
  const storage=new Map();
  const {get}=boot(storage);
  const h=key=>get("h-"+key);
  const template=h("download").href;
  const header=decodeURIComponent(template.split(",")[1]).split("\n")[0];
  const source=header+"\nT798,A,E014,sent,D0-11:27,D0-11:27,D0-15:45";
  const loadFile=(text,size=200)=>{
    h("file").files=[{text,size}];
    return h("file").onchange();
  };
  await loadFile(async()=>source);
  assert.match(h("source").textContent,/本地导入/);
  assert.match(h("title").textContent,/T798/);
  assert.equal(h("time").value,"11:27");
  assert.equal(template,h("download").href);
  assert.doesNotMatch(template,/T798/);
  await loadFile(async()=>source+",PIIexample");
  assert.match(h("error").textContent,/未导入/);
  assert.doesNotMatch(h("error").textContent,/PIIexample/);
  assert.match(h("title").textContent,/T798/);
  let reads=0;
  await loadFile(()=>++reads,65537);
  assert.equal(reads,0);
  let release;
  const pending=loadFile(()=>new Promise(resolve=>{release=resolve;}));
  h("reset").onclick(); release(source); await pending;
  assert.match(h("title").textContent,/T001/);
  assert.equal(h("error").textContent,"");
  assert.equal(h("file").value,"");
  assert.equal(storage.size,0);
});
