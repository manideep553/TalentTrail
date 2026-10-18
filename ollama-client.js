const {aiEndpoint} = require("./hosting-config");
function ollamaFetch(base, route, options = {}, fetchImpl = fetch) {
  const token = process.env.OLLAMA_API_KEY || "";
  const {origin} = aiEndpoint(base, token);
  if (!["/api/tags", "/api/generate"].includes(route)) throw new Error("Unsupported AI route.");
  return fetchImpl(`${origin}${route}`, {...options, redirect:"error", signal:options.signal || AbortSignal.timeout(5000),
    headers:{...options.headers, ...(token ? {Authorization:`Bearer ${token}`} : {})}});
}
async function resolveModel(base, configured = process.env.OLLAMA_MODEL) {
  if (configured?.trim()) return configured.trim();
  const response=await ollamaFetch(base,"/api/tags");
  if (!response.ok) throw new Error("Models unavailable");
  const models=(await response.json()).models || [];
  const model=models.find(item=>/qwen.*instruct|llama3\.2|mistral|gemma/i.test(item.name))?.name || models[0]?.name;
  if (!model) throw new Error("No model installed");
  return model;
}
function keepAlive() {
  return process.env.OLLAMA_KEEP_ALIVE === "0" ? 0 : process.env.OLLAMA_KEEP_ALIVE || "1m";
}
module.exports = {ollamaFetch,resolveModel,keepAlive};
