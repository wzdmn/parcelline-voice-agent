"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
require("./ops.js");
require("./receipts.js");
const {ParcelOps:O, ParcelReceipts:R} = globalThis;
const {replay, classify, START, WAIT, CHECK} = R;
const a = ["timeout","late"];
const b = ["timeout","silent","void","consent","submit"];
const base = {id:"PL-TEST01",scene:"today",at:1,unit:"502",action:"confirm"};
const requested = O.advance(O.start(base),"request");
const choices = s => s.options.map(o => o.code);

test("same source event, two receipt clocks: exact SLA is accepted, timeout is not rejection", () => {
  const waiting = replay(), atLimit = replay(["onTime"]), hold = replay(["timeout"]), late = replay(a);
  assert.equal(waiting.eta,null);
  assert.deepEqual([atLimit.now,hold.now],[START+WAIT,START+WAIT]);
  assert.equal(atLimit.seen[0].at,late.seen[0].at);
  assert.deepEqual([atLimit.accepted,atLimit.signed,atLimit.eta],[true,false,O.windows.today.eta]);
  assert.deepEqual([hold.owner,hold.due,hold.eta,hold.applications],["异常专员",START+WAIT+CHECK,null,1]);
  assert.deepEqual([late.phase,late.log.at(-1).at,late.log.at(-1).received],["reconcile",926,934]);
  for (const state of [hold,late]) {
    assert.equal(state.accepted,false);
    assert.ok(!choices(state).some(x => ["submit","signed","consent"].includes(x)));
    assert.doesNotMatch(state.customer,/17:00|09:00/);
  }
});

test("delayed, duplicated and reordered notices never replace the station's manual check", () => {
  for (const order of [["duplicate","scan","verify"],["verify","scan","duplicate"],["scan","verify","duplicate"]]) {
    let codes = a;
    for (const code of order) {
      const before = replay(codes);
      codes = [...codes,code];
      const s = replay(codes);
      assert.equal(s.applications,1);
      assert.equal(s.signed,false);
      assert.equal(s.accepted,codes.includes("verify"));
      if (code !== "verify") assert.deepEqual([s.owner,s.due,s.phase],[before.owner,before.due,before.phase]);
    }
    assert.equal(replay(codes).seen.length,2); // one ACK plus one historical scan
    assert.equal(replay([...codes,"signed"]).signed,true);
    const failed = replay([...codes,"failed"]);
    assert.deepEqual([failed.signed,failed.accepted,failed.eta],[false,true,null]);
  }
});

test("a silent response stays open and assigned through shift change; no new slot without explicit evidence", () => {
  const hold = replay(["timeout","silent","handover"]);
  assert.deepEqual([hold.now,hold.owner,hold.due,hold.eta,hold.signed,hold.applications],
    [960,"晚班值班长",975,null,false,1]);
  const decline = replay(["timeout","silent","void","decline"]);
  assert.deepEqual([decline.phase,decline.applications,decline.eta],["declined",1,null]);
  for (const codes of [[],["timeout"],a,["timeout","silent"],["timeout","silent","void"],
    ["timeout","silent","handover"],["timeout","silent","void","decline"]]) {
    for (const code of ["submit","signed"]) assert.throws(() => replay([...codes,code]));
  }
});

test("superseded A cannot confirm B; new order has its own SLA and preserves original promise", () => {
  const accepted = replay([...b,"old","onTime"]);
  const pending = replay([...b,"old"]);
  assert.equal(pending.applications,2);
  assert.equal(pending.request,"B");
  assert.equal(pending.phase,"waiting");
  assert.equal(pending.log.at(-1).request,"A");
  assert.equal(pending.eta,null);
  assert.equal(pending.due,975);
  assert.match(pending.log.at(-1).result,/不能用来确认 B/);
  assert.deepEqual([accepted.eta,accepted.signed],[O.windows.next.eta,false]);
  const signed = replay([...b,"old","onTime","signed"]);
  assert.equal(signed.now,1440+10*60+30);
  assert.equal(signed.deadline,O.DEADLINE);
  assert.match(signed.task,/晚于原承诺/);
  const silentAgain = replay([...b,"old","timeout","silent","handover"]);
  assert.equal(silentAgain.eta,null);
  assert.equal(silentAgain.applications,2);
  assert.deepEqual(choices(silentAgain),[]);
});

