(function (root) {
  function calculatedYears(experiences = [], now = new Date()) {
    const month = value => {
      const match = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(value || "");
      return match && +match[2] >= 1 && +match[2] <= 12 ? +match[1] * 12 + +match[2] - 1 : null;
    };
    const current = now.getFullYear() * 12 + now.getMonth();
    const ranges = experiences.map(entry => [month(entry.startDate), entry.endDate ? month(entry.endDate) : current])
      .filter(([start, end]) => start !== null && end !== null && end >= start && start <= current)
      .map(([start, end]) => [start, Math.min(end, current)]).sort((a, b) => a[0] - b[0]);
    if (!ranges.length) return null;
    let months = 0, end = -Infinity;
    for (const [start, stop] of ranges) { months += Math.max(0, stop - Math.max(start, end)); end = Math.max(end, stop); }
    return months / 12;
  }
  function effectiveYears(profile, calculated = null) {
    const years = String(profile.experienceOverrideYears ?? "").trim();
    const months = String(profile.experienceOverrideMonths ?? "").trim();
    if (!years && !months) return calculated;
    if ((years && !/^\d{1,2}$/.test(years)) || (months && !/^\d{1,2}$/.test(months)) || Number(months) > 11) {
      throw new Error("Enter whole years (0-99) and months (0-11).");
    }
    return Number(years || 0) + Number(months || 0) / 12;
  }
  function minimumYears(label) {
    const match = /^(\d+(?:\.\d+)?)\s*(?:\+|[-\u2013]\s*\d+(?:\.\d+)?)?\s*YOE$/i.exec(label || "");
    return match ? Number(match[1]) : null;
  }
  function matches(label, years) {
    return group(label, years) !== null;
  }
  function group(label, years) {
    const minimum = minimumYears(label);
    if (typeof years !== "number" || !Number.isFinite(years) || years < 0) return null;
    if (minimum === null) return "unspecified";
    if (minimum < Math.max(0, years - 1) || minimum > years + 1) return null;
    return minimum < years ? "lower" : "current";
  }
  const api = { calculatedYears, effectiveYears, matches, minimumYears, group };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.experienceOptions = api;
})(typeof window !== "undefined" ? window : globalThis);
