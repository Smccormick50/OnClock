// Calendar days — marking days as PTO / sick / holiday / notice, and the
// month grid used on both the employee and admin Calendar tabs.
//
// The first half is pure logic (no Firebase, no DOM reads) so it can be
// unit tested. The DOM helpers at the bottom only touch the document
// when they are *called*, so loading this file in a test is harmless.
//
// A "marker" is one doc in the `calendarDays` collection:
//   { uid, name, date: "YYYY-MM-DD", type, text, scope: "personal"|"company" }
// Markers are labels only — they never change anyone's hour totals.

var CALENDAR_DAY_TYPES = {
  pto: { label: "PTO / vacation", short: "PTO" },
  sick: { label: "Sick day", short: "Sick" },
  holiday: { label: "Holiday / closed", short: "Holiday" },
  notice: { label: "Notice / reminder", short: "Notice" }
};
var CALENDAR_DAY_TYPE_ORDER = ["pto", "sick", "holiday", "notice"];
var CALENDAR_MONTH_NAMES = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

function calTypeLabel(type) {
  return CALENDAR_DAY_TYPES[type] ? CALENDAR_DAY_TYPES[type].label : "Day";
}
function calTypeShort(type) {
  return CALENDAR_DAY_TYPES[type] ? CALENDAR_DAY_TYPES[type].short : "Day";
}

function calIsDateStr(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  var p = value.split("-").map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
}

// "2026-12-18" -> "2026-12"
function calMonthKey(dateStr) { return String(dateStr).slice(0, 7); }

function calShiftMonth(monthKey, delta) {
  var p = monthKey.split("-").map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1 + delta, 1));
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
}

function calMonthLabel(monthKey) {
  var p = monthKey.split("-").map(Number);
  return CALENDAR_MONTH_NAMES[p[1] - 1] + " " + p[0];
}

// First and last calendar day of a month, as YYYY-MM-DD strings.
function calMonthBounds(monthKey) {
  var p = monthKey.split("-").map(Number);
  var last = new Date(Date.UTC(p[0], p[1], 0)).getUTCDate();
  return { start: monthKey + "-01", end: monthKey + "-" + String(last).padStart(2, "0") };
}

