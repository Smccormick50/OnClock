const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBrowserScripts, plain } = require("./helpers/loadBrowserScript");
const c = loadBrowserScripts(["js/calendardays.js"]);

test("month grid starts on Monday and pads to whole weeks", () => {
  // December 2026 starts on a Tuesday and has 31 days -> 5 weeks.
  const weeks = plain(c.calMonthGrid("2026-12"));
  assert.equal(weeks.length, 5);
  assert.deepEqual(weeks[0].slice(0, 3), ["", "2026-12-01", "2026-12-02"]);
  assert.equal(weeks[4][3], "2026-12-31");
  assert.equal(weeks[4][4], "");
  weeks.forEach((w) => assert.equal(w.length, 7));
  assert.equal(weeks.flat().filter(Boolean).length, 31);
});

test("a month that starts on Monday and has 28 days is exactly four weeks", () => {
  const weeks = plain(c.calMonthGrid("2027-02"));
  assert.equal(weeks.length, 4);
  assert.equal(weeks[0][0], "2027-02-01");
  assert.equal(weeks[3][6], "2027-02-28");
});

test("a month starting on Sunday puts day 1 in the last column", () => {
  // Nov 1, 2026 is a Sunday.
  const weeks = plain(c.calMonthGrid("2026-11"));
  assert.deepEqual(weeks[0], ["", "", "", "", "", "", "2026-11-01"]);
});

test("month math crosses year boundaries and handles leap years", () => {
  assert.equal(c.calShiftMonth("2026-12", 1), "2027-01");
  assert.equal(c.calShiftMonth("2027-01", -1), "2026-12");
  assert.equal(c.calShiftMonth("2026-03", -14), "2025-01");
  assert.deepEqual(plain(c.calMonthBounds("2028-02")), { start: "2028-02-01", end: "2028-02-29" });
  assert.deepEqual(plain(c.calMonthBounds("2027-02")), { start: "2027-02-01", end: "2027-02-28" });
  assert.equal(c.calMonthLabel("2026-12"), "December 2026");
  assert.equal(c.calMonthKey("2026-12-18"), "2026-12");
});

test("calIsDateStr rejects impossible dates", () => {
  assert.equal(c.calIsDateStr("2026-12-18"), true);
  assert.equal(c.calIsDateStr("2026-02-30"), false);
  assert.equal(c.calIsDateStr("2026-13-01"), false);
  assert.equal(c.calIsDateStr("12/18/2026"), false);
  assert.equal(c.calIsDateStr(null), false);
});

test("markers on one day list company-wide first, then by type", () => {
  const byDate = plain(c.calMarkersByDate([
    { id: "1", date: "2026-12-24", scope: "personal", type: "notice", text: "dentist" },
    { id: "2", date: "2026-12-24", scope: "personal", type: "pto", text: "" },
    { id: "3", date: "2026-12-24", scope: "company", type: "holiday", text: "Christmas Eve" },
    { id: "4", date: "2026-12-25", scope: "company", type: "holiday", text: "Christmas" },
  ]));
  assert.deepEqual(byDate["2026-12-24"].map((m) => m.id), ["3", "2", "1"]);
  assert.equal(byDate["2026-12-25"].length, 1);
});

test("a person sees company-wide days and only their own personal days", () => {
  const all = [
    { id: "1", uid: "me", scope: "personal", date: "2026-12-01", type: "pto" },
    { id: "2", uid: "them", scope: "personal", date: "2026-12-02", type: "sick" },
    { id: "3", uid: "boss", scope: "company", date: "2026-12-25", type: "holiday" },
  ];
  assert.deepEqual(plain(c.calMarkersForPerson(all, "me")).map((m) => m.id), ["1", "3"]);
});

test("marker validation", () => {
  const ok = c.calValidateMarker({ date: "2026-12-24", type: "pto", text: "  beach  " }, "personal");
  assert.equal(ok.ok, true);
  assert.equal(ok.value.text, "beach");
  assert.equal(c.calValidateMarker({ date: "2026-12-24", type: "pto", text: "" }, "personal").ok, true);
  assert.equal(c.calValidateMarker({ date: "2026-12-24", type: "notice", text: "  " }, "personal").ok, false);
  assert.equal(c.calValidateMarker({ date: "nope", type: "pto", text: "" }, "personal").ok, false);
  assert.equal(c.calValidateMarker({ date: "2026-12-24", type: "vacay", text: "" }, "personal").ok, false);
  assert.equal(c.calValidateMarker({ date: "2026-12-24", type: "pto", text: "x".repeat(201) }, "personal").ok, false);
  assert.equal(c.calValidateMarker({ date: "2026-12-24", type: "pto", text: "" }, "everyone").ok, false);
});

test("missed-day validation", () => {
  const today = "2026-12-18";
  assert.equal(c.calValidateMissedDay("2026-12-17", today, "08:00", "17:00"), "");
  assert.match(c.calValidateMissedDay("2026-12-18", today, "08:00", "17:00"), /Clock In button/);
  assert.match(c.calValidateMissedDay("2026-12-19", today, "08:00", "17:00"), /before today/);
  assert.match(c.calValidateMissedDay("2026-12-17", today, "", "17:00"), /both/);
  assert.match(c.calValidateMissedDay("2026-12-17", today, "08:00", ""), /both/);
  assert.match(c.calValidateMissedDay("2026-12-17", today, "17:00", "08:00"), /after clock-in/);
  assert.match(c.calValidateMissedDay("2026-12-17", today, "08:00", "08:00"), /after clock-in/);
  assert.match(c.calValidateMissedDay("garbage", today, "08:00", "17:00"), /valid date/);
});

test("overlap check only compares complete sessions", () => {
  const sessions = [
    { clockIn: "2026-12-17T14:00:00.000Z", clockOut: "2026-12-17T18:00:00.000Z" },
    { clockIn: "2026-12-17T20:00:00.000Z", clockOut: null },
    { clockIn: null, clockOut: "2026-12-17T21:00:00.000Z" },
  ];
  assert.equal(c.calOverlapsExisting(sessions, "2026-12-17T16:00:00.000Z", "2026-12-17T19:00:00.000Z"), true);
  assert.equal(c.calOverlapsExisting(sessions, "2026-12-17T18:00:00.000Z", "2026-12-17T19:00:00.000Z"), false);
  assert.equal(c.calOverlapsExisting(sessions, "2026-12-17T10:00:00.000Z", "2026-12-17T14:00:00.000Z"), false);
  assert.equal(c.calOverlapsExisting([], "2026-12-17T10:00:00.000Z", "2026-12-17T14:00:00.000Z"), false);
});

test("calMarkersInMonth filters by YYYY-MM", () => {
  const list = [{ date: "2026-12-01" }, { date: "2026-11-30" }, { date: "2027-12-01" }];
  assert.equal(c.calMarkersInMonth(list, "2026-12").length, 1);
});
