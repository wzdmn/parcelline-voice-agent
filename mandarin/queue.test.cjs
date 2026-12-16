"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
require("./ops.js");
require("./queue.js");
const {sample, replay, START, STEP, ROUNDS, CUTOFF, capacities} = ParcelQueue;
const row = (plan,id) => plan.rows.find(r => r.id === id);
const slots = plan => plan.history.map(h => h.ids);
const base = sample.find(t => t.id === "Q01");
const complete = (capacity = 1, scenario = "normal") => replay({capacity, scenario, rounds:ROUNDS});

test("an older expired parcel never blocks eligible work; different first picks have a reason", () => {
  const {fifo,risk} = replay();
  for (const plan of [fifo,risk]) {
    assert.deepEqual([plan.expired,plan.waiting.length,plan.review],[1,6,2]);
    assert.equal(row(plan,"Q00").state,"expired");
    assert.equal(row(plan,"Q00").expiredAt,START);
    assert.equal(row(plan,"Q00").request,undefined);
  }
  assert.equal(fifo.next[0].id,"Q01");
  assert.equal(risk.next[0].id,"Q04");
  assert.equal(risk.next[0].latest-START,3);
  assert.equal(fifo.next[0].latest,CUTOFF-1);
});

test("normal single slot: identify the displaced order, extra waiting, and gain", () => {
  const {fifo,risk,riskOnly,fifoOnly,delta} = complete();
  assert.deepEqual(slots(fifo),[["Q01"],["Q02"],["Q03"],[]]);
  assert.deepEqual(slots(risk),[["Q04"],["Q05"],["Q03"],["Q01"]]);
  assert.deepEqual([fifo.accepted,risk.accepted,delta],[3,4,1]);
  assert.deepEqual([riskOnly,fifoOnly],[["Q04","Q05"],["Q02"]]);
  assert.equal(row(risk,"Q01").receipt - row(fifo,"Q01").receipt,30);
  assert.equal(row(risk,"Q01").receipt,CUTOFF);
  assert.equal(row(risk,"Q02").state,"expired");
});

test("receipt failures consume slots and can reverse the result; no look-ahead or retries", () => {
  const {fifo,risk,delta} = complete(1,"blocked");
  assert.deepEqual([fifo.accepted,risk.accepted,delta],[3,2,-1]);
  assert.deepEqual(slots(fifo),slots(complete().fifo));
  assert.deepEqual(slots(risk),slots(complete().risk));
  assert.equal(risk.refused,2);
  for (const id of ["Q04","Q05"]) {
    assert.equal(row(risk,id).state,"refused");
    assert.equal(row(fifo,id).state,"expired");
  }
});

test("eligibility is strict: an unknown fact, lack of consent or invalid time never auto-releases", () => {
  for (const field of ["authorized","sameZone","atStation","confirmed"]) {
    for (const value of [undefined,null,0,1,false,"true"]) {
      const {fifo,risk} = replay({rounds:4},[{...base,[field]:value}]);
      for (const plan of [fifo,risk]) {
        assert.equal(plan.review,1);
        assert.equal(plan.rows[0].state,"review");
        assert.ok(plan.rows[0].reason);
        assert.equal(plan.rows[0].request,undefined);
      }
    }
  }
  for (const patch of [{arrived:START+1},{arrived:-1},{promise:1440},{promise:NaN},{lead:9},{lead:null},{lead:10.5}])
    assert.equal(replay({rounds:4},[{...base,...patch}]).risk.review,1);
});

test("application at the exact delivery bound is allowed, but a minute late is not", () => {
  const exact = {...base, promise:START + base.lead};
  const oneLate = {...exact,promise:exact.promise-1};
  assert.equal(replay({rounds:1},[exact]).risk.accepted,1);
  assert.equal(replay({rounds:1},[oneLate]).risk.expired,1);
  const {risk} = complete();
  assert.equal(row(risk,"Q03").request,row(risk,"Q03").latest);
  assert.equal(row(risk,"Q02").expiredAt,CUTOFF);
  assert.equal(risk.next.length,0);
});