// Weeks of the month, Monday first (the app's work week is Monday-Sunday).
// Each week is 7 entries: a YYYY-MM-DD string, or "" for padding days that
// belong to the neighbouring month.
function calMonthGrid(monthKey) {
  var p = monthKey.split("-").map(Number);
  var daysInMonth = new Date(Date.UTC(p[0], p[1], 0)).getUTCDate();
  var firstDow = new Date(Date.UTC(p[0], p[1] - 1, 1)).getUTCDay(); // 0 = Sunday
  var lead = (firstDow + 6) % 7; // Monday = 0
  var cells = [];
  var i;
  for (i = 0; i < lead; i++) cells.push("");
  for (i = 1; i <= daysInMonth; i++) cells.push(monthKey + "-" + String(i).padStart(2, "0"));
  while (cells.length % 7 !== 0) cells.push("");
  var weeks = [];
  for (i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

// Group markers by date. Within a day: company-wide first, then by type
// order, then by text — so the same day always lists the same way.
function calMarkersByDate(markers) {
  var out = {};
  (markers || []).forEach(function (m) {
    if (!m || !m.date) return;
    if (!out[m.date]) out[m.date] = [];
    out[m.date].push(m);
  });
  Object.keys(out).forEach(function (date) {
    out[date].sort(function (a, b) {
      var scopeA = a.scope === "company" ? 0 : 1;
      var scopeB = b.scope === "company" ? 0 : 1;
      if (scopeA !== scopeB) return scopeA - scopeB;
      var typeA = CALENDAR_DAY_TYPE_ORDER.indexOf(a.type);
      var typeB = CALENDAR_DAY_TYPE_ORDER.indexOf(b.type);
      if (typeA !== typeB) return typeA - typeB;
      return String(a.text || "").localeCompare(String(b.text || ""));
    });
  });
  return out;
}

// What one person sees: every company-wide day, plus their own.
function calMarkersForPerson(markers, uid) {
  return (markers || []).filter(function (m) {
    return m.scope === "company" || m.uid === uid;
  });
}

// Checks the form for adding a marker. Returns { ok, error, value }.
function calValidateMarker(input, scope) {
  var type = input && input.type;
  var text = String((input && input.text) || "").trim();
  if (!calIsDateStr(input && input.date)) return { ok: false, error: "Pick a valid date." };
  if (CALENDAR_DAY_TYPE_ORDER.indexOf(type) < 0) return { ok: false, error: "Pick what kind of day this is." };
  if (text.length > 200) return { ok: false, error: "Keep the note under 200 characters." };
  if (type === "notice" && !text) return { ok: false, error: "A notice needs a few words of text." };
  if (scope !== "personal" && scope !== "company") return { ok: false, error: "Unknown calendar type." };
  return { ok: true, error: "", value: { date: input.date, type: type, text: text, scope: scope } };
}

// Checks the "add a missed day" form. Times are "HH:MM" from <input
// type="time">. Returns an error message, or "" when it's fine.
function calValidateMissedDay(dateStr, todayStr, inVal, outVal) {
  if (!calIsDateStr(dateStr)) return "Pick a valid date.";
  if (dateStr >= todayStr) return "Use the Clock In button for today. Missed days must be before today.";
  if (!inVal || !outVal) return "Enter both a clock-in and a clock-out time.";
  if (outVal <= inVal) return "Clock-out has to be after clock-in. If you worked past midnight, add the part before midnight here and the rest on the next day.";
  return "";
}

// True when [newIn, newOut] overlaps a session already on the day.
// Sessions with a missing end (still open / single punch) are ignored.
function calOverlapsExisting(sessions, newInIso, newOutIso) {
  var a = new Date(newInIso).getTime();
  var b = new Date(newOutIso).getTime();
  return (sessions || []).some(function (s) {
    if (!s || !s.clockIn || !s.clockOut) return false;
    var x = new Date(s.clockIn).getTime();
    var y = new Date(s.clockOut).getTime();
    return a < y && b > x;
  });
}

// Markers that fall in a month (YYYY-MM), for the History month lists.
function calMarkersInMonth(markers, monthKey) {
  return (markers || []).filter(function (m) { return calMonthKey(m.date) === monthKey; });
}

// ---------- DOM helpers (only run when called) ----------

// One small colored chip: "PTO", "Sick", "Holiday", "Notice".
function calBadgeEl(marker) {
  var chip = document.createElement("span");
  chip.className = "cal-badge cal-badge-" + (CALENDAR_DAY_TYPES[marker.type] ? marker.type : "notice");
  chip.textContent = calTypeShort(marker.type);
  chip.title = calTypeLabel(marker.type) + (marker.scope === "company" ? " (company-wide)" : "") +
    (marker.text ? ": " + marker.text : "");
  return chip;
}

// Draws a month grid into `container`.
//   opts.monthKey      "YYYY-MM"
//   opts.todayStr      highlights today
//   opts.selectedDate  highlights the selected day
//   opts.cellInfo(dateStr) -> { hoursText: "8h 00m" | "", tags: [marker, ...] }
//   opts.onSelect(dateStr)
function calBuildMonthGrid(container, opts) {
  container.innerHTML = "";
  var grid = document.createElement("div");
  grid.className = "cal-grid";
  ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach(function (name) {
    var head = document.createElement("div");
    head.className = "cal-dow";
    head.textContent = name;
    grid.appendChild(head);
  });
  calMonthGrid(opts.monthKey).forEach(function (week) {
    week.forEach(function (dateStr) {
      if (!dateStr) {
        var pad = document.createElement("div");
        pad.className = "cal-pad";
        grid.appendChild(pad);
        return;
      }
      var info = opts.cellInfo(dateStr) || { hoursText: "", tags: [] };
      var cell = document.createElement("button");
      cell.type = "button";
      cell.className = "cal-day" +
        (dateStr === opts.todayStr ? " today" : "") +
        (dateStr === opts.selectedDate ? " selected" : "") +
        (info.hoursText ? " has-hours" : "");
      var num = document.createElement("span");
      num.className = "cal-num";
      num.textContent = String(Number(dateStr.slice(8)));
      cell.appendChild(num);
      if (info.hoursText) {
        var hours = document.createElement("span");
        hours.className = "cal-hours";
        hours.textContent = info.hoursText;
        cell.appendChild(hours);
      }
      var tags = info.tags || [];
      if (tags.length) {
        var tagRow = document.createElement("span");
        tagRow.className = "cal-tags";
        tags.slice(0, 2).forEach(function (m) { tagRow.appendChild(calBadgeEl(m)); });
        if (tags.length > 2) {
          var more = document.createElement("span");
          more.className = "cal-more";
          more.textContent = "+" + (tags.length - 2);
          tagRow.appendChild(more);
        }
        cell.appendChild(tagRow);
      }
      cell.onclick = function () { opts.onSelect(dateStr); };
      grid.appendChild(cell);
    });
  });
  container.appendChild(grid);
}
