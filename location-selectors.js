(() => {
  const get = id => document.getElementById(id);
  const inputs = { countries: get("countrySearch"), states: get("stateSearch"), cities: get("citySearch") };
  let selected = [];
  let generation = 0;
  const requests = { countries: 0, states: 0, cities: 0 };
  const timers = {};
  const fold = value => String(value || "").toLowerCase().trim();

  function close(kind) {
    requests[kind] += 1;
    get(`${kind}Options`).hidden = true;
    inputs[kind].setAttribute("aria-expanded", "false");
    inputs[kind].removeAttribute("aria-activedescendant");
  }
  function render() {
    get("selectedCities").replaceChildren();
    for (const [index, city] of selected.entries()) {
      const chip = document.createElement("span");
      chip.className = "selected-city";
      const name = document.createElement("span");
      name.textContent = city.label || city.name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove city ${city.name}`);
      remove.title = `Remove ${city.name}`;
      const icon = document.createElement("i");
      icon.dataset.lucide = "x";
      remove.append(icon);
      remove.addEventListener("click", () => { selected.splice(index, 1); changed(); inputs.cities.focus(); });
      chip.append(name, remove);
      get("selectedCities").append(chip);
    }
    inputs.states.disabled = !get("countryCode").value;
    inputs.cities.disabled = !get("countryCode").value || selected.length >= 10;
    const clearCountryBtn = document.querySelector('[data-location-clear="countries"]');
    const clearStateBtn = document.querySelector('[data-location-clear="states"]');
    if (clearCountryBtn) clearCountryBtn.hidden = !get("country").value;
    if (clearStateBtn) clearStateBtn.hidden = !get("state").value;
    inputs.cities.placeholder = selected.length >= 10 ? "10 cities selected" : selected.length ? "Search to add another city" : "All cities. Search to select cities";
    get("locationScope").textContent = !get("country").value ? "Select a country"
      : selected.length ? `${selected.length} selected ${selected.length === 1 ? "city" : "cities"} in ${get("country").value}`
      : get("state").value ? `All cities in ${get("state").value}, ${get("country").value}`
      : `All states and cities in ${get("country").value}`;
    window.renderIcons?.();
  }
  function changed() {
    get("cities").value = JSON.stringify(selected);
    get("location").value = selected.map(city => city.name).join(", ");
    render();
    window.profileChanged?.();
  }
  function clearCountry() {
    get("country").value = ""; get("countryCode").value = "";
    inputs.countries.value = "";
    clearState();
  }
  function clearState() {
    get("state").value = ""; get("stateCode").value = "";
    inputs.states.value = "";
    inputs.cities.value = "";
    selected = [];
    close("states"); close("cities");
  }
  function choose(kind, item) {
    generation += 1;
    close(kind);
    if (kind === "countries") {
      clearState();
      get("country").value = item.name; get("countryCode").value = item.id;
      inputs.countries.value = item.name;
    } else if (kind === "states") {
      clearState();
      get("state").value = item.name; get("stateCode").value = item.id;
      inputs.states.value = item.name;
    } else {
      if (!selected.some(city => city.name === item.name && city.stateCode === item.stateCode)) selected.push(item);
      inputs.cities.value = "";
    }
    changed();
    inputs[kind].focus();
  }
  async function lookup(kind, query) {
    const params = new URLSearchParams({ kind, q: query, country: get("countryCode").value, state: get("stateCode").value });
    const response = await fetch(`/api/locations?${params}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Locations unavailable.");
    return data;
  }
  async function open(kind) {
    const request = ++requests[kind];
    const container = get(`${kind}Options`);
    if (inputs[kind].disabled) return;
    for (const other of Object.keys(inputs)) if (other !== kind) close(other);
    container.hidden = false;
    container.textContent = "Searching...";
    inputs[kind].setAttribute("aria-expanded", "true");
    try {
      const data = await lookup(kind, inputs[kind].value);
      if (request !== requests[kind]) return;
      let options = data.options;
      if (kind === "states") options = [{ id: "", name: "", label: "All states / provinces" }, ...options];
      if (kind === "cities") options = options.filter(item => !selected.some(city => city.name === item.name && city.stateCode === item.stateCode));
      container.replaceChildren();
      for (const [index, item] of options.entries()) {
        const button = document.createElement("button");
        button.type = "button"; button.role = "option"; button.id = `${kind}-option-${index}`; button.tabIndex = -1;
        button.textContent = item.label;
        button.setAttribute("aria-selected", "false");
        button.addEventListener("pointerdown", event => event.preventDefault());
        button.addEventListener("click", () => choose(kind, item));
        container.append(button);
      }
      if (!options.length) container.textContent = "No matching locations.";
    } catch (error) { if (request === requests[kind]) container.textContent = error.message; }
  }
  for (const [kind, input] of Object.entries(inputs)) {
    input.addEventListener("focus", () => open(kind));
    input.addEventListener("input", () => {
      generation += 1;
      requests[kind] += 1;
      if (kind === "countries" && get("country").value && input.value !== get("country").value) {
        const query = input.value; clearCountry(); input.value = query; changed();
      }
      if (kind === "states" && get("state").value && input.value !== get("state").value) {
        const query = input.value; clearState(); input.value = query; changed();
      }
      clearTimeout(timers[kind]);
      timers[kind] = setTimeout(() => open(kind), 150);
    });
    input.addEventListener("blur", () => {
      close(kind);
      if (kind === "countries") input.value = get("country").value;
      if (kind === "states") input.value = get("state").value;
    });
    input.addEventListener("keydown", event => {
      const container = get(`${kind}Options`);
      const options = [...container.querySelectorAll('[role="option"]')];
      const active = options.findIndex(item => item.id === input.getAttribute("aria-activedescendant"));
      if (["ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        if (container.hidden) { open(kind); return; }
        const index = event.key === "ArrowDown" ? Math.min(active + 1, options.length - 1) : Math.max(active - 1, 0);
        options.forEach((item, i) => item.setAttribute("aria-selected", String(i === index)));
        if (options[index]) { input.setAttribute("aria-activedescendant", options[index].id); options[index].scrollIntoView({ block: "nearest" }); }
      }
      if (event.key === "Enter") {
        event.preventDefault();
        if (active >= 0) options[active].click();
        else if (!container.hidden && options.length) options[0].click();
      }
      if (event.key === "Escape") { event.preventDefault(); close(kind); }
    });
  }
  document.querySelectorAll("[data-location-clear]").forEach(button => button.addEventListener("click", () => {
    const kind = button.dataset.locationClear;
    if (kind === "countries") { clearCountry(); close("countries"); }
    else clearState();
    changed();
  }));
  window.locationSelectors = {
    async sync(profile) {
      const version = ++generation;
      Object.keys(inputs).forEach(close);
      inputs.countries.value = profile.country || "";
      inputs.states.value = profile.state || "";
      inputs.cities.value = "";
      try { selected = JSON.parse(profile.cities || "[]"); if (!Array.isArray(selected)) selected = []; } catch { selected = []; }
      if (!selected.length && profile.location && fold(profile.location) !== "remote") selected = String(profile.location).split(/[,\n]/).filter(Boolean).map(name => ({ name: name.trim(), countryCode: profile.countryCode || "", stateCode: profile.stateCode || "" }));
      render();
      if (profile.country && !profile.countryCode) {
        try {
          const data = await lookup("countries", profile.country);
          if (version !== generation) return;
          const legacyCode = { usa: "us", uk: "gb", "united states of america": "us" }[fold(profile.country)] || fold(profile.country);
          const match = data.options.find(item => fold(item.name) === fold(profile.country) || fold(item.id) === legacyCode);
          if (match) { get("country").value = match.name; get("countryCode").value = match.id; inputs.countries.value = match.name; changed(); }
        } catch {}
      }
    }
  };
})();
