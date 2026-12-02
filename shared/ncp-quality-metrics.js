/* NCP reporting in Vietnam local dates, using the saved issue event history. */
(function (root) {
  const dayMs = 86400000;
  const date = value => value ? new Date(Date.parse(value) + 7 * 3600000).toISOString().slice(0, 10) : "";
  const addDays = (value, days) => new Date(Date.parse(value) + days * dayMs).toISOString().slice(0, 10);
  const terminal = status => status === "closed" || status === "cancelled";
  const replied = status => ["review", "approved", "implementing", "closed"].includes(status);
  const dayCount = (from, to) => from && to ? (Date.parse(to) - Date.parse(from)) / dayMs : null;
  function deadline(issue, asOf) {
    if (terminal(issue.status) || replied(issue.status)) return "";
    if (!issue.due_on) return "none";
    if (issue.due_on < asOf) return "overdue";
    if (issue.due_on <= addDays(asOf, 3)) return "soon";
    return "on_time";
  }
  function report(issues, events, from, to, match = () => true) {
    const byIssue = new Map(issues.map(issue => [issue.id, []]));
    for (const event of events) {
      const list = byIssue.get(event.issue_id);
      if (list) list.push(event);
    }
    const rows = [];
    for (const issue of issues) {
      const history = byIssue.get(issue.id).sort((a, b) => a.at.localeCompare(b.at) || Number(a.id) - Number(b.id));
      const before = history.filter(e => date(e.at) < from);
      const changes = history.filter(e => date(e.at) >= from && date(e.at) <= to);
      const start = before.at(-1);
      const end = changes.at(-1) || start;
      if (!end || !match(end.snapshot)) continue;
      const startOpen = !!start && !terminal(start.status);
      const endOpen = !terminal(end.status);
      const added = changes.some(e => e.action === "opened");
      const reopened = changes.filter(e => terminal(e.old_status) && !terminal(e.status)).length;
      const completed = changes.filter(e => !terminal(e.old_status) && e.status === "closed");
      const cancelled = changes.filter(e => !terminal(e.old_status) && e.status === "cancelled").length;
      if (!startOpen && !endOpen && !changes.length) continue;
      const submission = [...before, ...changes].reverse().find(e => e.action === "submit");
      rows.push({
        issue: end.snapshot, startOpen, endOpen, added, reopened, completed, cancelled, submission,
        responseDays: submission ? dayCount(issue.opened_at, submission.at) : null,
        onTime: !!(submission?.snapshot.due_on && date(submission.at) <= submission.snapshot.due_on),
      });
    }
    const sum = key => rows.reduce((n, row) => n + Number(row[key]), 0);
    return {
      rows, start: sum("startOpen"), end: sum("endOpen"), added: sum("added"),
      reopened: sum("reopened"), cancelled: sum("cancelled"),
      completed: rows.reduce((n, row) => n + row.completed.length, 0),
    };
  }
  const api = { date, addDays, deadline, terminal, replied, report, dayCount };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.NcpQualityMetrics = api;
})(globalThis);
