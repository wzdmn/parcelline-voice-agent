const test=require("node:test");
const assert=require("node:assert/strict");
require("./replay.js");
const {HEADER,SAMPLE,parse,minute,clock,snapshot,END}=globalThis.ParcelReplay;
const fixture=parse(SAMPLE);
const csv=(...rows)=>[HEADER,...rows].join("\n");
const sent="T001,A,E001,sent,D0-15:20,D0-15:20,D0-20:00";
const ack="T001,A,E002,ack,D0-15:26,D0-15:34,-";
const signed="T001,A,E003,signed,D0-19:59,D0-20:03,-";
const at=(time,rows=fixture)=>snapshot(rows,time);
const first=(time,...rows)=>at(time,parse(csv(...rows))).cases[0];

test("replay: as-of time does not reveal events, counts or tickets from the future",()=>{
  const now=at(930);
  assert.deepEqual(now.cases.map(c=>c.ticket),["T001","T002","T003","T004","T005"]);
  assert.deepEqual([now.chase,now.manual,now.track,now.closed,now.at10,now.at20],[1,1,2,1,2,1]);
  const c=now.cases[0];
  assert.equal(c.code,"chase");
  assert.equal(c.wait,10);
  assert.equal(c.openWait,true);
  assert.equal(c.response,null);
  assert.equal(c.transit,null);
  assert.equal(c.log.length,1);
  assert.equal(c.log[0].kind,"sent");
  // Even a contradictory payload must not taint the view until it becomes known.
  const more=parse(csv(sent,ack,ack.replace("15:26,D0-15:34","15:27,D0-15:35")));
  assert.deepEqual(at(933,more),at(933,more.slice(0,1)));
  assert.deepEqual(at(934,more),at(934,more.slice(0,2)));
  assert.equal(at(935,more).cases[0].status,"记录冲突");
  for (let t=0;t<=END;t+=7) {
    const replay=at(t);
    assert.deepEqual(replay,at(t,fixture.filter(e=>e.received<=t).reverse()));
    assert.equal(replay.cases.length,replay.chase+replay.manual+replay.track+replay.closed);
    for (const item of replay.cases) {
      assert.ok(item.log.every(e=>e.received<=t));
      assert.ok(item.owner&&item.action);
      if (item.response!=null) assert.equal(item.wait,item.response+item.transit);
    }
  }
});
test("replay: exact 10 and 25 minute boundaries and an on-time ACK",()=>{
  assert.equal(first(929,sent).code,"track");
  assert.equal(first(930,sent).code,"chase");
  assert.equal(first(944,sent).code,"chase");
  assert.equal(first(945,sent).owner,"站点值班长");
  const exact=first(930,sent,ack.replace("15:34","15:30"));
  assert.deepEqual([exact.wait,exact.code,exact.status],[10,"track","收到接单回执"]);
  assert.equal(first(930,sent.replaceAll("15:20","15:30")).wait,0);
});
test("replay: wait decomposition, late ACK, retry, scan and verification are distinct",()=>{
  const original=at(930);
  const visible=at(934).cases[0];
  assert.deepEqual([visible.wait,visible.response,visible.transit,visible.openWait],[14,6,8,false]);
  assert.equal(visible.owner,"异常专员");
  assert.equal(visible.code,"manual");
  assert.equal(visible.verifyLag,null);
  const repeat=at(935).cases[0];
  assert.deepEqual([repeat.wait,repeat.repeats,repeat.log.length],[14,1,3]);
  const scan=at(936).cases[0];
  assert.equal(scan.log.at(-1).note,"只作旁证");
  assert.equal(scan.status,visible.status);
  const verified=at(940).cases[0];
  assert.deepEqual([verified.verifyLag,verified.code,verified.status],[6,"track","受理已核实"]);
  assert.deepEqual(at(930),original);
});
test("replay: signing is observed only on receipt; compare event time to original due",()=>{
  const unknown=first(1201,sent,signed);
  assert.equal(unknown.code,"manual");
  assert.equal(unknown.noProof,true);
  assert.equal(unknown.signedAt,null);
  const done=first(1203,sent,signed);
  assert.deepEqual([done.code,done.wait,done.finalLag,done.late],["closed",null,279,false]);
  assert.equal(at(1205).cases.find(c=>c.ticket==="T003").late,true);
  assert.equal(at(1205).cases.find(c=>c.ticket==="T002").signedAt,null);
});
test("replay: stale A cannot confirm B, even if an ACK arrives on cutover",()=>{
  const pending=at(969).cases.at(-1);
  assert.deepEqual([pending.ticket,pending.attempt,pending.old,pending.openWait],["T006","B",1,true]);
  assert.equal(pending.wait,4);
  const current=at(975).cases.at(-1);
  assert.deepEqual([current.code,current.wait,current.response,current.transit],["track",10,6,4]);
  const done=at(2071).cases.at(-1);
  assert.deepEqual([done.late,done.code,done.signedAt],[true,"closed",2070]);
  assert.equal(clock(done.signedAt),"次日 10:30");
  assert.equal(minute("D1-23:59"),END);
  assert.throws(()=>at(-1)); assert.throws(()=>at(2880)); assert.throws(()=>at(932.5));
});
test("replay: missing or contradictory evidence is held, not fabricated or counted as closed",()=>{
  const reject=ack.replace("ack","reject");
  assert.equal(first(980,sent,reject).status,"已拒单，未结案");
  for (const rows of [
    [signed],[ack],[sent,ack.replace("ack","verify")],[sent,reject,signed],
    [sent,ack.replace(",A,",",B,")],[sent,ack.replace("15:26","15:16")],
    [sent,ack,ack.replace("E002","E003")],[sent,sent.replace("E001","E002")],
    [sent,ack,signed.replace("19:59","15:25")],
    [sent,ack,ack.replace("E002,ack","E004,verify")],
    [sent.replace(",A,",",B,"),ack]
  ]) {
    const c=first(END,...rows);
    assert.equal(c.code,"manual");
    assert.equal(c.wait,undefined);
    assert.equal(c.signedAt,undefined);
    assert.equal(c.openWait,undefined);
  }
});
test("replay: importer accepts the template, BOM/CRLF, unsorted events and same-minute events",()=>{
  assert.deepEqual(parse("\uFEFF"+SAMPLE.replaceAll("\n","\r\n")),fixture);
  assert.deepEqual(at(END,[...fixture].reverse()),at(END));
  assert.equal(first(920,ack.replace("15:26,D0-15:34","15:20,D0-15:20"),sent).response,0);
});
test("replay: strict field allowlist, limits, untrusted text and malformed timestamps",()=>{
  const marker="forbiddenExample";
  for (const invalid of [
    "",HEADER,HEADER+"\n",csv(sent)+"\n\n",csv(sent+","+marker),
    csv(sent).replace("due","note"),csv(sent.replace("T001","13800000000")),
    csv(sent.replace("T001","=1+1")),csv(sent.replace("T001",'"T001"')),
    csv(sent.replace("E001",marker)),csv(sent.replace(",A,",",Z,")),
    csv(sent.replace("sent","constructor")),csv(sent.replace("sent","__proto__")),
    csv(sent.replace("15:20","24:20")),csv(sent.replace("15:20","15:60")),
    csv(sent.replace("15:20","15:19")),csv(sent.replace("D0-20:00","-")),
    csv(ack.replace("15:34","15:25")),csv(ack.replace("D0-15:26","D0-01:00\n")),
    csv(ack+"D1-00:00"),"A".repeat(65537),csv(...Array(501).fill(sent)),
    csv(...Array.from({length:51},(_,i)=>sent.replace("T001","T"+(100+i))))
  ]) assert.throws(()=>parse(invalid),e=>!e.message.includes(marker),invalid.slice(0,120));
});
