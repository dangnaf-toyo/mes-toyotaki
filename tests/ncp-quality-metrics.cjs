const assert = require("node:assert/strict");
const m = require("../shared/ncp-quality-metrics.js");
const issue = { id:"A",case_id:"ticket",opened_at:"2026-10-21T01:00:00Z",due_on:"2026-11-02" };
const other = { id:"B",case_id:"ticket",opened_at:"2026-11-01T01:00:00Z",due_on:"2026-11-05" };
const event = (i,action,old_status,status,at) => ({ issue_id:i.id,action,old_status,status,at,snapshot:{ ...i,status } });
const events = [
  event(issue,"opened",null,"draft",issue.opened_at),
  event(other,"opened",null,"draft",other.opened_at),
  event(issue,"submit","draft","review","2026-11-02T10:00:00Z"),
  event(issue,"approve","review","approved","2026-11-04T01:00:00Z"),
  event(issue,"close","approved","closed","2026-11-05T01:00:00Z"),
  event(issue,"reopen","closed","returned","2026-11-15T01:00:00Z"),
  event(other,"cancel","draft","cancelled","2026-11-29T05:00:00Z"),
  event(issue,"close","implementing","closed","2026-11-30T17:00:01Z"),
];
const report = m.report([issue,other],events,"2026-11-01","2026-11-30");
assert.deepEqual([report.start,report.added,report.completed,report.reopened,report.cancelled,report.end],[1,1,1,1,1,1]);
assert.equal(report.start+report.added+report.reopened-report.completed-report.cancelled,report.end);
assert.equal(report.rows[0].onTime,true);
assert.equal(m.deadline(report.rows[0].issue,"2026-11-30"),"overdue");
assert.equal(m.deadline({status:"review",due_on:"2026-11-02"},"2026-11-30"),"");
assert.equal(m.date("2026-11-30T17:00:01Z"),"2026-12-01");
assert.equal(m.report([issue,other],events,"2026-12-01","2026-12-31").end,0);
assert.equal(m.report([issue,other],events,"2026-11-01","2026-11-30",i=>i.id==="B").cancelled,1);
console.log("PASS NCP month boundaries UTC+7, history-based carried/closed/reopened/cancelled, on-time and drill-down counts.");
