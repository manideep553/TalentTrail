(function (root) {
  const catalog = [
    ["JavaScript", "Java\\s*Script"], ["TypeScript", "Type\\s*Script"],
    ["React", "React(?:\\.?JS)?"], ["Vue", "Vue(?:\\.?JS)?"], ["Angular", "Angular(?:JS)?"],
    ["Node.js", "Node\\.?\\s*JS"], ["Python", "Python(?:[- ]?3)?"], ["Java", "Java"],
    ["Spring Boot", "Spring\\s*Boot"], ["Spring Data JPA", "Spring\\s+Data\\s+JPA"],
    ["SQL", "SQL"], ["PostgreSQL", "PostgreSQL|Postgres"], ["MySQL", "MySQL"],
    ["MongoDB", "MongoDB"], ["Redis", "Redis"], ["AWS", "AWS|Amazon Web Services"],
    ["Azure", "Azure"], ["GCP", "GCP|Google Cloud"], ["Docker", "Docker"],
    ["Kubernetes", "Kubernetes|K8s"], ["GitHub", "Git\\s*Hub"], ["Git", "Git"],
    ["Bitbucket", "Bitbucket"], ["Jenkins", "Jenkins"], ["JUnit", "JUnit"], ["Jest", "Jest"],
    ["HTML", "HTML(?:5)?"], ["CSS", "CSS(?:3)?"], ["C++", "C\\+\\+"], ["C#", "C#"],
    [".NET", "\\.NET"], ["Go", "Golang"], ["Rust", "Rust"], ["Ruby", "Ruby"],
    ["PHP", "PHP"], ["Terraform", "Terraform"], ["OpenCV", "OpenCV"],
    ["NumPy", "Num\\s*Py"], ["Pandas", "Pandas"], ["Jira", "Jira"], ["Figma", "Figma"],
    ["Tableau", "Tableau"], ["Power BI", "Power BI"], ["Excel", "Excel"], ["Salesforce", "Salesforce"]
  ];
  function detect(text) {
    return catalog.map(([name, source]) => {
      const match = new RegExp(`(^|[^a-z0-9])(?:${source})(?=$|[^a-z0-9])`, "i").exec(String(text || ""));
      return match ? {name, index:match.index} : null;
    }).filter(Boolean).sort((a,b)=>a.index-b.index).map(item=>item.name);
  }
  function terms(value) {
    const entries = (Array.isArray(value) ? value : [value]).filter(item=>typeof item === "string").flatMap(item=>item.split(/[,;\n|]+/));
    const result = [], seen = new Set();
    for (let entry of entries) {
      entry = entry.trim().replace(/^[-*\u2022]+\s*/, "")
        .replace(/^(?:(?:programming|technical|core)\s+)?(?:languages|web\/media|frameworks?|databases?|technologies|tools|tech stack|real-time|versioning tools)\s*:\s*[-:]?\s*/i, "").trim();
      if (!entry) continue;
      const paragraph = entry.length > 100 || entry.split(/\s+/).length > 7 || /\b(?:19|20)\d{2}\s+(?:to|[-\u2013])\s*\w/i.test(entry)
        || /\b(?:professional experience|software development engineer|application developer)\b/i.test(entry)
        || /^(?:and|built|build|developed|implemented|guided|improving|standardized|spearheaded|connected|optimizing|reducing|streamlining|supported|responsible|worked)\b/i.test(entry);
      for (const term of paragraph ? detect(entry) : [entry.replace(/[.;:]+$/, "")]) {
        const key = term.toLowerCase();
        if (key && !seen.has(key)) {seen.add(key); result.push(term);}
      }
    }
    return result;
  }
  const aliases={js:"javascript",ts:"typescript",reactjs:"react",vuejs:"vue",angularjs:"angular",node:"nodejs",python3:"python",postgres:"postgresql",k8s:"kubernetes",golang:"go",amazonwebservices:"aws",googlecloud:"gcp"};
  function key(value) {
    const normalized=String(value || "").toLowerCase().replace(/[^a-z0-9+#]/g,"");
    return aliases[normalized] || normalized;
  }
  function pattern(name) {
    const known=catalog.find(([label])=>key(label)===key(name));
    const shortNames={javascript:"Java\\s*Script|JS",typescript:"Type\\s*Script|TS",postgresql:"PostgreSQL|Postgres",go:"Go|Golang"};
    const source=shortNames[key(name)] || (known ? known[1] : String(name || "").replace(/[.*+?^${}()|[\]\\]/g,"\\$&").replace(/\s+/g,"\\s+"));
    return source ? `(^|[^a-z0-9])(?:${source})(?=$|[^a-z0-9])` : "";
  }
  function mentions(text,name) {const source=pattern(name);return Boolean(source) && new RegExp(source,"i").test(String(text || ""));}
  const api = {terms, detect, key, mentions, pattern};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.technologyInput = api;
})(typeof window === "undefined" ? globalThis : window);
