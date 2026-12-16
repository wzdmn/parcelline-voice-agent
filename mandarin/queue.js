/* Deterministic station replay. No clock, speech, storage, I/O or real dispatch. */
(function (root) {
  "use strict";
  const {CUTOFF, decide} = root.ParcelOps;
  const START = 15 * 60 + 20, STEP = 10, ROUNDS = (CUTOFF - START) / STEP;
  const capacities = Object.freeze([0, 1, 2, 4]);
  // Receipt outcomes are only consulted AFTER ranking and reserving the batch.
  const refusals = {normal: [], blocked: ["Q04", "Q05"]};
  function order(id, arrived, promise, lead, facts = {}) {
    return Object.freeze({id, arrived, promise, lead, sameZone: true, authorized: true,
      atStation: true, confirmed: true, ...facts});
  }
  // Local minutes. lead = application through carrier receipt and estimated delivery.
  const sample = Object.freeze([
    order("Q00", 14*60+18, 17*60+10, 120), // too late even at opening
    order("Q01", 14*60+22, 20*60,    200),
    order("Q02", 14*60+28, 19*60+30, 190),
    order("Q03", 14*60+39, 18*60+30, 170),
    order("Q04", 14*60+49, 17*60+23, 120),
    order("Q05", 15*60,    18*60+22, 170),
    order("Q06", 15*60+10, 18*60+45, 180),
    order("Q07", 14*60+32, 17*60,    125, {sameZone: false, confirmed: false}),
    order("Q08", 14*60+41, 17*60,    125, {authorized: null, confirmed: false})
  ]);
  const minute = t => Number.isInteger(t) && t >= 0 && t < 1440;
  function classify(ticket) {
    const {id, arrived, promise, lead, confirmed} = ticket;
    const hold = reason => ({...ticket, id, state:"review", reason, latest:null});
    const plan = decide({...ticket, at:START});
    if (plan.route !== "today") return hold(plan.reason);
    if (confirmed !== true) return hold("尚未确认门牌与窗口，请先征得收件人同意。");
    if (!minute(arrived) || arrived > START || !minute(promise) ||
        !Number.isInteger(lead) || lead < STEP || lead >= 1440)
      return hold("入队时间、承诺或预计耗时待核对。");
    // Exactly on the delivery promise is allowed; exactly at station cut-off is not.
    return {...ticket, latest:Math.min(CUTOFF - 1, promise - lead), state:"waiting"};
  }
  function oldest(a,b) {
    return a.arrived - b.arrived || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  }
  function rank(rows, at, urgent) {
    for (const row of rows) {
      if (row.state === "waiting" && at > row.latest) {
        row.state = "expired";
        row.expiredAt = at;
      }
    }
    const eligible = rows.filter(row => row.state === "waiting");
    return eligible.sort((a,b) => (urgent ? a.latest - b.latest : 0) || oldest(a,b));
  }
  function simulate(rows, urgent, capacity, rounds, refused) {
    const history = [];
    let now = START;
    let waiting = rank(rows, now, urgent);
    for (let i = 0; i < rounds; i++) {
      const batch = waiting.slice(0, capacity);
      history.push({at:now, ids:batch.map(row => row.id)});
      for (const row of batch) {
        row.request = now;
        row.receipt = now + STEP;
        row.state = refused.includes(row.id) ? "refused" : "accepted";
      }
      now += STEP;
      waiting = rank(rows, now, urgent);
    }
    const count = state => rows.filter(row => row.state === state).length;
    return {rows, history, now, waiting, next:waiting.slice(0, capacity), accepted:count("accepted"),
      refused:count("refused"), expired:count("expired"), review:count("review")};
  }
  // Both policies start from the SAME immutable information, not each other's final state.
  // Replaying the same round is idempotent: it never appends actions to a previous run.
  function replay({capacity = 1, rounds = 0, scenario = "normal"} = {}, tickets = sample) {
    if (!capacities.includes(capacity) || !Number.isInteger(rounds) || rounds < 0 || rounds > ROUNDS ||
        typeof scenario !== "string" || !Object.hasOwn(refusals,scenario))
      throw new RangeError("Invalid replay settings");
    if (!Array.isArray(tickets) || tickets.some(t => !t || typeof t.id !== "string" || !/^Q\d{2}$/.test(t.id)) ||
        new Set(tickets.map(t => t.id)).size !== tickets.length) throw new Error("Invalid or duplicate queue ID");
    const run = urgent => simulate(tickets.map(classify), urgent, capacity, rounds, refusals[scenario]);
    const fifo = run(false), risk = run(true);
    const only = (a,b) => a.rows.filter((row,i) =>
      row.state === "accepted" && b.rows[i].state !== "accepted").map(row => row.id);
    return {fifo, risk, rounds, capacity, scenario, delta:risk.accepted - fifo.accepted,
      riskOnly:only(risk,fifo), fifoOnly:only(fifo,risk)};
  }
  root.ParcelQueue = {START, STEP, CUTOFF, ROUNDS, capacities, sample, replay};
})(globalThis);
