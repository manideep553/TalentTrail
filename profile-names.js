(function (root) {
  function fields(profile = {}) {
    const firstName = typeof profile.firstName === "string" ? profile.firstName.trim() : "";
    const lastName = typeof profile.lastName === "string" ? profile.lastName.trim() : "";
    if (firstName || lastName || !profile.fullName) return {firstName, lastName};
    const parts = String(profile.fullName || "").trim().split(/\s+/).filter(Boolean);
    return {firstName:parts.shift() || "", lastName:parts.join(" ")};
  }
  function extractedPart(value) {
    if (typeof value !== "string") return "";
    const text = value.trim();
    return /\p{L}/u.test(text) && !/^(?:unknown|null|none|n\/?a|not (?:specified|provided|found))$/i.test(text) ? text : "";
  }
  function fromExtraction(extracted, current = {}, before = current) {
    let names = fields(extracted);
    if (!extractedPart(names.firstName) && !extractedPart(names.lastName)) names = fields({fullName:extracted.fullName});
    const saved = fields(current), initial = fields(before);
    return Object.fromEntries(["firstName", "lastName"].map(key => [key,
      saved[key] !== initial[key] ? saved[key] : extractedPart(names[key]) || saved[key]
    ]));
  }
  const api = {fields, fromExtraction};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.profileNames = api;
})(typeof window === "undefined" ? globalThis : window);