test("break ties by arrival then ID, without depending on array order", () => {
  const batch = [{...base,id:"Q03"},{...base,id:"Q02",arrived:base.arrived-1},base];
  for (const data of [batch,batch.toReversed()]) {
    const {risk,fifo} = replay({capacity:2,rounds:2},data);
    for (const plan of [fifo,risk]) assert.deepEqual(slots(plan),[["Q02","Q01"],["Q03"]]);
  }
});

test("zero capacity expires outstanding cases; generous capacity can remove all differences", () => {
  const zero = complete(0), high = complete(4);
  for (const p of [zero.fifo,zero.risk]) {
    assert.equal(p.expired,7);
    assert.equal(p.review,2);
    assert.equal(p.accepted,0);
    assert.deepEqual(slots(p),[[],[],[],[]]);
  }
  assert.deepEqual([high.fifo.accepted,high.risk.accepted,high.delta],[6,6,0]);
  assert.deepEqual([complete(2).fifo.accepted,complete(2).risk.accepted],[5,6]);
  assert.deepEqual(replay({rounds:4},[]).risk.rows,[]);
});

test("reject duplicate IDs, bad settings, invalid rounds and unknown receipt profiles", () => {
  assert.throws(()=>replay({},[base,base]),/duplicate/);
  assert.throws(()=>replay({},[{...base,id:""}]),/Invalid/);
  for (const patch of [{capacity:-1},{capacity:1.5},{capacity:NaN},{capacity:"1"},{capacity:3},
    {rounds:-1},{rounds:5},{rounds:0.5},{scenario:"unknown"},{scenario:"toString"}])
    assert.throws(()=>replay(patch),/Invalid/);
});

test("every prefix of every selectable run conserves tickets, slots, deadlines and receipts", () => {
  for (const capacity of capacities) for (const scenario of ["normal","blocked"]) {
    const final = complete(capacity,scenario);
    for (let rounds=0; rounds<=ROUNDS; rounds++) {
      const view = replay({capacity,scenario,rounds});
      assert.deepEqual(view,replay({capacity,scenario,rounds}));
      for (const name of ["fifo","risk"]) {
        const p = view[name];
        assert.deepEqual(p.history,final[name].history.slice(0,rounds));
        assert.equal(p.now,START+rounds*STEP);
        assert.equal(p.review+p.expired+p.waiting.length+p.accepted+p.refused,sample.length);
        const submitted = new Set();
        for (const {at,ids} of p.history) {
          assert.ok(ids.length <= capacity);
          assert.ok(at < CUTOFF);
          for (const id of ids) {
            assert.ok(!submitted.has(id)); submitted.add(id);
            const item = row(p,id);
            assert.ok(item.promise - item.lead >= at);
            assert.ok(item.confirmed && item.authorized && item.atStation && item.sameZone);
            assert.equal(item.request,at);
            assert.equal(item.receipt,at+STEP);
            const rejected = scenario==="blocked" && ["Q04","Q05"].includes(id);
            assert.equal(item.state,rejected ? "refused" : "accepted");
          }
        }
        assert.equal(submitted.size,p.accepted+p.refused);
        assert.ok(p.waiting.every(t=>t.latest>=p.now));
        assert.ok(p.rows.every(t=>t.state!=="signed"));
      }
    }
  }
});

test("replay all arrival-order permutations: one-slot benefit is not universal", () => {
  const study = require("./queue-study.cjs")();
  assert.deepEqual(study.map(s => [s.capacity,s.scenario,s.wins,s.ties,s.losses]),[
    [1,"normal",236,484,0], [1,"blocked",0,80,640],
    [2,"normal",576,144,0], [2,"blocked",0,720,0],
    [4,"normal",240,480,0], [4,"blocked",0,720,0]
  ]);
});
