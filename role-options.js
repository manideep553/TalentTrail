(function (root) {
  const options = [
    { id: "fullstack", label: "Fullstack", title: "Full Stack Developer" },
    { id: "frontend", label: "Frontend", title: "Frontend Developer" },
    { id: "backend", label: "Backend", title: "Backend Developer" },
    { id: "cloud", label: "Cloud", title: "Cloud Engineer" },
    { id: "devops", label: "DevOps", title: "DevOps Engineer" },
    { id: "data", label: "Data", title: "Data Engineer" },
    { id: "qa", label: "QA / Testing", title: "QA Engineer" },
    { id: "mobile", label: "Mobile", title: "Mobile Developer" }
  ];
  function selectedIds(value) {
    const ids = Array.isArray(value) ? value : String(value || "").split(/\s+/);
    return options.filter(option => ids.includes(option.id)).map(option => option.id);
  }
  function searchTitles(categories, custom) {
    const selected = selectedIds(categories);
    const titles = [...options.filter(option => selected.includes(option.id)).map(option => option.title),
      ...(Array.isArray(custom) ? custom : String(custom || "").split(/\r?\n/))];
    const seen = new Set();
    return titles.map(title => String(title).trim().slice(0, 200)).filter(title => {
      const key = title.toLowerCase().replace(/full[\s-]*stack/g, "fullstack").replace(/front[\s-]*end/g, "frontend").replace(/back[\s-]*end/g, "backend").replace(/\s+/g, " ");
      if (!key || seen.has(key)) return false;
      seen.add(key); return true;
    });
  }
  function searchAliases(title) {
    const groups = [
      ["Full Stack Developer", "Fullstack Developer", "Full-Stack Developer", "Full Stack Engineer", "Fullstack Engineer", "Full-Stack Engineer"],
      ["Frontend Developer", "Front End Developer", "Front-End Developer", "Frontend Engineer", "Front End Engineer", "Front-End Engineer"],
      ["Backend Developer", "Back End Developer", "Back-End Developer", "Backend Engineer", "Back End Engineer", "Back-End Engineer"],
      ["Software Development Engineer", "Software Engineer", "Software Developer", "SDE"],
      ["QA Engineer", "Quality Assurance Engineer", "Test Engineer", "Software Tester", "SDET"],
      ["Mobile Developer", "Mobile Engineer", "Android Developer", "iOS Developer"]
    ];
    const normalized = String(title).trim().toLowerCase();
    const group = groups.find(names => names.some(name => name.toLowerCase() === normalized));
    return [...new Set([String(title).trim(), ...(group || [])])];
  }
  const api = { options, selectedIds, searchTitles, searchAliases };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.roleOptions = api;
})(typeof window !== "undefined" ? window : globalThis);
