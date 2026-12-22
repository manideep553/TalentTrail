(function (root) {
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
  // "lower": the posting asks for less than the candidate has. "current": it asks for up to
  // one year more (a reasonable stretch). "unstated": no numeric minimum was found, so the
  // posting is kept and marked rather than silently dropped. null: out of reach.
  function group(label, years) {
    if (typeof years !== "number" || !Number.isFinite(years) || years < 0) return null;
    const minimum = minimumYears(label);
    if (minimum === null) return "unstated";
    if (minimum >= years + 1) return null;
    return minimum < years ? "lower" : "current";
  }
  // Minimum years a posting asks for, read only from phrases that are about the applicant.
  // "Founded 15 years ago" or "for over 20 years we have..." are not requirements.
  function estimateLabel(text) {
    const source = String(text || "");
    const pattern = /\b(\d{1,2})\s*(\+|(?:-|\u2013|to)\s*(\d{1,2}))?\s*\+?\s*(?:years?|yrs?)\b/gi;
    for (const match of source.matchAll(pattern)) {
      const minimum = Number(match[1]);
      if (minimum > 40) continue;
      const before = source.slice(Math.max(0, match.index - 60), match.index).toLowerCase();
      const after = source.slice(match.index + match[0].length, match.index + match[0].length + 70).toLowerCase();
      if (/^\s*(?:ago|old|in business|of (?:history|service|innovation|growth)|now)\b/.test(after)) continue;
      if (/(?:for|over|past|last|than|nearly|almost)\s+(?:the\s+)?(?:over\s+|more than\s+)?$/.test(before) && !/experience|exp\b/.test(after.slice(0, 30))) continue;
      const aboutApplicant = /experience|\bexp\b|background|hands[- ]on|track record|working (?:with|in|as|on)|in (?:a |an )?(?:similar|relevant|related)|as an? /.test(after)
        || /minimum|at least|requires?|required|must have|experience|qualif|\byoe\b|you have|you bring/.test(before);
      if (!aboutApplicant) continue;
      return match[3] ? `${minimum}-${Number(match[3])} YOE` : `${minimum}+ YOE`;
    }
    return "";
  }
  // Calendar months worked across dated entries. Overlapping roles are counted once,
  // an empty end date means "current", and future time is not counted.
  function totalMonths(experiences = [], now = new Date()) {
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
    return months;
  }
  function formatMonths(total) {
    if (typeof total !== "number" || !Number.isFinite(total) || total < 0) return "";
    const rounded = Math.round(total);
    const years = Math.floor(rounded / 12), months = rounded % 12;
    const part = (count, unit) => `${count} ${unit}${count === 1 ? "" : "s"}`;
    if (!rounded) return "Less than 1 month";
    return [years ? part(years, "year") : "", months ? part(months, "month") : ""].filter(Boolean).join(" ");
  }
  // Short label for a fractional year count, e.g. 4.9166 -> "4.9".
  function formatYears(years) {
    return typeof years === "number" && Number.isFinite(years) ? String(Math.round(years * 10) / 10) : "";
  }
  const api = { effectiveYears, matches, minimumYears, group, estimateLabel, totalMonths, formatMonths, formatYears };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.experienceOptions = api;
})(typeof window !== "undefined" ? window : globalThis);
