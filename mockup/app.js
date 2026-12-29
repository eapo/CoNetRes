(function () {
  var STORAGE_KEY = "conetres-mockup-v1";

  var seed = [
    { id: "s1", kind: "available", title: "Community water store", category: "Supplies", location: "North hall", detail: "Sealed containers for neighborhood use.", pending: false },
    { id: "s2", kind: "available", title: "Backup power and charging", category: "Infrastructure", location: "Workshop", detail: "Generator time and phone charging.", pending: false },
    { id: "s3", kind: "available", title: "First-aid and trauma kit", category: "Care", location: "Clinic corner", detail: "Shared kit with trained volunteer.", pending: false },
    { id: "s4", kind: "available", title: "Spare room during evacuation", category: "Shelter", location: "Hill street", detail: "Two beds for a short stay.", pending: false },
    { id: "s5", kind: "available", title: "Repair skills for radios and pumps", category: "Skills", location: "Market yard", detail: "Weekend repair help.", pending: false },
    { id: "s6", kind: "needed", title: "Infant formula and diapers", category: "Care", location: "East block", detail: "Needed this week.", pending: false },
    { id: "s7", kind: "needed", title: "Transport for medicine pickup", category: "Transport", location: "Clinic road", detail: "Ride needed Thursday morning.", pending: false },
    { id: "s8", kind: "needed", title: "Translator for emergency notices", category: "Information", location: "Community board", detail: "Notices need a second language.", pending: false },
    { id: "s9", kind: "available", title: "Safe meeting point map", category: "Information", location: "Town square", detail: "Printed map of muster points.", pending: false },
    { id: "s10", kind: "needed", title: "Neighborhood check-in volunteers", category: "Support", location: "West lane", detail: "Daily check-in for elders.", pending: false }
  ];

  var formSteps = [
    { key: "kind", question: "Offer or need?", type: "choice", options: [
      { value: "available", label: "I can offer a resource" },
      { value: "needed", label: "I need a resource" }
    ]},
    { key: "title", question: "What is it?", type: "text", placeholder: "Water store, ride, repair help" },
    { key: "category", question: "Category?", type: "choice", options: [
      { value: "Supplies", label: "Supplies" },
      { value: "Care", label: "Care" },
      { value: "Shelter", label: "Shelter" },
      { value: "Transport", label: "Transport" },
      { value: "Skills", label: "Skills" },
      { value: "Information", label: "Information" },
      { value: "Support", label: "Support" },
      { value: "Infrastructure", label: "Infrastructure" }
    ]},
    { key: "location", question: "Where?", type: "text", placeholder: "Street, hall, or area" },
    { key: "detail", question: "Details?", type: "textarea", placeholder: "What someone should know" },
    { key: "terms", question: "Terms", type: "terms" }
  ];

  var state = loadState();
  var view = {
    screen: "home",
    listKind: "available",
    query: "",
    category: "all",
    selectedId: null,
    step: 0,
    draft: emptyDraft()
  };

  var screenEl = document.getElementById("screen");
  var drawer = document.getElementById("drawer");
  var offlineToggle = document.getElementById("offline-toggle");
  var pendingCount = document.getElementById("pending-count");

  function emptyDraft() {
    return { kind: "", title: "", category: "", location: "", detail: "", terms: false };
  }

  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (err) {}
    return {
      online: true,
      resources: seed.slice(),
      contacts: [],
      profile: {
        name: "Anonymous neighbor",
        skills: "First aid, radio repair",
        location: "North hall area",
        status: "Preparing at home"
      }
    };
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function pendingTotal() {
    var n = 0;
    state.resources.forEach(function (item) { if (item.pending) n += 1; });
    state.contacts.forEach(function (item) { if (item.pending) n += 1; });
    return n;
  }

  function setOnline(online) {
    state.online = online;
    if (online) {
      state.resources.forEach(function (item) { item.pending = false; });
      state.contacts.forEach(function (item) { item.pending = false; });
    }
    saveState();
    renderChrome();
    render();
  }

  function go(screen, selectedId) {
    view.screen = screen;
    if (selectedId) view.selectedId = selectedId;
    if (screen === "form") {
      view.step = 0;
      view.draft = emptyDraft();
    }
    if (screen === "list") {
      view.query = "";
      view.category = "all";
    }
    drawer.hidden = true;
    render();
  }

  function renderChrome() {
    offlineToggle.textContent = state.online ? "Online" : "Offline";
    offlineToggle.className = state.online ? "chip" : "chip offline";
    pendingCount.textContent = pendingTotal() + " pending";
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function resourceById(id) {
    for (var i = 0; i < state.resources.length; i += 1) {
      if (state.resources[i].id === id) return state.resources[i];
    }
    return null;
  }

  function filteredResources() {
    return state.resources.filter(function (item) {
      if (item.kind !== view.listKind) return false;
      if (view.category !== "all" && item.category !== view.category) return false;
      var hay = (item.title + " " + item.detail + " " + item.location + " " + item.category).toLowerCase();
      return hay.indexOf(view.query.toLowerCase()) !== -1;
    });
  }

  function renderHome() {
    return (
      '<section class="hero">' +
        '<div class="logo" aria-hidden="true"></div>' +
        "<h1>Community Network Resource Mapping</h1>" +
        '<p class="lead">Map what a neighborhood can offer and what it needs during a pandemic, local crisis, or preparedness season.</p>' +
        '<div class="actions">' +
          '<button class="primary" type="button" data-go="form">Add an offer or need</button>' +
          '<button type="button" data-go="list">Browse community resources</button>' +
          '<button type="button" data-go="profile">Open anonymous profile</button>' +
        "</div>" +
      "</section>"
    );
  }

  function renderForm() {
    var step = formSteps[view.step];
    var html = '<p class="step-label">Step ' + (view.step + 1) + " of " + formSteps.length + "</p>";
    html += '<h2 class="question">' + escapeHtml(step.question) + "</h2>";

    if (step.type === "choice") {
      html += '<div class="choice">';
      step.options.forEach(function (option) {
        var selected = view.draft[step.key] === option.value ? " selected" : "";
        html += '<button type="button" class="' + selected + '" data-choice="' + escapeHtml(option.value) + '">' + escapeHtml(option.label) + "</button>";
      });
      html += "</div>";
    } else if (step.type === "terms") {
      html += '<div class="terms">This mockup stores entries only in this browser. A later PHP host would keep the community map. Profiles stay anonymous by default. Contact details are shared only after a request is accepted.</div>';
      html += '<label class="check"><input id="terms-box" type="checkbox"' + (view.draft.terms ? " checked" : "") + "> I accept the terms for anonymous data collection</label>";
    } else if (step.type === "textarea") {
      html += '<textarea id="step-input" placeholder="' + escapeHtml(step.placeholder) + '">' + escapeHtml(view.draft[step.key]) + "</textarea>";
    } else {
      html += '<input class="field" id="step-input" value="' + escapeHtml(view.draft[step.key]) + '" placeholder="' + escapeHtml(step.placeholder) + '">';
    }

    html += '<div class="nav-row">';
    html += '<button type="button" id="prev-step"' + (view.step === 0 ? " disabled" : "") + ">&lt;&lt;</button>";
    html += '<button type="button" id="next-step">' + (view.step === formSteps.length - 1 ? "Send" : "&gt;&gt;") + "</button>";
    html += "</div>";
    return html;
  }

  function renderList() {
    var items = filteredResources();
    var html = '<div class="list-toggle">';
    html += '<button type="button" data-kind="available"' + (view.listKind === "available" ? ' class="active"' : "") + ">Available</button>";
    html += '<button type="button" data-kind="needed"' + (view.listKind === "needed" ? ' class="active"' : "") + ">Needed</button>";
    html += "</div>";
    html += '<div class="filters">';
    html += '<select id="category-filter"><option value="all">All types</option>';
    ["Supplies", "Care", "Shelter", "Transport", "Skills", "Information", "Support", "Infrastructure"].forEach(function (cat) {
      html += '<option value="' + cat + '"' + (view.category === cat ? " selected" : "") + ">" + cat + "</option>";
    });
    html += "</select>";
    html += '<input class="field" id="search-box" value="' + escapeHtml(view.query) + '" placeholder="Search">';
    html += "</div>";

    if (!state.online) {
      html += '<p class="notice">Offline mockup: you can still browse the last saved list and add entries. They stay pending until you switch back online.</p>';
    }

    if (!items.length) {
      html += '<p class="empty">No matching resources.</p>';
    }

    items.forEach(function (item) {
      html += '<button class="resource" type="button" data-open="' + escapeHtml(item.id) + '">';
      html += '<span class="dot ' + (item.pending ? "pending" : item.kind) + '">' + (item.kind === "available" ? "A" : "N") + "</span>";
      html += "<span><strong>" + escapeHtml(item.title) + "</strong><span>" + escapeHtml(item.category) + " · " + escapeHtml(item.location) + (item.pending ? " · pending sync" : "") + "</span></span>";
      html += "</button>";
    });
    return html;
  }

  function renderDetail() {
    var item = resourceById(view.selectedId);
    if (!item) return '<p class="empty">Resource not found.</p>';
    var html = '<p class="meta">' + (item.kind === "available" ? "Available" : "Needed") + " · " + escapeHtml(item.category) + "</p>";
    html += "<h2>" + escapeHtml(item.title) + "</h2>";
    html += "<p>" + escapeHtml(item.detail) + "</p>";
    html += '<p class="meta">' + escapeHtml(item.location) + (item.pending ? " · pending sync" : "") + "</p>";
    html += '<div class="actions">';
    html += '<button class="primary" type="button" id="contact-btn">Request contact</button>';
    html += '<button type="button" data-go="list">Back to list</button>';
    html += "</div>";
    return html;
  }

  function renderProfile() {
    var mine = state.resources.filter(function (item) { return item.mine; });
    var html = '<p class="step-label">Anonymous mode</p>';
    html += "<h2>" + escapeHtml(state.profile.name) + "</h2>";
    html += '<div class="menu-list">';
    html += '<div class="profile-row"><span class="dot available">I</span><span><strong>I am</strong><span>' + escapeHtml(state.profile.status) + "</span></span></div>";
    html += '<button type="button" data-go="list"><span class="dot needed">R</span><span><strong>My resources and needs</strong><span>' + mine.length + ' saved in this mockup</span></span><span class="chev" aria-hidden="true">›</span></button>';
    html += '<div class="profile-row"><span class="dot available">S</span><span><strong>My skills</strong><span>' + escapeHtml(state.profile.skills) + "</span></span></div>";
    html += '<div class="profile-row"><span class="dot needed">L</span><span><strong>My locations</strong><span>' + escapeHtml(state.profile.location) + "</span></span></div>";
    html += '<button type="button" data-go="contacts"><span class="dot pending">C</span><span><strong>Contact requests</strong><span>' + state.contacts.length + ' in this browser</span></span><span class="chev" aria-hidden="true">›</span></button>';
    html += "</div>";
    html += '<p class="meta">Share this profile later so others can create one. This mockup keeps the profile on this device only.</p>';
    return html;
  }

  function renderContacts() {
    if (!state.contacts.length) {
      return '<h2>Contact requests</h2><p class="empty">No requests yet. Open a resource and request contact.</p>';
    }
    var html = "<h2>Contact requests</h2>";
    state.contacts.forEach(function (item) {
      html += '<div class="resource">';
      html += '<span class="dot ' + (item.pending ? "pending" : "available") + '">C</span>';
      html += "<span><strong>" + escapeHtml(item.title) + "</strong><span>" + escapeHtml(item.status) + (item.pending ? " · pending sync" : "") + "</span></span>";
      html += "</div>";
    });
    return html;
  }

  function renderThanks() {
    return (
      "<h2>Saved on this phone</h2>" +
      '<p class="lead">' + (state.online ? "The mockup added your entry to the sample list." : "You are offline, so the entry is pending until you switch back online.") + "</p>" +
      '<div class="actions"><button class="primary" type="button" data-go="list">See the list</button><button type="button" data-go="home">Home</button></div>'
    );
  }

  function render() {
    renderChrome();
    if (view.screen === "home") screenEl.innerHTML = renderHome();
    else if (view.screen === "form") screenEl.innerHTML = renderForm();
    else if (view.screen === "list") screenEl.innerHTML = renderList();
    else if (view.screen === "detail") screenEl.innerHTML = renderDetail();
    else if (view.screen === "profile") screenEl.innerHTML = renderProfile();
    else if (view.screen === "contacts") screenEl.innerHTML = renderContacts();
    else if (view.screen === "thanks") screenEl.innerHTML = renderThanks();
    bindScreen();
  }

  function bindScreen() {
    var input = document.getElementById("step-input");
    if (input) {
      input.addEventListener("input", function () {
        view.draft[formSteps[view.step].key] = input.value;
      });
    }
    var terms = document.getElementById("terms-box");
    if (terms) {
      terms.addEventListener("change", function () {
        view.draft.terms = terms.checked;
      });
    }
    var search = document.getElementById("search-box");
    if (search) {
      search.addEventListener("input", function () {
        view.query = search.value;
        render();
        var again = document.getElementById("search-box");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length, again.value.length);
        }
      });
    }
    var category = document.getElementById("category-filter");
    if (category) {
      category.addEventListener("change", function () {
        view.category = category.value;
        render();
      });
    }
  }

  function currentStepValid() {
    var step = formSteps[view.step];
    if (step.type === "terms") return view.draft.terms;
    if (step.type === "choice") return !!view.draft[step.key];
    return String(view.draft[step.key] || "").trim().length > 0;
  }

  function submitDraft() {
    var item = {
      id: "u" + Date.now(),
      kind: view.draft.kind,
      title: view.draft.title.trim(),
      category: view.draft.category,
      location: view.draft.location.trim(),
      detail: view.draft.detail.trim(),
      pending: !state.online,
      mine: true
    };
    state.resources.unshift(item);
    view.listKind = item.kind;
    view.query = "";
    view.category = "all";
    saveState();
    view.screen = "thanks";
    render();
  }

  document.body.addEventListener("click", function (event) {
    var target = event.target;
    while (target && target !== document.body && !(target.tagName === "BUTTON")) {
      target = target.parentNode;
    }
    if (!target || target.tagName !== "BUTTON") return;

    if (target.id === "menu-btn") {
      drawer.hidden = false;
      return;
    }
    if (target.id === "close-menu" || target === drawer) {
      drawer.hidden = true;
      return;
    }
    if (target.id === "home-btn") {
      go("home");
      return;
    }
    if (target.dataset.go) {
      go(target.dataset.go);
      return;
    }
    if (target.dataset.choice) {
      view.draft[formSteps[view.step].key] = target.dataset.choice;
      render();
      return;
    }
    if (target.dataset.kind) {
      view.listKind = target.dataset.kind;
      render();
      return;
    }
    if (target.dataset.open) {
      go("detail", target.dataset.open);
      return;
    }
    if (target.id === "prev-step" && view.step > 0) {
      view.step -= 1;
      render();
      return;
    }
    if (target.id === "next-step") {
      if (!currentStepValid()) {
        window.alert("Please complete this step.");
        return;
      }
      if (view.step < formSteps.length - 1) {
        view.step += 1;
        render();
      } else {
        submitDraft();
      }
      return;
    }
    if (target.id === "contact-btn") {
      var item = resourceById(view.selectedId);
      if (!item) return;
      state.contacts.unshift({
        id: "c" + Date.now(),
        title: item.title,
        status: "Request sent anonymously",
        pending: !state.online
      });
      saveState();
      go("contacts");
    }
  });

  drawer.addEventListener("click", function (event) {
    if (event.target === drawer) drawer.hidden = true;
  });

  offlineToggle.addEventListener("click", function () {
    setOnline(!state.online);
  });

  document.getElementById("close-menu").addEventListener("click", function () {
    drawer.hidden = true;
  });

  render();
})();
