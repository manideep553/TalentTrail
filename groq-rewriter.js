// Rewords one resume line through Groq's API (https://console.groq.com), for browsers without on-device AI.
// Runs on the server so the key never reaches a browser. The free plan is shared by the whole site, so each
// person gets a daily share, and a model that reports its limit is left alone until Groq says to come back.
const { promptParts, readReply } = require("./on-device-ai");
const { factProblems } = require("./resume-tailor");
const { createRateLimiter } = require("./security");

const endpoint = "https://api.groq.com/openai/v1/chat/completions";
const defaultModels = "openai/gpt-oss-120b,openai/gpt-oss-20b";
const perDay = 15, perMinute = 4;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const oneLine = (value, limit) => String(value ?? "").replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, limit);
const list = (value, count) => (Array.isArray(value) ? value : []).filter(item => typeof item === "string").slice(0, count).map(item => oneLine(item, 60)).filter(Boolean);

// Contact details have no place in a line being reworded, so they are refused rather than sent.
function hasContactDetails(text, name = "") {
  return /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text) || /(?:\+|\b)\d(?:[\s().-]*\d){9,}/.test(text) || /linkedin\.com|github\.com/i.test(text)
    || (name.length >= 5 && text.toLowerCase().includes(name.toLowerCase()));
}

function createGroqRewriter({ env = process.env, fetch: send = (...args) => fetch(...args), now = Date.now, log = () => {} } = {}) {
  const key = String(env.GROQ_API_KEY || "").trim();
  const models = String(env.GROQ_MODEL || defaultModels).split(",").map(item => item.trim()).filter(Boolean);
  const allow = createRateLimiter();
  const resting = new Map();
  const rest = (model, seconds) => resting.set(model, now() + Math.max(1, seconds) * 1000);

  async function ask(system, user, schema) {
    for (const model of models) {
      if ((resting.get(model) || 0) > now()) continue;
      let response;
      try {
        response = await send(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model, temperature: 0.3, max_completion_tokens: 800, reasoning_effort: "low",
            messages: [{ role: "system", content: system }, { role: "user", content: user }],
            response_format: { type: "json_schema", json_schema: { name: "reworded_line", strict: true, schema } } }) });
      } catch { fail(502, "The online AI did not answer. Your line is unchanged."); }
      if (response.ok) {
        const data = await response.json().catch(() => null);
        try { return readReply(data?.choices?.[0]?.message?.content); } catch { fail(502, "The online AI gave an unreadable answer. Your line is unchanged."); }
      }
      if (response.status === 429) { const wait = Number(response.headers.get("retry-after")); rest(model, wait > 0 ? wait : 60); continue; }
      log(`Groq answered ${response.status} for ${model}.`);
      if (response.status === 401 || response.status === 403) fail(503, "The online AI is not set up correctly on this site. Your line is unchanged.");
      // A retired or overloaded model: let the next one try.
      rest(model, response.status >= 500 ? 60 : 3600);
    }
    const soonest = Math.min(...models.map(model => resting.get(model) || 0)) - now();
    fail(429, soonest > 5 * 60000 ? "The free online AI has reached its limit for now. Try again later today or tomorrow." : "The free online AI is busy. Try again in a minute.");
  }

  return {
    enabled: Boolean(key && models.length),
    async reword(userId, body) {
      if (!this.enabled) fail(503, "The online AI is off on this site.");
      const kind = body.kind === "summary" ? "summary" : "bullet";
      const text = oneLine(body.text, 1201);
      if (!text) fail(400, "There is no text to reword.");
      if (text.length > (kind === "summary" ? 1200 : 600)) fail(400, "This text is too long to reword. Split it into shorter points first.");
      if (hasContactDetails(text, oneLine(body.name, 120))) fail(400, "This text has a name or contact details in it, so we did not send it. Remove them and try again.");
      if (!allow(`${userId}:minute`, perMinute, 60000)) fail(429, "You are going quickly. Wait a minute and try again.");
      if (!allow(`${userId}:day`, perDay, 86400000)) fail(429, `You have used your ${perDay} online AI suggestions for today. Try again tomorrow.`);
      const known = list(body.known, 120);
      let problems = [];
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const parts = promptParts(kind, text, { jobTitle: oneLine(body.jobTitle, 100), keywords: list(body.keywords, 12), problems });
        const suggestion = await ask(parts.system, parts.user, parts.schema);
        problems = suggestion ? factProblems(text, suggestion, known) : ["was empty"];
        if (!problems.length) return suggestion.toLowerCase() === text.toLowerCase() ? { same: true } : { suggestion };
      }
      return { rejected: problems };
    }
  };
}
module.exports = { createGroqRewriter, hasContactDetails, perDay };
