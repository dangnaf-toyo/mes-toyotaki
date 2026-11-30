/* Actual visual IQC intervals use Vietnam time and are independent of report timestamps. */
(() => {
  const timezone = 'Asia/Ho_Chi_Minh';
  const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone });
  const inputFormat = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  const timestampFormat = new Intl.DateTimeFormat('vi-VN', {
    timeZone: timezone, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
  });
  const decimal = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
  const day = (value) => dayFormat.format(new Date(value));
  const input = (value) => value ? inputFormat.format(new Date(value)).replace(' ', 'T') : '';
  const stamp = (value) => value ? timestampFormat.format(new Date(value)) : '—';
  const format = (value) => value == null ? '—' : decimal.format(value);
  const duration = (value) => value == null ? '—' : format(value / 3600) + ' giờ';

  function seconds(start, end, pause) {
    if (!start || !end || pause === '' || pause == null) return null;
    const elapsed = (Date.parse(end) - Date.parse(start)) / 1000;
    const minutes = Number(pause);
    return Number.isFinite(elapsed) && Number.isInteger(minutes) && minutes >= 0 && elapsed >= minutes * 60
      ? elapsed - minutes * 60 : null;
  }

  function timing(round) {
    const net = seconds(round.bat_dau_luc, round.ket_thuc_luc, round.phut_nghi);
    const people = Number(round.so_nguoi_kiem);
    if (net === null || !Number.isInteger(people) || people < 1) return null;
    const checked = Number(round.so_kiem);
    return { day: round.ngay_kiem, start: round.bat_dau_luc, end: round.ket_thuc_luc,
      net, people, labor: net * people, checked, rate: rate(checked, net), laborRate: rate(checked, net * people) };
  }

  function rate(count, elapsed) {
    return elapsed > 0 ? count * 3600 / elapsed : null;
  }

  const people = (round) => [round.nguoi_kiem, ...(round.nguoi_kiem_cung || [])].filter(Boolean);

  function summarize(rounds, target) {
    const actual = rounds.map(timing).filter(Boolean);
    let net = 0, labor = 0, checked = 0, productive = 0;
    for (const t of actual) {
      net += t.net;
      labor += t.labor;
      checked += t.checked;
      if(t.net>0)productive += t.checked;
    }
    const starts = actual.map(t => t.start).sort((a, b) => Date.parse(a) - Date.parse(b));
    let completed = null;
    if (target > 0 && checked === target && actual.length && rounds.reduce((sum,r)=>sum+Number(r.so_kiem),0) === target) {
      completed = actual.reduce((last, t) => Date.parse(t.end) > Date.parse(last) ? t.end : last, actual[0].end);
    }
    return { count: actual.length, unknown: rounds.length - actual.length, net: actual.length ? net : null,
      labor: actual.length ? labor : null, checked, rate: rate(productive, net), laborRate: rate(productive, labor), starts,
      start: starts[0] || null, completed };
  }

  const api = { day, input, stamp, format, duration, seconds, timing, people, rate, summarize };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.IqcActualTime = api;
})();
