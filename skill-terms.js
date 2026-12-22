// Skill and technology names: the spellings that mean the same thing, and how to find them in text.
// Used by the server (job-review.js) and by the resume tailoring in the browser.
(function (root) {
// Different spellings of the same technology. The first name is the one compared.
const technologyAliases = [
  ["javascript", "js", "ecmascript", "es6"], ["typescript", "ts"], ["react", "reactjs", "react.js"], ["vue", "vuejs", "vue.js"],
  ["angular", "angularjs", "angular.js"], ["node.js", "nodejs", "node"], ["next.js", "nextjs"], ["nuxt", "nuxtjs", "nuxt.js"],
  ["express", "expressjs", "express.js"], ["postgresql", "postgres"], ["mongodb", "mongo"], ["mysql"], ["sql server", "mssql", "ms sql"],
  ["kubernetes", "k8s"], ["go", "golang"], ["c#", "csharp", "c sharp"], [".net", "dotnet", "asp.net", ".net core"], ["c++", "cpp"],
  ["aws", "amazon web services"], ["gcp", "google cloud", "google cloud platform"], ["azure", "microsoft azure"],
  ["spring boot", "springboot"], ["ci/cd", "cicd", "ci cd"], ["rest", "rest api", "rest apis", "restful"], ["html", "html5"], ["css", "css3"],
  ["react native", "reactnative"], ["tailwind", "tailwindcss", "tailwind css"], ["python", "python3"], ["scikit-learn", "sklearn"],
  ["power bi", "powerbi"], ["objective-c", "objective c", "objc"], ["elasticsearch", "elastic search"], ["graphql", "graph ql"]
];
// Technologies recognised in a description when the job provider lists none.
const knownTechnologies = [...new Set([...technologyAliases.map(group => group[0]),
  "java", "kotlin", "swift", "ruby", "rails", "php", "laravel", "django", "flask", "fastapi", "spring", "hibernate", "rust", "scala", "perl",
  "sql", "nosql", "redis", "kafka", "rabbitmq", "oracle", "dynamodb", "cassandra", "snowflake", "bigquery", "redshift", "databricks", "spark",
  "hadoop", "airflow", "dbt", "tableau", "pandas", "numpy", "tensorflow", "pytorch", "docker", "terraform", "ansible", "jenkins", "git",
  "github actions", "gitlab", "linux", "bash", "nginx", "redux", "webpack", "vite", "jest", "cypress", "playwright", "selenium", "junit",
  "pytest", "postman", "jira", "figma", "sass", "bootstrap", "jquery", "svelte", "flutter", "android", "ios", "xcode", "firebase",
  "salesforce", "sap", "servicenow", "microservices", "grpc", "oauth", "prometheus", "grafana", "datadog", "splunk"])];

const squash = value => String(value || "").toLowerCase().replace(/[\s_\-]+/g, " ").trim();
const aliasIndex = new Map(technologyAliases.flatMap(group => group.map(name => [squash(name), group[0]])));
// One comparable key per technology, so "ReactJS", "React.js" and "react" are equal.
function technologyKey(name) {
  const text = squash(name);
  return aliasIndex.get(text) || aliasIndex.get(text.replace(/\./g, "")) || text.replace(/[.\s]/g, "");
}
function spellings(name) {
  const key = technologyKey(name);
  const group = technologyAliases.find(names => names[0] === key);
  return [...new Set([squash(name), ...(group || [])])];
}
// True when the text mentions the name as a whole word ("java" does not match "javascript").
function mentions(text, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[\\s\\-]*");
  return new RegExp(`(^|[^a-z0-9+#])${escaped}($|[^a-z0-9+#]|\\.(?![a-z0-9]))`, "i").test(text);
}
// Names that are also ordinary English words. In free text they only count when written
// the way the technology is ("Go", "REST", "Spring"), not as "go", "rest" or "spring".
const ambiguous = { go: /\bGolang\b|\bGo\b(?!\s+(?:to|for|the|ahead|live|through|above|further|beyond)\b)/, rest: /\bREST(?:ful)?\b/,
  spring: /\bSpring\b(?!\s+(?:of|20\d\d|season|semester|break)\b)/, swift: /\bSwift\b/, express: /\bExpress(?:\.js|JS)?\b(?!\s+(?:delivery|shipping|your|yourself|interest)\b)/,
  spark: /\b(?:Py)?Spark\b/, flask: /\bFlask\b/, rust: /\bRust\b/, rails: /\bRails\b/, oracle: /\bOracle\b/, ruby: /\bRuby\b/, git: /\bGit\b/, sap: /\bSAP\b/, ios: /\biOS\b/, android: /\bAndroid\b/ };

// Skills outside software, so jobs in other fields have keywords to compare too.
const careerSkills = ["project management", "product management", "program management", "stakeholder management", "risk management", "change management",
  "vendor management", "team leadership", "people management", "budgeting", "forecasting", "financial analysis", "financial modelling", "financial modeling",
  "financial reporting", "accounts payable", "accounts receivable", "reconciliation", "bookkeeping", "taxation", "gst", "tds", "gaap", "ifrs", "auditing",
  "internal audit", "payroll", "tally", "quickbooks", "excel", "powerpoint", "credit analysis", "underwriting", "kyc", "aml", "compliance",
  "business analysis", "data analysis", "requirements gathering", "process improvement", "six sigma", "lean", "agile", "scrum", "kanban",
  "recruitment", "talent acquisition", "onboarding", "employee relations", "performance management", "hris", "training", "coaching", "mentoring",
  "sales", "business development", "lead generation", "account management", "key account management", "negotiation", "cold calling", "crm", "hubspot",
  "customer service", "customer success", "customer support", "digital marketing", "content marketing", "email marketing", "social media", "seo", "sem",
  "google ads", "google analytics", "copywriting", "branding", "market research", "public relations", "event management",
  "supply chain", "logistics", "procurement", "inventory management", "warehouse management", "quality assurance", "quality control", "production planning",
  "operations management", "health and safety", "patient care", "clinical research", "medical coding", "medical billing", "nursing", "phlebotomy", "emr", "ehr",
  "curriculum development", "lesson planning", "classroom management", "teaching", "research", "report writing", "autocad", "solidworks", "revit", "photoshop",
  "illustrator", "ui design", "ux design", "user research", "prototyping", "system design", "unit testing", "code review", "data structures", "algorithms"];

// True when free text names the skill, allowing for its other spellings.
// One pattern per name is kept, because every job on the page is checked against the whole list.
const patterns = new Map();
function names(text, name) {
  if (!patterns.has(name)) {
    if (patterns.size > 5000) patterns.clear();
    const escaped = spelling => spelling.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[\\s\\-]*");
    patterns.set(name, ambiguous[technologyKey(name)] || new RegExp(`(^|[^a-z0-9+#])(?:${spellings(name).map(escaped).join("|")})($|[^a-z0-9+#]|\\.(?![a-z0-9]))`, "i"));
  }
  return patterns.get(name).test(text);
}
const api = { technologyAliases, knownTechnologies, careerSkills, squash, technologyKey, spellings, mentions, ambiguous, names };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.skillTerms = api;
})(typeof window !== "undefined" ? window : globalThis);
