// Exhaustive sensitivity check, not an estimated demand distribution.
// Keep readiness/deadlines/receipt profiles fixed; permute only the arrival
// times among Q01–Q06, the six initially eligible parcels. No random seed.
"use strict";
require("./ops.js");
require("./queue.js");
const {sample, ROUNDS, replay} = globalThis.ParcelQueue;
function* permutations(values) {
  if (!values.length) yield [];
  for (const value of values) {
    for (const rest of permutations(values.filter(v => v !== value))) yield [value, ...rest];
  }
}
function study() {
  const active = sample.filter(t => /^Q0[1-6]$/.test(t.id));
  const arrival = active.map(t => t.arrived);
  if (new Set(arrival).size !== 6) throw new Error("Expected six distinct arrival times");
  const results = [];
  for (const capacity of [1,2,4]) for (const scenario of ["normal","blocked"]) {
    const summary = {capacity, scenario, wins:0, ties:0, losses:0};
    for (const order of permutations(arrival)) {
      const arrivals = new Map(active.map((t,i) => [t.id, order[i]]));
      const tickets = sample.map(t => arrivals.has(t.id) ? {...t, arrived:arrivals.get(t.id)} : t);
      const {delta} = replay({capacity, scenario, rounds:ROUNDS}, tickets);
      summary[delta > 0 ? "wins" : delta < 0 ? "losses" : "ties"]++;
    }
    results.push(summary);
  }
  return results;
}
if (require.main === module) console.table(study());
module.exports = study;
