(function () {
  "use strict";

  var currentUser = null;
  var currentProfile = null;
  var selectedDate = localDateStr(new Date());
  var users = []; // {id, name, email, role}
  var entriesByUid = {}; // uid -> {sessions, notes}
  var openUid = null; // which employee row is expanded
  var unsubUsers = null;
  var unsubEntries = null;
  var unsubArchives = null;
  var unsubHistoryEntries = null;
  var unsubAudit = null;
  var unsubCompletedApprovals = null;
  var unsubAssignedTasks = null;
  var historyEntryDocs = [];
  var archiveDocs = [];
  var auditDocs = [];
  var completedApprovalDocs = [];
  var assignedTaskDocs = [];
  var calendarDocs = []; // every calendarDays marker (company-wide + each employee's own)
  var unsubCalendarDays = null;
  var calAdminMonth = calMonthKey(selectedDate);
  var calAdminSelected = null;

  function usersCol() { return db.collection("users"); }
  function entryRefFor(uid, dateStr) { return db.collection("entries").doc(entryId(uid, dateStr)); }

  function subscribeUsers() {
    unsubUsers = usersCol().onSnapshot(function (snap) {
      users = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      users.sort(function (a, b) { return (a.name || "").localeCompare(b.name || ""); });
      render();
      renderEmployees();
      populatePeriodEmployeeDropdown();
      populateAuditEmployeeDropdown();
      populateCompletedApprovalEmployeeDropdown();
      populateAssignedTaskEmployeeDropdown();
    }, function (err) { console.error("users snapshot error", err); });
  }

  function populatePeriodEmployeeDropdown() {
    var select = document.getElementById("periodEmployee");
    if (!select) return;
    var previousValue = select.value;
    select.innerHTML = '<option value="">All employees</option>';
    users.forEach(function (user) {
      var opt = document.createElement("option");
      opt.value = user.id;
      opt.textContent = user.name;
      select.appendChild(opt);
    });
    // Keep whatever was selected, if that person still exists in the list.
    if (previousValue && users.some(function (u) { return u.id === previousValue; })) {
      select.value = previousValue;
    }
  }

  function populateAuditEmployeeDropdown() {
    var select = document.getElementById("auditEmployee");
    if (!select) return;
    var previousValue = select.value;
    select.innerHTML = '<option value="">All employees</option>';
    users.forEach(function (user) {
      var option = document.createElement("option");
      option.value = user.id;
      option.textContent = user.name || user.email || "Employee";
      select.appendChild(option);
    });
    if (previousValue && users.some(function (user) { return user.id === previousValue; })) select.value = previousValue;
  }

  function populateCompletedApprovalEmployeeDropdown() {
    var select = document.getElementById("completedApprovalEmployee");
    if (!select) return;
    var previous = select.value;
    select.innerHTML = '<option value="">All employees</option>';
    users.forEach(function (user) {
      var option = document.createElement("option");
      option.value = user.id;
      option.textContent = user.name || user.email || "Employee";
      select.appendChild(option);
    });
    if (previous && users.some(function (user) { return user.id === previous; })) select.value = previous;
  }

  function populateAssignedTaskEmployeeDropdown() {
    var select = document.getElementById("assignedTaskEmployee");
    if (!select) return;
    var previous = select.value;
    select.innerHTML = '<option value="">Select employee</option>';
    users.filter(function (user) { return !currentUser || user.id !== currentUser.uid; }).forEach(function (user) {
      var option = document.createElement("option");
      option.value = user.id;
      option.textContent = user.name || user.email || "Employee";
      select.appendChild(option);
    });
    if (previous && users.some(function (user) { return user.id === previous; })) select.value = previous;
  }

  function subscribeEntriesForDate(dateStr) {
    if (unsubEntries) { unsubEntries(); unsubEntries = null; }
    entriesByUid = {};
    unsubEntries = db.collection("entries").where("date", "==", dateStr).onSnapshot(function (snap) {
      entriesByUid = {};
      snap.docs.forEach(function (d) {
        var data = d.data();
        entriesByUid[data.uid] = { sessions: data.sessions || [], notes: data.notes || [], completedTodos: data.completedTodos || [] };
      });
      render();
    }, function (err) { console.error("entries snapshot error", err); });
  }

  function getEntry(uid) { return entriesByUid[uid] || emptyDay(); }

  // ---------- has this day already been archived? ----------
  // Used to warn admins that editing a day after it's been archived
  // won't update the saved PDF on its own — they'd need to re-run the
  // archive workflow for that date. Cached per uid+date for the
  // session so re-renders don't re-fetch on every keystroke/snapshot.
  var archivedCheckCache = {};
  function checkArchived(uid, dateStr, callback) {
    var key = entryId(uid, dateStr);
    if (key in archivedCheckCache) { callback(archivedCheckCache[key]); return; }
    db.collection("archives").doc(key).get().then(function (snap) {
      archivedCheckCache[key] = snap.exists;
      callback(snap.exists);
    }).catch(function (err) { console.error("archived check error", err); });
  }

  // ---------- combined history tab ----------
  function renderCombinedHistory() {
    var byId = {};
    historyEntryDocs.forEach(function (entry) {
      byId[entry.id || entryId(entry.uid, entry.date)] = Object.assign({}, entry, { recordStatus: "Completed" });
    });
    archiveDocs.forEach(function (entry) {
      byId[entry.id || entryId(entry.uid, entry.date)] = Object.assign({}, entry, { recordStatus: "Archived" });
    });
    var combined = Object.keys(byId).map(function (key) { return byId[key]; });
    combined.sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); });
    renderHistoryGroups(document.getElementById("historyAdminList"), combined, true);
  }

  function subscribeHistory() {
    unsubHistoryEntries = db.collection("entries").where("date", "<", selectedDate).onSnapshot(function (snap) {
      historyEntryDocs = snap.docs.map(function (doc) { return Object.assign({ id: doc.id }, doc.data()); });
      renderCombinedHistory();
    }, function (err) {
      console.error("history entries snapshot error", err);
      document.getElementById("historyAdminList").innerHTML = '<div class="log-empty">Something went wrong loading completed logs.</div>';
    });
    unsubArchives = db.collection("archives").onSnapshot(function (snap) {
      archiveDocs = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      renderCombinedHistory();
    }, function (err) {
      console.error("archives snapshot error", err);
      var listEl = document.getElementById("historyAdminList");
      if (listEl) listEl.innerHTML = '<div class="log-empty">Something went wrong loading archived copies.</div>';
    });
  }

  // ---------- calendar: company-wide days + everyone's marked days ----------
  // Admins can read every marker but only add/remove company-wide ones;
  // an employee's own PTO / sick / notice markers are theirs to manage.
  function subscribeCalendarDays() {
    if (unsubCalendarDays) return;
    unsubCalendarDays = db.collection("calendarDays").onSnapshot(function (snap) {
      calendarDocs = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      window.historyMarkers = calendarDocs; // read by archives.js to badge History rows
      renderAdminCalendar();
      if (unsubArchives) renderCombinedHistory();
    }, function (err) {
      console.error("calendar days error", err);
      var grid = document.getElementById("calGrid");
      if (grid) grid.innerHTML = '<div class="log-empty">The calendar could not load. Publish the updated Firestore rules, then try again.</div>';
    });
  }

  function renderAdminCalendar() {
    var gridEl = document.getElementById("calGrid");
    if (!gridEl) return;
    document.getElementById("calMonthLabel").textContent = calMonthLabel(calAdminMonth);
    var byDate = calMarkersByDate(calendarDocs);
    calBuildMonthGrid(gridEl, {
      monthKey: calAdminMonth,
      todayStr: selectedDate,
      selectedDate: calAdminSelected,
      cellInfo: function (dateStr) { return { hoursText: "", tags: byDate[dateStr] || [] }; },
      onSelect: function (dateStr) { calAdminSelected = dateStr; renderAdminCalendar(); }
    });
    var panel = document.getElementById("calDayPanel");
    if (!calAdminSelected) { panel.style.display = "none"; return; }
    panel.style.display = "block";
    document.getElementById("calDayTitle").textContent = fmtHeaderDate(calAdminSelected);
    var listEl = document.getElementById("calDayMarkers");
    listEl.innerHTML = "";
    var markers = byDate[calAdminSelected] || [];
    if (!markers.length) {
      listEl.innerHTML = '<div class="log-empty">Nothing marked on this day.</div>';
    }
    markers.forEach(function (m) {
      var row = document.createElement("div");
      row.className = "cal-marker-row";
      row.appendChild(calBadgeEl(m));
      var text = document.createElement("span");
      text.className = "cal-marker-text";
      var who = m.scope === "company" ? "Company-wide" : (m.name || "Employee");
      text.textContent = who + (m.text ? " — " + m.text : "");
      row.appendChild(text);
      if (m.scope === "company") {
        var del = document.createElement("button");
        del.className = "cal-marker-del";
        del.textContent = "\u2715";
        del.title = "Remove this company-wide day";
        del.setAttribute("aria-label", "Remove this company-wide day");
        del.onclick = function () {
          db.collection("calendarDays").doc(m.id).delete().catch(function (err) {
            console.error("delete company day error", err);
            alert("Could not remove that day — try again.");
          });
        };
        row.appendChild(del);
      }
      listEl.appendChild(row);
    });
  }

  function addCompanyDay() {
    var status = document.getElementById("calMarkStatus");
    var check = calValidateMarker({
      date: calAdminSelected,
      type: document.getElementById("calMarkType").value,
      text: document.getElementById("calMarkText").value
    }, "company");
    if (!check.ok) { status.textContent = check.error; status.style.color = "var(--punch-red)"; return; }
    status.textContent = "Saving…";
    status.style.color = "";
    db.collection("calendarDays").add({
      uid: currentUser.uid,
      name: currentProfile.name || currentProfile.email || "Admin",
      date: check.value.date,
      type: check.value.type,
      text: check.value.text,
      scope: "company",
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      createdAtIso: new Date().toISOString()
    }).then(function () {
      document.getElementById("calMarkText").value = "";
      status.textContent = "Added for everyone.";
    }).catch(function (err) {
      console.error("add company day error", err);
      status.textContent = "Could not save. The updated Firestore rules may not be published yet.";
      status.style.color = "var(--punch-red)";
    });
  }

  function adminCalGoToMonth(monthKey) {
    calAdminMonth = monthKey;
    calAdminSelected = null;
    renderAdminCalendar();
  }

  // ---------- audit log ----------
  function auditCol() { return db.collection("auditLogs"); }
  function writeAudit(action, targetUser, dateStr, detail) {
    return auditCol().add({
      actorUid: currentUser.uid,
      actorName: currentProfile.name || currentProfile.email || "Admin",
      targetUid: targetUser.id,
      targetName: targetUser.name || targetUser.email || "Employee",
      date: dateStr || "",
      action: action,
      detail: detail || "",
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      createdAtIso: new Date().toISOString()
    }).catch(function (err) { console.error("audit write error", err); });
  }
  function subscribeAudit() {
    // Keep the complete private history available so month and year folders
    // and their CSV files are never silently cut off at an arbitrary limit.
    unsubAudit = auditCol().orderBy("createdAt", "desc").onSnapshot(function (snap) {
      auditDocs = snap.docs.map(function (doc) { return Object.assign({ id: doc.id }, doc.data()); });
      renderAudit();
    }, function (err) {
      console.error("audit snapshot error", err);
      document.getElementById("auditList").innerHTML = '<div class="log-empty">The audit log could not load. Publish the updated Firestore rules, then try again.</div>';
    });
  }

  // ---------- completed Monday-Sunday work approvals ----------
  function subscribeCompletedApprovals() {
    unsubCompletedApprovals = db.collection("weeklyApprovals").where("status", "==", "approved").onSnapshot(function (snap) {
      completedApprovalDocs = snap.docs.map(function (doc) { return Object.assign({ id: doc.id }, doc.data()); });
      renderCompletedApprovals();
    }, function (err) {
      console.error("completed approvals error", err);
      document.getElementById("completedApprovalsList").innerHTML = '<div class="log-empty">Completed approvals could not load. Publish the updated Firestore rules, then try again.</div>';
    });
  }

  // ---------- manager-assigned tasks ----------
  function subscribeAssignedTasks() {
    unsubAssignedTasks = db.collection("assignedTasks").where("assignedByUid", "==", currentUser.uid)
      .onSnapshot(function (snap) {
        assignedTaskDocs = snap.docs.map(function (doc) { return Object.assign({ id: doc.id }, doc.data()); });
        renderAssignedTasks();
      }, function (err) {
        console.error("assigned tasks error", err);
        document.getElementById("assignedTasksList").innerHTML = '<div class="log-empty">Assigned tasks could not load. Publish the updated Firestore rules, then try again.</div>';
      });
  }

  function assignTask() {
    var employeeUid = document.getElementById("assignedTaskEmployee").value;
    var text = document.getElementById("assignedTaskText").value.trim();
    var status = document.getElementById("taskAssignStatus");
    var employee = users.find(function (user) { return user.id === employeeUid; });
    if (!employee || !text) {
      status.textContent = "Select an employee and enter a task.";
      return;
    }
    var button = document.getElementById("assignTaskBtn");
    button.disabled = true;
    status.textContent = "Assigning task…";
    db.collection("assignedTasks").add({
      employeeUid: employee.id,
      employeeName: employee.name || employee.email || "Employee",
      assignedByUid: currentUser.uid,
      assignedByName: currentProfile.name || currentProfile.email || "Manager",
      text: text,
      status: "assigned",
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      createdAtIso: new Date().toISOString(),
      lastUpdatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }).then(function () {
      document.getElementById("assignedTaskText").value = "";
      status.textContent = "Task assigned to " + (employee.name || employee.email || "employee") + ".";
      return writeAudit("assigned_task_created", employee, "", "Assigned task: " + text);
    }).catch(function (err) {
      console.error("assign task error", err);
      status.textContent = "The task could not be assigned. Publish the updated Firestore rules, then try again.";
    }).finally(function () { button.disabled = false; });
  }

  function approveAssignedTask(task) {
    var ref = db.collection("assignedTasks").doc(task.id);
    db.runTransaction(function (tx) {
      return tx.get(ref).then(function (snap) {
        if (!snap.exists || snap.data().status !== "completed") throw new Error("This task is no longer waiting for approval.");
        tx.update(ref, {
          status: "approved",
          approvedAt: firebase.firestore.FieldValue.serverTimestamp(),
          approvedAtIso: new Date().toISOString(),
          approvedByUid: currentUser.uid,
          approvedByName: currentProfile.name || currentProfile.email || "Manager",
          lastUpdatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      });
    }).then(function () {
      var employee = users.find(function (user) { return user.id === task.employeeUid; }) || { id: task.employeeUid, name: task.employeeName };
      return writeAudit("assigned_task_approved", employee, "", "Approved completed task: " + task.text);
    }).catch(function (err) {
      console.error("approve assigned task error", err);
      alert(err.message || "The task could not be approved. Please try again.");
    });
  }

  function cancelAssignedTask(task) {
    if (!confirm("Cancel this assigned task?")) return;
    db.collection("assignedTasks").doc(task.id).delete().then(function () {
      var employee = users.find(function (user) { return user.id === task.employeeUid; }) || { id: task.employeeUid, name: task.employeeName };
      return writeAudit("assigned_task_cancelled", employee, "", "Cancelled assigned task: " + task.text);
    }).catch(function (err) {
      console.error("cancel assigned task error", err);
      alert("The task could not be cancelled. Please try again.");
    });
  }

  function assignedTaskTime(task) {
    var value = task.approvedAt || task.completedAt || task.createdAt || task.approvedAtIso || task.completedAtIso || task.createdAtIso;
    var date = value && typeof value.toDate === "function" ? value.toDate() : new Date(value || 0);
    return Number.isNaN(date.getTime()) ? 0 : date.getTime();
  }

  function renderAssignedTasks() {
    var list = document.getElementById("assignedTasksList");
    if (!list) return;
    list.innerHTML = "";
    var groups = [
      { status: "completed", title: "Ready for your approval" },
      { status: "assigned", title: "Waiting on employee" },
      { status: "approved", title: "Approved" }
    ];
    var found = false;
    groups.forEach(function (group) {
      var tasks = assignedTaskDocs.filter(function (task) { return task.status === group.status; })
        .sort(function (a, b) { return assignedTaskTime(b) - assignedTaskTime(a); });
      if (!tasks.length) return;
      found = true;
      var heading = document.createElement("h3");
      heading.className = "assigned-task-group-title";
      heading.textContent = group.title + " (" + tasks.length + ")";
      list.appendChild(heading);
      tasks.forEach(function (task) {
        var card = document.createElement("div");
        card.className = "assigned-task-card " + task.status;
        var top = document.createElement("div");
        top.className = "assigned-task-card-top";
        var identity = document.createElement("div");
        var employee = document.createElement("div");
        employee.className = "assigned-task-employee";
        employee.textContent = task.employeeName || "Employee";
        var taskText = document.createElement("div");
        taskText.className = "assigned-task-text";
        taskText.textContent = task.text || "Assigned task";
        identity.appendChild(employee);
        identity.appendChild(taskText);
        var badge = document.createElement("span");
        badge.className = "assigned-task-badge " + task.status;
        badge.textContent = task.status === "completed" ? "Needs approval" : (task.status === "approved" ? "Approved" : "Assigned");
        top.appendChild(identity);
        top.appendChild(badge);
        card.appendChild(top);
        var meta = document.createElement("div");
        meta.className = "assigned-task-card-meta";
        if (task.status === "completed") meta.textContent = "Completed " + fmtDateTimeCentral(task.completedAt || task.completedAtIso);
        else if (task.status === "approved") meta.textContent = "Approved " + fmtDateTimeCentral(task.approvedAt || task.approvedAtIso);
        else meta.textContent = "Assigned " + fmtDateTimeCentral(task.createdAt || task.createdAtIso);
        card.appendChild(meta);
        if (task.status === "completed") {
          var approve = document.createElement("button");
          approve.className = "btn compact-btn";
          approve.textContent = "Approve Completion";
          approve.onclick = function () { approveAssignedTask(task); };
          card.appendChild(approve);
        } else if (task.status === "assigned") {
          var cancel = document.createElement("button");
          cancel.className = "btn secondary compact-btn";
          cancel.textContent = "Cancel Task";
          cancel.onclick = function () { cancelAssignedTask(task); };
          card.appendChild(cancel);
        }
        list.appendChild(card);
      });
    });
    if (!found) list.innerHTML = '<div class="log-empty">You have not assigned any tasks yet.</div>';
  }

  function approvalTimeValue(approval) {
    var value = approval.approvedAt || approval.approvedAtIso;
    var date = value && typeof value.toDate === "function" ? value.toDate() : new Date(value || 0);
    return Number.isNaN(date.getTime()) ? 0 : date.getTime();
  }

  function renderCompletedApprovals() {
    var list = document.getElementById("completedApprovalsList");
    var selectedUid = document.getElementById("completedApprovalEmployee").value;
    var visible = completedApprovalDocs.filter(function (approval) {
      return !selectedUid || approval.employeeUid === selectedUid;
    }).sort(function (a, b) { return approvalTimeValue(b) - approvalTimeValue(a); });
    document.getElementById("completedApprovalSummary").textContent = visible.length + (visible.length === 1 ? " approved week" : " approved weeks");
    list.innerHTML = "";
    if (!visible.length) {
      list.innerHTML = '<div class="log-empty">No completed work approvals match this selection.</div>';
      return;
    }
    visible.forEach(function (approval) {
      var card = document.createElement("div");
      card.className = "approval-card completed";
      var top = document.createElement("div");
      top.className = "approval-card-top";
      var identity = document.createElement("div");
      var title = document.createElement("div");
      title.className = "approval-card-title";
      title.textContent = approval.employeeName || "Employee";
      var meta = document.createElement("div");
      meta.className = "approval-card-meta";
      meta.textContent = workWeekLabel(approval.weekStart) + " · Approved by " +
        (approval.approvedByName || approval.approverName || "Approver") +
        (approval.approvedAt || approval.approvedAtIso ? " · " + fmtDateTimeCentral(approval.approvedAt || approval.approvedAtIso) : "");
      identity.appendChild(title);
      identity.appendChild(meta);
      var total = document.createElement("div");
      total.className = "approval-card-total";
      total.textContent = fmtDuration(approval.totalMinutes || weeklySnapshotTotal(approval.snapshot));
      top.appendChild(identity);
      top.appendChild(total);
      card.appendChild(top);

      var details = document.createElement("details");
      var summary = document.createElement("summary");
      summary.textContent = "View Submitted Work Logs";
      details.appendChild(summary);
      details.appendChild(buildWeeklyApprovalLog(approval.snapshot || []));
      card.appendChild(details);

      var actions = document.createElement("div");
      actions.className = "approval-actions";
      var pdf = document.createElement("button");
      pdf.className = "btn secondary";
      pdf.textContent = "Download PDF";
      pdf.onclick = function () { exportWeeklyApprovalPdf(approval); };
      var csv = document.createElement("button");
      csv.className = "btn secondary";
      csv.textContent = "Download CSV";
      csv.onclick = function () { exportWeeklyApprovalCsv(approval); };
      actions.appendChild(pdf);
      actions.appendChild(csv);
      card.appendChild(actions);
      list.appendChild(card);
    });
  }

  function switchTab(tab) {
    var panels = {
      today: document.getElementById("todayTab"),
      history: document.getElementById("historyTab"),
      payperiod: document.getElementById("payPeriodTab"),
      completed: document.getElementById("completedApprovalsTab"),
      tasks: document.getElementById("taskApprovalsTab"),
      calendar: document.getElementById("calendarTab"),
      employees: document.getElementById("employeesTab"),
      audit: document.getElementById("auditTab")
    };
    var buttons = {
      today: document.getElementById("tabTodayBtn"),
      history: document.getElementById("tabHistoryBtn"),
      payperiod: document.getElementById("tabPayPeriodBtn"),
      completed: document.getElementById("tabCompletedApprovalsBtn"),
      tasks: document.getElementById("tabTaskApprovalsBtn"),
      calendar: document.getElementById("tabCalendarBtn"),
      employees: document.getElementById("tabEmployeesBtn"),
      audit: document.getElementById("tabAuditBtn")
    };
    Object.keys(panels).forEach(function (key) {
      panels[key].style.display = key === tab ? "block" : "none";
      buttons[key].classList.toggle("active", key === tab);
    });
    if (tab === "history" && !unsubArchives) subscribeHistory();
    if (tab === "history" || tab === "calendar") subscribeCalendarDays();
    if (tab === "completed" && !unsubCompletedApprovals) subscribeCompletedApprovals();
    if (tab === "tasks" && !unsubAssignedTasks) subscribeAssignedTasks();
    if (tab === "audit" && !unsubAudit) subscribeAudit();
  }

  // ---------- pay period tab ----------
  var lastPeriodRows = null;
  var lastPeriodRange = null;

  function defaultPeriodRange() {
    // Monday through the selected date, this week — by the Central
    // Time calendar, not the device's.
    return { start: mondayForWorkDate(selectedDate), end: selectedDate };
  }

  function calcPayPeriod() {
    var start = document.getElementById("periodStart").value;
    var end = document.getElementById("periodEnd").value;
    var selectedUid = document.getElementById("periodEmployee").value;
    var listEl = document.getElementById("payPeriodList");
    var csvBtn = document.getElementById("periodCsvBtn");
    if (!start || !end || start > end) {
      listEl.innerHTML = '<div class="log-empty">Pick a valid start and end date.</div>';
      csvBtn.style.display = "none";
      return;
    }
    listEl.innerHTML = '<div class="log-empty">Calculating…</div>';
    // Fetched unfiltered by employee (date range only) so this never
    // needs its own composite index — narrowing to one person, if
    // requested, happens client-side just below.
    db.collection("entries").where("date", ">=", start).where("date", "<=", end).get()
      .then(function (snap) {
        var dayRows = []; // {uid, name, date, totalMinutes, notes}
        snap.docs.forEach(function (d) {
          var data = d.data();
          if (selectedUid && data.uid !== selectedUid) return;
          var mins = totalMinutesFor({ sessions: data.sessions || [] });
          var notesJoined = (data.notes || []).map(function (n) { return n.text; }).join(" / ");
          dayRows.push({ uid: data.uid, name: data.name || "Employee", date: data.date, totalMinutes: mins, notes: notesJoined });
        });
        renderPayPeriod(dayRows, start, end, selectedUid);
      })
      .catch(function (err) {
        console.error("pay period query error", err);
        listEl.innerHTML = '<div class="log-empty">Something went wrong loading that range.</div>';
        csvBtn.style.display = "none";
      });
  }

  function renderPayPeriod(dayRows, start, end, selectedUid) {
    lastPeriodRows = dayRows;
    lastPeriodRange = { start: start, end: end };
    var listEl = document.getElementById("payPeriodList");
    var csvBtn = document.getElementById("periodCsvBtn");
    listEl.innerHTML = "";

    if (dayRows.length === 0) {
      listEl.innerHTML = selectedUid
        ? '<div class="log-empty">That employee logged nothing in that range.</div>'
        : '<div class="log-empty">Nobody logged anything in that range.</div>';
      csvBtn.style.display = "none";
      return;
    }

    function addRow(left, right, bold) {
      var row = document.createElement("div");
      row.style.display = "flex";
      row.style.justifyContent = "space-between";
      row.style.alignItems = "center";
      row.style.padding = "8px 0";
      row.style.borderBottom = "1px dashed var(--line)";
      var leftEl = document.createElement("span");
      leftEl.style.fontFamily = "'Barlow Condensed', sans-serif";
      leftEl.style.fontWeight = bold ? "700" : "600";
      leftEl.style.fontSize = bold ? "17px" : "16px";
      leftEl.style.color = bold ? "var(--pine)" : "var(--ink)";
      leftEl.textContent = left;
      var rightEl = document.createElement("span");
      rightEl.style.fontFamily = "'Space Mono', monospace";
      rightEl.style.fontWeight = bold ? "700" : "400";
      rightEl.textContent = right;
      row.appendChild(leftEl);
      row.appendChild(rightEl);
      listEl.appendChild(row);
    }

    if (selectedUid) {
      // One employee selected: show a day-by-day breakdown instead of
      // a single aggregate row, since that's the more useful view
      // when you've already narrowed down to one person.
      var sorted = dayRows.slice().sort(function (a, b) { return a.date.localeCompare(b.date); });
      var total = 0;
      sorted.forEach(function (r) {
        addRow(fmtHeaderDate(r.date), fmtDuration(r.totalMinutes), false);
        total += r.totalMinutes;
      });
      addRow("Total — " + sorted[0].name, fmtDuration(total), true);
    } else {
      var totalsByName = {};
      dayRows.forEach(function (r) {
        totalsByName[r.name] = (totalsByName[r.name] || 0) + r.totalMinutes;
      });
      Object.keys(totalsByName).sort().forEach(function (name) {
        addRow(name, fmtDuration(totalsByName[name]), false);
      });
    }

    csvBtn.style.display = "inline-block";
  }

  function downloadPeriodCsv() {
    if (!lastPeriodRows || !lastPeriodRange) return;
    exportRangeCsv(lastPeriodRows, lastPeriodRange.start, lastPeriodRange.end);
  }

  // ---------- role management ----------
  function toggleRole(user) {
    var newRole = user.role === "admin" ? "employee" : "admin";
    if (user.id === currentUser.uid && newRole === "employee") {
      if (!confirm("Remove your own admin access? You'll lose access to this dashboard.")) return;
    }
    usersCol().doc(user.id).update({ role: newRole }).then(function () {
      return writeAudit("role_changed", user, "", "Changed access from " + (user.role || "employee") + " to " + newRole + ".");
    });
  }

  // ---------- editing an employee's entry (admin correction) ----------
  function saveEntry(uid, name, dateStr, data, auditAction, auditDetail) {
    return entryRefFor(uid, dateStr).set({ uid: uid, name: name, date: dateStr, sessions: data.sessions, notes: data.notes, completedTodos: data.completedTodos || [] })
      .then(function () {
        if (auditAction) return writeAudit(auditAction, { id: uid, name: name }, dateStr, auditDetail);
      });
  }
  function doDeleteNote(user, idx) {
    var data = clone(getEntry(user.id));
    var removed = data.notes.splice(idx, 1)[0];
    saveEntry(user.id, user.name, selectedDate, data, "note_deleted", "Deleted note: " + ((removed && removed.text) || "(blank note)"));
  }
  function doEditNote(user, idx, newText, timeVal) {
    var data = clone(getEntry(user.id));
    var note = data.notes[idx];
    if (!note) return;
    newText = newText.trim();
    if (newText) note.text = newText;
    if (timeVal) note.time = fromTimeInputValue(selectedDate, timeVal);
    saveEntry(user.id, user.name, selectedDate, data, "note_edited", "Edited a work note at " + (timeVal || timeInputValue(note.time)) + " CT.");
  }
  function doDeleteCompletedTodo(user, idx) {
    var data = clone(getEntry(user.id));
    var removed = (data.completedTodos || []).splice(idx, 1)[0];
    saveEntry(user.id, user.name, selectedDate, data, "completed_task_deleted", "Deleted completed task: " + ((removed && removed.text) || "(blank task)"));
  }
  function doEditCompletedTodo(user, idx, newText, timeVal) {
    var data = clone(getEntry(user.id));
    var ct = (data.completedTodos || [])[idx];
    if (!ct) return;
    newText = newText.trim();
    if (newText) ct.text = newText;
    if (timeVal) ct.completedAt = fromTimeInputValue(selectedDate, timeVal);
    saveEntry(user.id, user.name, selectedDate, data, "completed_task_edited", "Edited a completed task at " + (timeVal || timeInputValue(ct.completedAt)) + " CT.");
  }
  function doDeleteSession(user, idx) {
    var data = clone(getEntry(user.id));
    var removed = data.sessions.splice(idx, 1)[0];
    var summary = removed ? ((removed.clockIn ? "in " + fmtTime(removed.clockIn) : "no clock-in") + ", " + (removed.clockOut ? "out " + fmtTime(removed.clockOut) : "no clock-out")) : "punch";
    saveEntry(user.id, user.name, selectedDate, data, "punch_deleted", "Deleted punch (" + summary + ").");
  }
  function doEditSession(user, idx, field, timeVal) {
    var data = clone(getEntry(user.id));
    var sess = data.sessions[idx];
    if (!sess) return;
    var oldValue = sess[field];
    sess[field] = fromTimeInputValue(selectedDate, timeVal);
    saveEntry(user.id, user.name, selectedDate, data, "punch_edited", "Changed " + (field === "clockIn" ? "clock-in" : "clock-out") + " from " + fmtTime(oldValue) + " to " + fmtTime(sess[field]) + " CT.");
  }

  // ---------- rendering ----------
  function render() {
    var listEl = document.getElementById("employeeList");
    listEl.innerHTML = "";
    if (users.length === 0) {
      listEl.innerHTML = '<div class="log-empty">No employees yet.</div>';
      return;
    }
    users.forEach(function (user) {
      var data = getEntry(user.id);
      var row = document.createElement("div");
      row.className = "employee-row";
      row.onclick = function (e) {
        if (e.target.closest("button")) return;
        openUid = openUid === user.id ? null : user.id;
        render();
      };

      var left = document.createElement("div");
      var nameLine = document.createElement("div");
      nameLine.className = "ename";
      nameLine.textContent = user.name;
      if (user.role === "admin") {
        var tag = document.createElement("span");
        tag.className = "role-tag";
        tag.textContent = "Admin";
        nameLine.appendChild(tag);
      }
      var emailLine = document.createElement("div");
      emailLine.className = "eemail";
      emailLine.textContent = user.email || "";
      left.appendChild(nameLine);
      left.appendChild(emailLine);

      var right = document.createElement("div");
      right.style.display = "flex";
      right.style.alignItems = "center";
      right.style.gap = "12px";
      var total = document.createElement("span");
      total.className = "etotal";
      total.textContent = fmtDuration(totalMinutesFor(data));
      right.appendChild(total);

      row.appendChild(left);
      row.appendChild(right);
      listEl.appendChild(row);

      var detail = document.createElement("div");
      detail.className = "detail-panel" + (openUid === user.id ? " open" : "");
      if (openUid === user.id) {
        detail.appendChild(renderDetail(user, data, false, selectedDate));
      }
      listEl.appendChild(detail);
    });
  }

  function renderEmployees() {
    var listEl = document.getElementById("employeesList");
    if (!listEl) return;
    listEl.innerHTML = "";
    if (!users.length) {
      listEl.innerHTML = '<div class="log-empty">No employees yet.</div>';
      return;
    }
    users.forEach(function (user) {
      var row = document.createElement("div");
      row.className = "employee-management-row";
      var identity = document.createElement("div");
      var name = document.createElement("div");
      name.className = "ename";
      name.textContent = user.name || "Employee";
      var email = document.createElement("div");
      email.className = "eemail";
      email.textContent = user.email || "";
      identity.appendChild(name);
      identity.appendChild(email);

      var controls = document.createElement("div");
      controls.className = "employee-access-controls";
      var badge = document.createElement("span");
      badge.className = "access-badge " + (user.role === "admin" ? "admin" : "employee");
      badge.textContent = user.role === "admin" ? "Administrator" : "Employee";
      var roleBtn = document.createElement("button");
      roleBtn.className = "btn secondary compact-btn";
      roleBtn.textContent = user.role === "admin" ? "Remove admin" : "Make admin";
      roleBtn.onclick = function () { toggleRole(user); };
      controls.appendChild(badge);
      controls.appendChild(roleBtn);
      row.appendChild(identity);
      row.appendChild(controls);
      listEl.appendChild(row);
    });
  }

  function auditActionLabel(action) {
    var labels = {
      login: "Signed in",
      clock_in: "Clocked in",
      clock_out: "Clocked out",
      punch_added: "Punch added",
      punch_edited: "Punch edited",
      punch_deleted: "Punch deleted",
      note_added: "Note added",
      note_edited: "Note edited",
      note_deleted: "Note deleted",
      completed_task_added: "Task completed",
      completed_task_edited: "Completed task edited",
      completed_task_deleted: "Completed task deleted",
      assigned_task_created: "Task assigned",
      assigned_task_completed: "Assigned task completed",
      assigned_task_approved: "Assigned task approved",
      assigned_task_cancelled: "Assigned task cancelled",
      role_changed: "Access changed",
      week_submitted: "Work week submitted",
      week_approved: "Work week approved",
      week_returned: "Work week returned"
    };
    return labels[action] || String(action || "Change").replace(/_/g, " ");
  }

  function renderAudit() {
    var listEl = document.getElementById("auditList");
    var select = document.getElementById("auditEmployee");
    if (!listEl || !select) return;
    var selectedUid = select.value;
    var visible = selectedUid ? auditDocs.filter(function (item) { return item.targetUid === selectedUid; }) : auditDocs;
    var summary = document.getElementById("auditFilterSummary");
    if (summary) summary.textContent = visible.length + (visible.length === 1 ? " recorded change" : " recorded changes");
    listEl.innerHTML = "";
    if (!visible.length) {
      listEl.innerHTML = '<div class="archive-empty">No changes have been recorded for this selection yet.</div>';
      return;
    }

    visible.sort(function (a, b) { return auditEventTime(b).getTime() - auditEventTime(a).getTime(); });
    var byYear = {};
    visible.forEach(function (item) {
      var day = auditEventDate(item);
      var year = day.slice(0, 4);
      var month = day.slice(0, 7);
      if (!byYear[year]) byYear[year] = {};
      if (!byYear[year][month]) byYear[year][month] = {};
      if (!byYear[year][month][day]) byYear[year][month][day] = [];
      byYear[year][month][day].push(item);
    });

    Object.keys(byYear).sort().reverse().forEach(function (year, yearIndex) {
      var yearDetails = document.createElement("details");
      yearDetails.className = "audit-year";
      yearDetails.open = yearIndex === 0;
      var yearItems = auditItemsFromGroups(byYear[year]);
      yearDetails.appendChild(makeAuditFolderSummary(year, yearItems.length + (yearItems.length === 1 ? " event" : " events"), "audit-year-summary"));

      var yearContent = document.createElement("div");
      yearContent.className = "audit-year-content";
      var yearButton = document.createElement("button");
      yearButton.className = "btn audit-download-btn";
      yearButton.textContent = "Download " + year + " year file (CSV)";
      yearButton.onclick = function () { exportAuditCsv("audit-log-" + year + ".csv", "Audit Log — " + year, yearItems); };
      yearContent.appendChild(yearButton);

      Object.keys(byYear[year]).sort().reverse().forEach(function (month, monthIndex) {
        var monthDetails = document.createElement("details");
        monthDetails.className = "audit-month";
        monthDetails.open = yearIndex === 0 && monthIndex === 0;
        var monthItems = auditItemsFromGroups(byYear[year][month]);
        monthDetails.appendChild(makeAuditFolderSummary(fmtMonthLabel(month), monthItems.length + (monthItems.length === 1 ? " event" : " events"), "audit-month-summary"));

        var monthContent = document.createElement("div");
        monthContent.className = "audit-month-content";
        var monthButton = document.createElement("button");
        monthButton.className = "btn secondary audit-download-btn";
        monthButton.textContent = "Download " + fmtMonthLabel(month) + " month file (CSV)";
        monthButton.onclick = function () { exportAuditCsv("audit-log-" + month + ".csv", "Audit Log — " + fmtMonthLabel(month), monthItems); };
        monthContent.appendChild(monthButton);

        Object.keys(byYear[year][month]).sort().reverse().forEach(function (day, dayIndex) {
          var dayDetails = document.createElement("details");
          dayDetails.className = "audit-day";
          dayDetails.open = yearIndex === 0 && monthIndex === 0 && dayIndex === 0;
          var dayItems = byYear[year][month][day];
          dayDetails.appendChild(makeAuditFolderSummary(fmtHeaderDate(day), dayItems.length + (dayItems.length === 1 ? " event" : " events"), "audit-day-summary"));
          var dayContent = document.createElement("div");
          dayContent.className = "audit-day-content";
          dayItems.forEach(function (item) { dayContent.appendChild(buildAuditRow(item)); });
          dayDetails.appendChild(dayContent);
          monthContent.appendChild(dayDetails);
        });

        monthDetails.appendChild(monthContent);
        yearContent.appendChild(monthDetails);
      });

      yearDetails.appendChild(yearContent);
      listEl.appendChild(yearDetails);
    });
  }

  function auditEventTime(item) {
    var value = item.createdAt || item.createdAtIso;
    var date = value && typeof value.toDate === "function" ? value.toDate() : new Date(value || 0);
    return Number.isNaN(date.getTime()) ? new Date(0) : date;
  }

  function auditEventDate(item) {
    return localDateStr(auditEventTime(item));
  }

  function auditItemsFromGroups(groups) {
    var items = [];
    Object.keys(groups).forEach(function (key) {
      if (Array.isArray(groups[key])) items = items.concat(groups[key]);
      else items = items.concat(auditItemsFromGroups(groups[key]));
    });
    return items.sort(function (a, b) { return auditEventTime(b).getTime() - auditEventTime(a).getTime(); });
  }

  function makeAuditFolderSummary(titleText, countText, className) {
    var summary = document.createElement("summary");
    summary.className = className;
    var title = document.createElement("span");
    title.className = "audit-folder-title";
    title.textContent = titleText;
    var count = document.createElement("span");
    count.className = "audit-folder-count";
    count.textContent = countText;
    summary.appendChild(title);
    summary.appendChild(count);
    return summary;
  }

  function buildAuditRow(item) {
      var row = document.createElement("div");
      row.className = "audit-row";
      var top = document.createElement("div");
      top.className = "audit-row-top";
      var action = document.createElement("strong");
      action.textContent = auditActionLabel(item.action);
      var when = document.createElement("span");
      when.textContent = fmtDateTimeCentral(item.createdAt || item.createdAtIso);
      top.appendChild(action);
      top.appendChild(when);
      var meta = document.createElement("div");
      meta.className = "audit-meta";
      meta.textContent = item.action === "login"
        ? (item.actorName || "User") + " signed in"
        : (item.actorName || "User") + " changed " + (item.targetName || "Employee") + (item.date ? " · " + fmtHeaderDate(item.date) : "");
      var detail = document.createElement("div");
      detail.className = "audit-detail";
      detail.textContent = item.detail || "No additional details.";
      row.appendChild(top);
      row.appendChild(meta);
      row.appendChild(detail);
      return row;
  }

  function exportAuditCsv(filename, title, items) {
    var rows = [
      [title],
      ["Times shown in Central Time (CT)"],
      [],
      ["Activity Time", "Action", "Performed By", "Employee", "Work Date", "Details"]
    ];
    items.forEach(function (item) {
      rows.push([
        fmtDateTimeCentral(item.createdAt || item.createdAtIso),
        auditActionLabel(item.action),
        item.actorName || "User",
        item.targetName || "Employee",
        item.date ? fmtHeaderDate(item.date) : "",
        item.detail || ""
      ]);
    });
    downloadCsvFile(filename, rows);
  }

  function renderDetail(user, data, readOnly, dateStr) {
    var container = document.createElement("div");

    if (readOnly) {
      var readOnlyNote = document.createElement("div");
      readOnlyNote.className = "read-only-note";
      readOnlyNote.textContent = "Read only — this past log cannot be edited or deleted from Admin.";
      container.appendChild(readOnlyNote);
    } else {
      var archivedNote = document.createElement("div");
      archivedNote.className = "archived-note";
      archivedNote.style.display = "none";
      container.appendChild(archivedNote);
      checkArchived(user.id, dateStr, function (isArchived) {
        if (isArchived) {
          archivedNote.style.display = "block";
          archivedNote.textContent = "This day was already archived. Changes made here won't update the saved PDF — re-run \"Archive daily logs\" for " + dateStr + " from the GitHub Actions tab (with that date entered) to refresh it.";
        }
      });
    }

    var rows = [];
    (data.sessions || []).forEach(function (s, idx) {
      if (s.clockIn) rows.push({ t: s.clockIn, type: "in", idx: idx, sess: s });
      if (s.clockOut) rows.push({ t: s.clockOut, type: "out", idx: idx, sess: s });
    });
    (data.notes || []).forEach(function (n, idx) {
      rows.push({ t: n.time, type: "note", idx: idx, text: n.text });
    });
    (data.completedTodos || []).forEach(function (ct, idx) {
      rows.push({ t: ct.completedAt, type: "todo", idx: idx, text: ct.text });
    });
    rows.sort(function (a, b) { return new Date(a.t) - new Date(b.t); });

    var list = document.createElement("ul");
    list.className = "log-list";
    if (rows.length === 0) {
      list.innerHTML = '<li class="log-empty">No entries for this day.</li>';
    } else {
      rows.forEach(function (r) {
        var li = document.createElement("li");
        li.className = "log-row";
        var timeDiv = document.createElement("div");
        timeDiv.className = "log-time";
        timeDiv.textContent = fmtTime(r.t);
        li.appendChild(timeDiv);

        var bodyDiv = document.createElement("div");
        bodyDiv.className = "log-body";

        if (r.type === "in") {
          bodyDiv.classList.add("session-in");
          bodyDiv.textContent = "Clocked in";
          li.appendChild(bodyDiv);
          if (!readOnly) li.appendChild(makeSessionEditControls(user, r.idx, "clockIn"));
        } else if (r.type === "out") {
          bodyDiv.classList.add("session-out");
          bodyDiv.textContent = "Clocked out";
          if (r.sess.clockIn) {
            var dur = document.createElement("span");
            dur.className = "dur";
            dur.textContent = "(" + fmtDuration(minutesBetween(r.sess.clockIn, r.sess.clockOut)) + ")";
            bodyDiv.appendChild(dur);
          }
          li.appendChild(bodyDiv);
          if (!readOnly) li.appendChild(makeSessionEditControls(user, r.idx, "clockOut"));
        } else if (r.type === "todo") {
          bodyDiv.classList.add("todo-done");
          bodyDiv.textContent = "\u2713 " + r.text;
          li.appendChild(bodyDiv);
          if (!readOnly) li.appendChild(makeTodoEditControls(user, r.idx, r.text, r.t));
        } else {
          bodyDiv.textContent = r.text;
          li.appendChild(bodyDiv);
          if (!readOnly) li.appendChild(makeNoteEditControls(user, r.idx, r.text, r.t));
        }
        list.appendChild(li);
      });
    }
    container.appendChild(list);

    var exportRow = document.createElement("div");
    exportRow.className = "export-row";
    var exportBtn = document.createElement("button");
    exportBtn.className = "btn secondary";
    exportBtn.textContent = "Export " + user.name + "'s day as PDF";
    exportBtn.onclick = function () { exportDayPdf(user.name, dateStr, data); };
    var exportCsvBtn = document.createElement("button");
    exportCsvBtn.className = "btn secondary";
    exportCsvBtn.textContent = "Export as CSV";
    exportCsvBtn.onclick = function () { exportDayCsv(user.name, dateStr, data); };
    exportRow.appendChild(exportBtn);
    exportRow.appendChild(exportCsvBtn);
    container.appendChild(exportRow);

    return container;
  }

  function makeSessionEditControls(user, idx, field) {
    var wrap = document.createElement("div");
    wrap.style.display = "flex";
    wrap.style.alignItems = "center";
    wrap.style.gap = "2px";

    var editLink = document.createElement("button");
    editLink.className = "edit-link";
    editLink.textContent = "edit";
    var delBtn = document.createElement("button");
    delBtn.className = "del";
    delBtn.title = "Delete this punch";
    delBtn.textContent = "\u2715";
    delBtn.onclick = function () { doDeleteSession(user, idx); };

    editLink.onclick = function () {
      var data = getEntry(user.id);
      var sess = data.sessions[idx];
      var currentIso = sess[field];
      var input = document.createElement("input");
      input.type = "time";
      input.value = timeInputValue(currentIso);
      var saveBtn = document.createElement("button");
      saveBtn.textContent = "Save";
      var box = document.createElement("div");
      saveBtn.onclick = function () {
        doEditSession(user, idx, field, input.value);
        box.remove();
        editLink.disabled = false;
      };
      var row = wrap.parentElement;
      box.className = "edit-inline";
      box.appendChild(input);
      box.appendChild(saveBtn);
      row.appendChild(box);
      editLink.disabled = true;
    };

    wrap.appendChild(editLink);
    wrap.appendChild(delBtn);
    return wrap;
  }

  function makeNoteEditControls(user, idx, currentText, currentTimeIso) {
    var wrap = document.createElement("div");
    wrap.style.display = "flex";
    wrap.style.alignItems = "center";
    wrap.style.gap = "2px";

    var editLink = document.createElement("button");
    editLink.className = "edit-link";
    editLink.textContent = "edit";
    var delBtn = document.createElement("button");
    delBtn.className = "del";
    delBtn.title = "Delete this note";
    delBtn.textContent = "\u2715";
    delBtn.onclick = function () { doDeleteNote(user, idx); };

    editLink.onclick = function () {
      var input = document.createElement("input");
      input.type = "text";
      input.value = currentText;
      input.style.flex = "1";
      input.style.minWidth = "140px";
      input.style.fontFamily = "'Source Sans 3', sans-serif";
      input.style.fontSize = "16px";
      input.style.padding = "3px 6px";
      input.style.border = "1px solid var(--line)";
      input.style.borderRadius = "4px";
      input.style.background = "var(--paper)";
      input.style.color = "var(--ink)";

      var timeInput = document.createElement("input");
      timeInput.type = "time";
      timeInput.value = timeInputValue(currentTimeIso);

      var saveBtn = document.createElement("button");
      saveBtn.textContent = "Save";
      var box = document.createElement("div");
      saveBtn.onclick = function () {
        doEditNote(user, idx, input.value, timeInput.value);
        box.remove();
        editLink.disabled = false;
      };
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") saveBtn.click();
      });
      var row = wrap.parentElement;
      box.className = "edit-inline";
      box.style.flex = "1";
      box.appendChild(input);
      box.appendChild(timeInput);
      box.appendChild(saveBtn);
      row.appendChild(box);
      editLink.disabled = true;
    };

    wrap.appendChild(editLink);
    wrap.appendChild(delBtn);
    return wrap;
  }

  // Lets an admin correct a completed to-do's text and/or the time it
  // was completed, in one inline editor.
  function makeTodoEditControls(user, idx, currentText, currentTimeIso) {
    var wrap = document.createElement("div");
    wrap.style.display = "flex";
    wrap.style.alignItems = "center";
    wrap.style.gap = "2px";

    var editLink = document.createElement("button");
    editLink.className = "edit-link";
    editLink.textContent = "edit";
    var delBtn = document.createElement("button");
    delBtn.className = "del";
    delBtn.title = "Remove this from the log";
    delBtn.textContent = "\u2715";
    delBtn.onclick = function () { doDeleteCompletedTodo(user, idx); };

    editLink.onclick = function () {
      var textInput = document.createElement("input");
      textInput.type = "text";
      textInput.value = currentText;
      textInput.style.flex = "1";
      textInput.style.minWidth = "140px";
      textInput.style.fontFamily = "'Source Sans 3', sans-serif";
      textInput.style.fontSize = "16px";
      textInput.style.padding = "3px 6px";
      textInput.style.border = "1px solid var(--line)";
      textInput.style.borderRadius = "4px";
      textInput.style.background = "var(--paper)";
      textInput.style.color = "var(--ink)";

      var timeInput = document.createElement("input");
      timeInput.type = "time";
      timeInput.value = timeInputValue(currentTimeIso);

      var saveBtn = document.createElement("button");
      saveBtn.textContent = "Save";
      var box = document.createElement("div");
      saveBtn.onclick = function () {
        doEditCompletedTodo(user, idx, textInput.value, timeInput.value);
        box.remove();
        editLink.disabled = false;
      };
      textInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter") saveBtn.click();
      });

      var row = wrap.parentElement;
      box.className = "edit-inline";
      box.style.flex = "1";
      box.appendChild(textInput);
      box.appendChild(timeInput);
      box.appendChild(saveBtn);
      row.appendChild(box);
      editLink.disabled = true;
    };

    wrap.appendChild(editLink);
    wrap.appendChild(delBtn);
    return wrap;
  }

  function wireHandlers() {
    document.getElementById("todayDateLabel").textContent = fmtHeaderDate(selectedDate);
    document.getElementById("signOutBtn").onclick = function () { signOutUser(); };
    document.getElementById("tabTodayBtn").onclick = function () { switchTab("today"); };
    document.getElementById("tabHistoryBtn").onclick = function () { switchTab("history"); };
    document.getElementById("tabPayPeriodBtn").onclick = function () { switchTab("payperiod"); };
    document.getElementById("tabCompletedApprovalsBtn").onclick = function () { switchTab("completed"); };
    document.getElementById("tabTaskApprovalsBtn").onclick = function () { switchTab("tasks"); };
    document.getElementById("tabCalendarBtn").onclick = function () { switchTab("calendar"); };
    document.getElementById("calPrevBtn").onclick = function () { adminCalGoToMonth(calShiftMonth(calAdminMonth, -1)); };
    document.getElementById("calNextBtn").onclick = function () { adminCalGoToMonth(calShiftMonth(calAdminMonth, 1)); };
    document.getElementById("calTodayBtn").onclick = function () {
      adminCalGoToMonth(calMonthKey(selectedDate));
      calAdminSelected = selectedDate;
      renderAdminCalendar();
    };
    document.getElementById("calMarkAddBtn").onclick = addCompanyDay;
    document.getElementById("tabEmployeesBtn").onclick = function () { switchTab("employees"); };
    document.getElementById("tabAuditBtn").onclick = function () { switchTab("audit"); };
    document.getElementById("historyEmployee").onchange = renderCombinedHistory;
    document.getElementById("historyMonth").onchange = renderCombinedHistory;
    document.getElementById("auditEmployee").onchange = renderAudit;
    document.getElementById("completedApprovalEmployee").onchange = renderCompletedApprovals;
    document.getElementById("assignTaskBtn").onclick = assignTask;
    document.getElementById("assignedTaskText").addEventListener("keydown", function (event) {
      if (event.key === "Enter") assignTask();
    });

    var defaults = defaultPeriodRange();
    document.getElementById("periodStart").value = defaults.start;
    document.getElementById("periodEnd").value = defaults.end;
    document.getElementById("calcPeriodBtn").onclick = calcPayPeriod;
    document.getElementById("periodCsvBtn").onclick = downloadPeriodCsv;
  }

  // ---------- archive health banner ----------
  // One-time check when the dashboard opens: are there recent days
  // with live entries but no nightly archive? (Logic lives in
  // archivehealth.js so it can be unit tested.) Entries from
  // "yesterday" are given slack because the nightly job can land
  // hours late; anything older than that should already be archived.
  function checkArchiveHealth() {
    var banner = document.getElementById("archiveHealthBanner");
    if (!banner) return;
    var today = localDateStr(new Date());
    var cutoff = healthShiftDate(today, -1);
    var since = healthShiftDate(today, -8);
    Promise.all([
      db.collection("entries").where("date", ">=", since).where("date", "<", cutoff).get(),
      db.collection("archives").where("date", ">=", since).where("date", "<", cutoff).get()
    ]).then(function (results) {
      var entries = results[0].docs.map(function (d) { return d.data(); });
      var archives = results[1].docs.map(function (d) { return d.data(); });
      var message = archiveHealthMessage(findMissingArchives(entries, archives, cutoff));
      banner.textContent = message;
      banner.style.display = message ? "block" : "none";
    }).catch(function (err) { console.error("archive health check error", err); });
  }

  function showDashboard(user, profile) {
    currentUser = user;
    currentProfile = profile;
    document.getElementById("notAdminScreen").style.display = "none";
    document.getElementById("loadingScreen").style.display = "none";
    document.getElementById("dashboardScreen").style.display = "block";
    document.getElementById("welcomeName").textContent = profile.name;
    subscribeUsers();
    subscribeEntriesForDate(selectedDate);
    checkArchiveHealth();
  }

  function showNotAdmin() {
    document.getElementById("loadingScreen").style.display = "none";
    document.getElementById("dashboardScreen").style.display = "none";
    document.getElementById("notAdminScreen").style.display = "block";
  }

  window.addEventListener("DOMContentLoaded", function () {
    wireHandlers();
    onAuthReady(function (user, profile) {
      if (!user) {
        window.location.href = "index.html";
        return;
      }
      if (profile.role !== "admin") {
        showNotAdmin();
        return;
      }
      showDashboard(user, profile);
    });
  });
})();
