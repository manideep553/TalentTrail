function amount(value) {
  if (typeof value !== "number" && !(typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value))) return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function salaryLabel(job = {}) {
  if (job.salary_type === "estimated") return "";
  const original = typeof job.salary_string === "string" ? job.salary_string.trim().replace(/\s+/g," ") : "";
  if (original && /\d/.test(original) && !/^(?:0(?:\.0+)?|n\/?a|not (?:provided|disclosed|available|specified|listed))$/i.test(original)) return original.slice(0,500);
  const minimum = amount(job.min_annual_salary), maximum = amount(job.max_annual_salary);
  const currency = typeof job.salary_currency === "string" ? job.salary_currency.trim().toUpperCase() : "";
  if ((!minimum && !maximum) || !Intl.supportedValuesOf("currency").includes(currency) || (minimum && maximum && minimum > maximum)) return "";
  const number = new Intl.NumberFormat("en",{maximumFractionDigits:2});
  if (minimum && maximum) return `${currency} ${number.format(minimum)}${minimum === maximum ? "" : ` - ${number.format(maximum)}`} / year`;
  return minimum ? `From ${currency} ${number.format(minimum)} / year` : `Up to ${currency} ${number.format(maximum)} / year`;
}

module.exports = { salaryLabel };
