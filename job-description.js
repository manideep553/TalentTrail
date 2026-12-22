(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.jobDescription = factory();
})(typeof window !== "undefined" ? window : globalThis, function () {
  function highlights(description) {
    const text = String(description || "").replace(/\s+/g, " ").trim();
    if (!text) return [];
    const sentences = typeof Intl.Segmenter === "function"
      ? [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(text)].reduce((parts, item) => {
        // Some segmenters split technology names such as .NET at the period.
        if (parts.length && !/\s$/.test(parts[parts.length - 1])) parts[parts.length - 1] += item.segment;
        else parts.push(item.segment);
        return parts;
      }, []).map(part => part.trim())
      : text.split(/(?<=[.!?])\s+(?=[A-Z])/);
    const seen = new Set();
    const candidates = sentences.map((sentence, index) => ({ sentence, index,
      score: (/\b(required|must|minimum|mandatory|years?|experience|qualifications?)\b/i.test(sentence) ? 3 : 0)
        + (/\b(build|design|develop|maintain|deliver|responsib|engineer|cloud|backend|frontend|full.?stack|python|java|react|sql|aws|azure|technolog)/i.test(sentence) ? 2 : 0)
    })).filter(item => {
      const key = item.sentence.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return !/\b(equal opportunity|discriminat|privacy policy|cookie policy|all rights reserved)\b/i.test(item.sentence);
    });
    const selected = candidates.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 4).sort((a, b) => a.index - b.index);
    return (selected.length ? selected : [{ sentence: text }]).map(({ sentence }) => {
      if (sentence.length <= 240) return sentence;
      const excerpt = sentence.slice(0, 237);
      const space = excerpt.lastIndexOf(" ");
      return `${excerpt.slice(0, space > 180 ? space : 237)}...`;
    });
  }
  return { highlights };
});
