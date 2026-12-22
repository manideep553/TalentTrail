(function (root) {
  function postingUrl(value) {
    if (typeof value !== "string" || value.length > 4096) return "";
    try {
      const url = new URL(value);
      return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
    } catch { return ""; }
  }
  function contactEmail(value) {
    if (typeof value !== "string") return "";
    const email = value.trim();
    return email.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(email) ? email : "";
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { postingUrl, contactEmail };
  else root.safeLinks = { postingUrl, contactEmail };
})(typeof window !== "undefined" ? window : globalThis);
