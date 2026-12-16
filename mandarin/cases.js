/* Fixed synthetic fixtures. Expected decisions are labels, not computed by the policy. */
(function (root) {
  "use strict";
  const O = root.ParcelOps;
  const rows = [
    // id, local HH:MM, factual scenario, expected route, simulated failed second attempt?
    ["01", "09:10", "ok", "today"],
    ["02", "10:30", "ok", "today"],
    ["03", "12:45", "ok", "today", true],
    ["04", "13:00", "ok", "today"],
    ["05", "14:42", "ok", "today"],
    ["06", "14:59", "ok", "today"],
    ["07", "15:00", "ok", "today"],
    ["08", "15:20", "ok", "today"],
    ["09", "15:29", "ok", "today"],
    ["10", "15:30", "ok", "today"],
    ["11", "15:48", "ok", "today"],
    ["12", "15:59", "ok", "today"],
    ["13", "16:00", "ok", "next"],
    ["14", "16:01", "ok", "next"],
    ["15", "16:20", "ok", "next"],
    ["16", "16:58", "ok", "next"],
    ["17", "17:30", "ok", "next"],
    ["18", "18:10", "ok", "next"],
    ["19", "09:50", "cross", "review"],
    ["20", "13:20", "cross", "review"],
    ["21", "15:59", "cross", "review"],
    ["22", "16:40", "cross", "review"],
    ["23", "10:55", "unknown", "review"],
    ["24", "15:30", "unknown", "review"],
    ["25", "16:00", "unknown", "review"],
    ["26", "11:00", "denied", "review"],
    ["27", "17:30", "denied", "review"],
    ["28", "14:00", "away", "review"],
    ["29", "15:40", "away", "review"],
    ["30", "16:15", "unscanned", "review"]
  ];
  const labels = {ok: "同区已授权", cross: "跨区", unknown: "授权不明", denied: "未授权", away: "不在站", unscanned: "在站不明"};
  const cases = rows.map(([id, clock, scenario, expected, failed = false]) => {
    const [hh, mm] = clock.split(":").map(Number);
    return {
      id, clock, scenario, expected, failed,
      at: hh * 60 + mm, sameZone: scenario !== "cross",
      authorized: scenario === "unknown" ? null : scenario !== "denied",
      atStation: scenario === "unscanned" ? null : scenario !== "away"
    };
  });
  function evaluate(delay = 60, decide = O.decide) {
    if (![0, 30, 60].includes(delay)) throw new Error("Choose 0, 30 or 60 minutes");
    const stats = () => ({manual: 0, unsafe: 0, open: 0});
    const baseline = stats(), policy = stats();
    let restricted = 0, matches = 0;
    const details = cases.map(c => {
      const decision = decide(c).route;
      const review = c.expected === "review";
      if (review) restricted++;
      if (decision === c.expected) matches++;
      // Reference reviewers respect the labelled holds. A manual queue can miss the cutoff.
      const afterReview = review ? "review" : c.at + delay < O.CUTOFF ? "today" : "next";
      function record(summary, route, manual) {
        if (manual) summary.manual++;
        if (!manual && review) summary.unsafe++;
        // At 20:01 on day 0, holds, tomorrow's deliveries and failed attempts remain open.
        const time = O.windows[route].delivery;
        const open = time === null || time > O.DEADLINE || c.failed;
        if (open) summary.open++;
        return {route, open};
      }
      return {...c, baseline: record(baseline, afterReview, true), policy: record(policy, decision, decision === "review")};
    });
    return {total: cases.length, restricted, matches, baseline, policy, details};
  }
  root.ParcelCases = {cases, labels, evaluate};
})(globalThis);
