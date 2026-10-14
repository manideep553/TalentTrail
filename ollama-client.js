const {aiEndpoint} = require("./hosting-config");
function ollamaFetch(base, route, options = {}, fetchImpl = fetch) {
  const token = process.env.OLLAMA_API_KEY || "";
  const {origin} = aiEndpoint(base, token);
  if (!["/api/tags", "/api/generate"].includes(route)) throw new Error("Unsupported AI route.");
  return fetchImpl(`${origin}${route}`, {...options, redirect:"error", signal:options.signal || AbortSignal.timeout(5000),
    headers:{...options.headers, ...(token ? {Authorization:`Bearer ${token}`} : {})}});
}
module.exports = {ollamaFetch};