test("invalid delivery, reversed receipt time, conflicting duplicate, or unverified old cancellation fail closed", () => {
  const state = replay(a), [seen] = state.seen;
  assert.equal(classify(state,{...seen,received:936}),"duplicate");
  for (const patch of [{request:"B"},{kind:"signed"},{at:927},{id:""},{received:933},
      {id:"OTHER",at:937,received:936},{id:"OTHER",at:START-1}])
    assert.throws(()=>classify(state,{...seen,received:936,...patch}));
  const second = replay(b);
  assert.throws(()=>classify(second,{...seen,at:second.voidAt,received:second.now}));
  assert.throws(()=>classify(second,{...seen,request:"B",at:second.submitted-1,received:second.now}));
  for (const path of [null,["toString"],["timeout","late","onTime"],["onTime","verify"],
    ["onTime","signed","scan"],Array(30).fill("timeout")]) assert.throws(()=>replay(path));
});

test("storage keeps validated action codes, not injected outcomes; legacy paths cannot override a hold", () => {
  const held = O.follow(requested,"timeout");
  assert.deepEqual(O.restore([{...held,accepted:true,customer:"x"}]),[held]);
  assert.throws(()=>O.advance(held,"accept"));
  assert.throws(()=>O.advance(held,"signed"));
  assert.throws(()=>O.follow(O.start(base),"timeout"));
  assert.throws(()=>O.follow(O.advance(requested,"accept"),"late"));
  for (const scene of ["late","cross","authority"]) {
    const forged = {...held,scene};
    assert.deepEqual(O.restore([forged]),[]);
  }
  for (const history of [["confirm","request","follow"],["confirm","request","follow","signed"],
    ["confirm","request","follow","timeout","submit"],["review","request","follow","timeout"]])
    assert.deepEqual(O.restore([{...held,history}]),[]);
  assert.equal(O.inspect(requested).current.code,"request");
});

test("explore every reachable prefix: replays survive reload, protect a single active booking, and preserve the clock", () => {
  let prefixes=0, ends=0;
  function visit(codes,ticket) {
    const s = replay(codes);
    prefixes++;
    const [restored] = O.restore(JSON.parse(JSON.stringify([ticket])));
    assert.deepEqual(restored,ticket);
    if (codes.length) {
      const view = O.inspect(restored);
      assert.deepEqual(view.receipt,s);
      assert.deepEqual(view.options,[]);
    }
    assert.equal(s.now,s.log.at(-1).received);
    assert.ok(s.log.every((entry,i) => entry.at <= entry.received && (!i || entry.received >= s.log[i-1].received)));
    assert.equal(s.applications,1+Number(codes.includes("submit")));
    if (s.request==="B") {
      assert.ok(s.voidAt < s.submitted);
      assert.ok(codes.indexOf("void") < codes.indexOf("consent") && codes.indexOf("consent") < codes.indexOf("submit"));
    }
    const local = codes.slice(codes.lastIndexOf("submit")+1);
    assert.equal(s.accepted,local.includes("verify") || local.includes("onTime"));
    assert.equal(s.signed,local.at(-1)==="signed");
    assert.equal(s.eta!==null,s.accepted && s.phase !== "failed");
    assert.ok(s.owner && s.task && (s.signed ? s.due===null : s.due > s.now));
    if (!s.options.length) ends++;
    for (const {code} of s.options) visit([...codes,code],O.follow(ticket,code));
  }
  visit([],requested);
  assert.equal(prefixes,889);
  assert.equal(ends,500); // finite demo paths; NOT customers or observed success rates
});
