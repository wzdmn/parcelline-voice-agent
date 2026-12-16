const test=require("node:test");
const assert=require("node:assert/strict");
require("./flow.js");
const F=globalThis.ParcelFlow;
for(const [input,want] of [["五零二","502"],["五百零二","502"],["五百二十","520"],["５０２ｂ","502B"],["门牌号是502室","502"],["请帮我改成五零二房","502"],["不是四零二，是五零二","502"],["不是402，而是502B","502B"],["410，510",null],["402改502",null],["加我电话13800138000",null],["上海市某路502号",null],["0",null]]){
 test("normalize "+input,()=>assert.equal(F.unitFrom(input),want));
}
function run(utterances){
 const records=[];let s=F.fresh(),response;
 for(const input of utterances){response=F.reduce(s,input,unit=>{records.push(unit);return {unit};});s=response.state;}
 return {records,s,response};
}
test("reject 402, correct to 502, confirm once",()=>{
 assert.deepEqual(run(["四零二","取消","五零二","确认修改","确认修改"]).records,["502"]);
});
test("spoken correction replaces previous pending",()=>{
 assert.deepEqual(run(["四零二","不是四零二，是五零二","确认修改"]).records,["502"]);
});
for(const phrase of ["不确认","不要确认修改","确认修改但是先等等","不是，我想想","可能是502或者503"]){
 test("never apply mixed intent: "+phrase,()=>assert.deepEqual(run(["402",phrase,"确认修改"]).records,[]));
}
test("no action without pending change",()=>assert.deepEqual(run(["确认修改"]).records,[]));
test("a storage failure does not claim a saved ticket",()=>{
 const state=F.reduce(F.fresh(),"502",()=>{throw Error("should not write")}).state;
 const result=F.reduce(state,"确认修改",()=>{throw Error("unavailable")});
 assert.equal(result.ticket,undefined);assert.equal(result.state.phase,"confirm");assert.match(result.text,/未能保存/);
});
