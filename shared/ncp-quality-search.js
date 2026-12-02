(function (root) {
  function normalize(value) {
    return String(value ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/đ/g,"d").trim();
  }
  const datePattern = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b|\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g;
  function query(value) {
    const dates = [];
    const text = normalize(value).replace(datePattern, (_, year, month, day, viDay, viMonth, viYear) => {
      dates.push((year || viYear) + "-" + (month || viMonth).padStart(2,"0") + "-" + (day || viDay).padStart(2,"0"));
      return " ";
    });
    return { dates, terms:text.split(/[^\p{L}\p{N}]+/u).filter(Boolean) };
  }
  function matches(search, fields, dates) {
    const text = normalize(fields.join(" "));
    return search.dates.every(day => dates.includes(day)) && search.terms.every(term => text.includes(term));
  }
  const api = { normalize, query, matches };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.NcpQualitySearch = api;
})(globalThis);
