const test = require("node:test");
const assert = require("node:assert/strict");
require("./flow.js");
require("./ops.js");
require("./cases.js");
const {ParcelOps:O,ParcelFlow:F,ParcelCases:C} = globalThis;

const demo = {id:"PL-DEMO01",at:12345,scene:"today",action:"confirm",unit:"502"};
const observed = ticket => O.inspect(ticket).current.code;
const trace = (...steps) => steps.reduce(O.advance,O.start(demo));

test("15:59 eligible, 16:00 and 16:01 next window", () => {
  for (const [at,want] of [[959,"today"],[960,"next"],[961,"next"]])
    assert.equal(O.decide({...O.scenes.today,at}).route,want);
  assert.equal(O.decide(O.scenes.late).eta,"明日 09:00–12:00");
});
test("unknown, denied, off-station or bad clock must hold, including after cutoff", () => {
  for (const facts of [O.scenes.late,O.scenes.today]) {
    for (const field of ["atStation","sameZone","authorized"])
      for (const bad of [false,undefined,null,"true",1])
        assert.equal(O.decide({...facts,[field]:bad}).route,"review");
    for (const at of [-1,null,"15:00",NaN,Infinity,1440,950.1])
      assert.equal(O.decide({...facts,at}).route,"review");
  }
  assert.equal(O.decide().route,"review");
});
test("no dispatch by confirmation; each event has actor, owner and simulated time", () => {
  const receipt = O.start(demo);
  assert.equal(observed(receipt),"confirm");
  const final = ["request","accept","signed"].reduce(O.advance,receipt);
  const {events,current,options} = O.inspect(final);
  assert.deepEqual(events.map(e=>e.time),["今日 15:20","今日 15:20","今日 15:30","今日 18:30"]);
  assert.ok(events.every(e=>e.actor && e.owner));
  assert.equal(current.name,"模拟签收");
  assert.deepEqual(options,[]);
  assert.deepEqual(receipt.history,["confirm"]);
});
test("after-cutoff signoff rolls into the next simulated day", () => {
  const end = ["request","accept","signed"].reduce(O.advance,O.start({...demo,scene:"late"}));
  assert.equal(O.inspect(end).current.time,"明日 10:30");
});
test("no skipping, reversing, duplicate confirm or reopening terminal statuses", () => {
  const cases = [
    [[],["request"]],
    [["request"],["accept","unresolved"]],
    [["request","accept"],["signed","unresolved"]],
    [["request","accept","signed"],[]],
    [["request","unresolved"],[]],
    [["request","accept","unresolved"],[]]
  ];
  for (const [history,allowed] of cases) {
    const t = trace(...history);
    for (const next of ["confirm","request","accept","signed","unresolved","review","made-up"]) {
      if (allowed.includes(next)) assert.equal(observed(O.advance(t,next)),next);
      else assert.throws(()=>O.advance(t,next));
    }
  }
});
test("refusal and second failure stay open with separate reasons", () => {
  for (const [args,reason] of [[["request"],"承运商拒单"],[["request","accept"],"重派失败"]]) {
    const {current} = O.inspect(trace(...args,"unresolved"));
    assert.equal(current.owner,"异常专员");
    assert.equal(current.reason,reason);
    assert.equal(current.code,"unresolved");
  }
});
for (const scene of ["cross","authority"]) {
  test(scene+" cannot capture a unit, schedule a retry or sign", () => {
    assert.throws(()=>O.start({...demo,scene}));
    assert.throws(()=>O.start({...demo,scene,action:"review"}));
    const t = O.start({...demo,scene,action:"review",unit:null});
    assert.equal(O.inspect(t).plan.delivery,null);
    for (const code of ["confirm","request","accept","signed"]) assert.throws(()=>O.advance(t,code));
    const u = O.advance(t,"unresolved");
    assert.equal(O.inspect(u).current.reason,"核验未通过");
    assert.throws(()=>O.advance(u,"signed"));
  });
}
test("invalid actions, ambiguous or non-unit inputs cannot create delivery records", () => {
  for (const unit of [null,undefined,"0","000A","123456","<script>",502,"12X"])
    assert.throws(()=>O.start({...demo,unit}));
  for (const action of ["review","signed","accept","request",null]) assert.throws(()=>O.start({...demo,action}));
  for (const raw of ["换区，不是402，是502","别确认，不是四零二，是五零二","00","000A","不是张三，是502"])
    assert.equal(F.unitFrom(raw),null);
});
test("restore rejects corrupted histories, removes unknown props and enforces a 20 record cap", () => {
  const t = trace("request"), old = {...t,scene:"cross"}, bad = {...t,history:["confirm","signed"]};
  assert.deepEqual(O.restore([null,{},bad,old,{...t,raw:"do not retain"},t]),[t]);
  assert.deepEqual(O.restore({}),[]);
  assert.equal(O.restore(Array.from({length:30},(_,i)=>({...t,id:t.id+i}))).length,20);
});
for (const [delay,open] of [[0,19],[30,22],[60,25]]) {
  test("same 30 fixtures, manual queue "+delay+" minutes", () => {
    const {total,restricted,details,matches,baseline,policy} = C.evaluate(delay);
    assert.equal(total,30);
    assert.equal(new Set(details.map(c=>c.id)).size,total);
    assert.equal(matches,30);
    assert.equal(restricted,12);
    assert.deepEqual(baseline,{manual:30,unsafe:0,open});
    assert.deepEqual(policy,{manual:12,unsafe:0,open:19});
    assert.equal(details.filter(row=>row.expected==="today").length,12);
    assert.equal(details.filter(row=>row.expected==="next").length,6);
    assert.ok(details.find(row=>row.failed).policy.open);
  });
}
test("negative control catches a policy that releases every restricted parcel", () => {
  const all = C.evaluate(60,()=>({route:"today"}));
  assert.equal(all.policy.unsafe,12);
  assert.equal(all.matches,12);
  assert.throws(()=>C.evaluate(-1));
});
