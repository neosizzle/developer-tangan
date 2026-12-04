"use strict";

const $ = (id) => document.getElementById(id);
const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const dateLabel = (date) => new Date(`${date}T12:00:00`).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" });
const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const chips = (values) => `<div class="chips">${values.map((value) => `<span class="chip">${escapeHTML(value)}</span>`).join("")}</div>`;
const demoAccounts = new Map();
const events = structuredClone(DATA.events);
let session = null;
let signup = false;
let assessment = null;
let activeModal = null;
let returnFocus = null;
let toastTimer;
let contributionId = 5;

function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").classList.remove("hidden");
  toastTimer = setTimeout(() => $("toast").classList.add("hidden"), 4000);
}

function showError(id, message) {
  $(id).textContent = message;
  $(id).classList.toggle("hidden", !message);
}

function populateSelect(id, values, firstLabel) {
  $(id).replaceChildren();
  if (firstLabel) $(id).add(new Option(firstLabel, "all"));
  values.forEach((value) => $(id).add(new Option(value, value)));
}

function route() {
  closeModal();
  const requested = location.hash.slice(1);
  const current = ["home", "analyze", "explore", "community", "contribute"].includes(requested) ? requested : "home";
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("hidden", view.id !== `view-${current}`));
  document.querySelectorAll("[data-route]").forEach((link) => {
    const active = link.dataset.route === current;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (current === "explore") renderExplore();
  if (current === "community") renderDirectory();
  if (current === "contribute") renderContributor();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function openModal(id) {
  returnFocus = document.activeElement;
  activeModal = $(id);
  activeModal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  document.querySelector("main").inert = true;
  document.querySelector("header").inert = true;
  document.querySelector("footer").inert = true;
  activeModal.querySelector("input, button, select, textarea").focus();
}

function closeModal() {
  if (!activeModal) return;
  activeModal.classList.add("hidden");
  activeModal = null;
  document.body.style.overflow = "";
  document.querySelector("main").inert = false;
  document.querySelector("header").inert = false;
  document.querySelector("footer").inert = false;
  if (returnFocus?.isConnected) returnFocus.focus();
}

function showDetail(title, content) {
  $("detailTitle").textContent = title;
  $("detailBody").innerHTML = content;
  openModal("detailModal");
}

function profileHost(value) {
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    return url.hostname;
  } catch {
    return null;
  }
}
const onHost = (hostname, host) => hostname === host || hostname.endsWith(`.${host}`);
function recognizeProfile(value) {
  const hostname = profileHost(value);
  return hostname ? DATA.platforms.find((platform) => onHost(hostname, platform.host)) || null : null;
}
// Platforms we used to read but no longer can (e.g. picoCTF). Their links are allowed through; the backend skips
// them with the same explanation.
function retiredPlatform(value) {
  const hostname = profileHost(value);
  return hostname ? (DATA.retired_platforms || []).find((platform) => platform.hosts.some((host) => onHost(hostname, host))) || null : null;
}

function profileLines() {
  return $("profiles").value.split(/\n/).map((line) => line.trim()).filter(Boolean);
}

// Logo files in frontend/assets/platforms/ (sources in its README.md). Unknown platforms get a lettered badge.
const PLATFORM_LOGOS = {
  GitHub: "github.svg", GitLab: "gitlab.svg", CTFtime: "ctftime.png", Kaggle: "kaggle.svg",
  "Hugging Face": "huggingface.svg", "itch.io": "itchdotio.svg", Credly: "credly.svg", LeetCode: "leetcode.svg",
  Devpost: "devpost.svg", "Stack Overflow": "stackoverflow.svg", Codeforces: "codeforces.svg"
};
function platformLogo(name) {
  const file = PLATFORM_LOGOS[name];
  if (file) return `<img class="platform-logo" src="assets/platforms/${file}" alt="" width="18" height="18" loading="lazy" />`;
  return `<span class="platform-logo badge" aria-hidden="true">${escapeHTML(name.slice(0, 2))}</span>`;
}

function renderPlatforms() {
  const detected = [...new Set(profileLines().map(recognizeProfile).filter(Boolean).map((platform) => platform.name))];
  $("platformsList").innerHTML = DATA.platforms.map((platform) => `<li class="${detected.includes(platform.name) ? "on" : ""}"><span class="platform-name">${platformLogo(platform.name)}${escapeHTML(platform.name)}</span><span class="dot" aria-hidden="true"></span></li>`).join("");
  $("detected").innerHTML = detected.map((name) => `<span class="chip ok">${escapeHTML(name)} · recognized</span>`).join("");
  const retired = [...new Map(profileLines().map(retiredPlatform).filter(Boolean).map((platform) => [platform.name, platform])).values()];
  $("detected").insertAdjacentHTML("beforeend", retired.map((platform) => `<span class="chip warn" title="${escapeHTML(platform.message)}">${escapeHTML(platform.name)} · can't be read</span>`).join(""));
  if (retired.length) $("detected").insertAdjacentHTML("beforeend", retired.map((platform) => `<p class="muted small chip-note">${escapeHTML(platform.message)}</p>`).join(""));
  const unsupported = profileLines().filter((line) => !recognizeProfile(line) && !retiredPlatform(line)).length;
  if (unsupported) $("detected").insertAdjacentHTML("beforeend", `<span class="chip bad">${unsupported} unrecognized ${unsupported === 1 ? "link" : "links"}</span>`);
}

const TIERS = {
  3: { key: "met", label: "Strong evidence" },
  2: { key: "partial", label: "Partial evidence" },
  1: { key: "missing", label: "Evidence gap" }
};
const JOB_TIERS = { 3: "Ready to apply", 2: "Nearly ready", 1: "Stretch role" };
const SENIORITY = {
  entry: { label: "Entry-level role", note: "Close the gaps to move every requirement up a tier." },
  mid: { label: "Mid-level role", note: "Mid-level roles expect real, non-trivial use beyond tutorials." },
  senior: { label: "Senior / specialized role", note: "Senior roles expect production depth and ownership." }
};
// Evidence kinds (schemas.Evidence.kind): code and config are the developer's files; the rest describe the work.
const EVIDENCE_KINDS = { code: "Code", config: "Config", repo: "README", profile: "Profile", notebook: "Notebook", resume: "Resume" };
const CODE_EVIDENCE = new Set(["code", "config"]);
function evidenceTag(item) {
  const kind = EVIDENCE_KINDS[item.kind];
  return kind && kind !== item.source ? `${item.source} · ${kind}` : item.source;
}
const safeUrl = (url) => /^https?:\/\//i.test(url || "") ? url : "";

function tierMarkup(tier) {
  return [1, 2, 3].map((level) => `<span class="bar-seg ${level <= tier ? `on tier-${tier}` : ""}"></span>`).join("");
}

// `recipe` is the backend's analysis result (see CLAUDE.md "Result contract"). Seniority is already
// reflected in the tiers by the LLM, so tiers are rendered as-is.
// "Missing piece: what to do" -> the missing piece in bold, so the list scans quickly.
function nextStepHTML(step) {
  const match = String(step).match(/^([^:]{3,60}):\s+(.+)$/);
  return match ? `<li><strong>${escapeHTML(match[1])}:</strong> ${escapeHTML(match[2])}</li>` : `<li>${escapeHTML(step)}</li>`;
}

function renderAssessment(recipe, warnings = []) {
  assessment = recipe;
  const skills = recipe.skills;
  const level = SENIORITY[recipe.seniority] || SENIORITY.entry;
  const total = skills.reduce((sum, skill) => sum + skill.tier, 0);
  const overall = total >= skills.length * 2.5 ? 3 : total >= skills.length * 1.5 ? 2 : 1;
  const counts = [3, 2, 1].map((tier) => skills.filter((skill) => skill.tier === tier).length);
  $("tierMarkLabel").textContent = TIERS[overall].label;
  $("tierMark").className = `tier-mark t${overall}`;
  $("tierMark").setAttribute("role", "img");
  $("tierMark").setAttribute("aria-label", `Overall tier: ${TIERS[overall].label}`);
  $("roleLevel").textContent = level.label;
  $("roleTitle").textContent = recipe.title;
  $("scoreSummary").textContent = `${counts[0]} strong, ${counts[1]} partial and ${counts[2]} gap${counts[2] === 1 ? "" : "s"} across ${skills.length} requirements. ${level.note}`;
  $("analysisWarnings").innerHTML = warnings.length ? `<p>Some sources couldn't be used</p><ul>${warnings.map((warning) => `<li>${escapeHTML(warning)}</li>`).join("")}</ul>` : "";
  $("analysisWarnings").classList.toggle("hidden", !warnings.length);
  $("reqList").innerHTML = skills.map((skill) => {
    const evidence = skill.evidence || [];
    const rows = evidence.length
      ? evidence.map((item) => `<li class="map-row"><div class="map-source"><span class="chip">${escapeHTML(evidenceTag(item))}</span>${safeUrl(item.url) ? `<a href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.label)}</a>` : `<span>${escapeHTML(item.label)}</span>`}</div>${CODE_EVIDENCE.has(item.kind) ? `<pre class="map-snippet code"><code>${escapeHTML(item.snippet)}</code></pre>` : `<p class="map-snippet">${escapeHTML(item.snippet)}</p>`}<p class="map-note">${escapeHTML(item.note)}</p></li>`).join("")
      : `<li class="map-empty"><strong>No evidence in the profile.</strong> Build an artifact that directly answers this requirement.</li>`;
    return `<details class="req">
      <summary class="req-head"><span class="req-name">${escapeHTML(skill.name)}</span><span class="req-sub">${escapeHTML(skill.coverage)}</span><span class="badge ${TIERS[skill.tier].key}">${TIERS[skill.tier].label}</span><span class="chevron" aria-hidden="true">⌄</span></summary>
      <div class="req-body">
        <div class="tier-bar ${TIERS[skill.tier].key}" role="img" aria-label="Tier ${skill.tier} of 3">${tierMarkup(skill.tier)}</div>
        <div class="map-req"><span class="map-label">Role requirement</span><p>${escapeHTML(skill.requirement)}</p></div>
        ${(skill.next_steps || []).length ? `<div class="map-steps"><span class="map-label">${skill.tier === 3 ? "To go further" : "What to address"}</span><ul>${skill.next_steps.map((step) => nextStepHTML(step)).join("")}</ul></div>` : ""}
        <span class="map-label">Evidence from public profile</span>
        <ol class="map-list">${rows}</ol>
      </div>
    </details>`;
  }).join("");
  $("sub-projects").innerHTML = `<div class="grid">${recipe.projects.map((project, index) => `<article class="item"><p class="eyebrow">Build your own</p><h3 class="item-title">${escapeHTML(project.title)}</h3><p class="muted small">${escapeHTML(project.description)}</p>${chips(project.tags)}<div class="item-foot"><span class="muted">${escapeHTML(project.duration)}</span><button class="btn small" data-project="${index}">View brief</button></div></article>`).join("")}</div>`;
  renderUpskilling();
  $("jobList").innerHTML = recipe.jobs.length ? recipe.jobs.map((job, index) => `<article class="item"><span class="badge ${TIERS[job.tier].key}">${JOB_TIERS[job.tier]}</span><h3 class="item-title">${escapeHTML(job.title)}</h3><p class="item-meta">${escapeHTML(job.company)}</p><p class="item-meta">${escapeHTML(job.location)}</p><div class="item-foot"><span class="small">${escapeHTML(job.salary)}</span><button class="btn small" data-job="${index}">Details</button></div></article>`).join("") : '<p class="empty">No live job postings right now. See the notes above.</p>';
  $("results").classList.remove("hidden");
}

function publicEvents() {
  return events.filter((event) => event.status === "verified" && event.date >= today()).sort((a, b) => a.date.localeCompare(b.date));
}

function eventRows(items) {
  if (!items.length) return '<p class="empty">No matching events. Try another state or niche.</p>';
  return items.map((event) => `<article class="list-row"><div class="left"><p class="item-title">${escapeHTML(event.title)}</p><p class="item-meta">${dateLabel(event.date)} · ${escapeHTML(event.state)} · ${escapeHTML(event.type)}</p>${chips([event.niche, event.price || "Free"])}</div><button class="btn small" data-event="${escapeHTML(event.id)}">Details</button></article>`).join("");
}

function renderUpskilling() {
  if (!assessment) return;
  const state = $("analysisLocation").value;
  const matching = publicEvents().filter((event) => (event.niche === assessment.niche || event.niche === "Cloud / DevOps") && (state === "all" || event.state === state || event.state === "Online"));
  $("sub-events").innerHTML = `<p class="section-label">Events ${state === "all" ? "across Malaysia" : `near ${escapeHTML(state)}`}</p><div class="list">${eventRows(matching)}</div><p class="section-label">Online learning</p><div class="grid">${assessment.resources.map((resource, index) => `<article class="item"><p class="eyebrow">${escapeHTML(resource.type)}</p><h3 class="item-title">${escapeHTML(resource.title)}</h3><p class="muted small">${escapeHTML(resource.description)}</p><div class="item-foot"><span class="muted">${escapeHTML(resource.duration)}</span><button class="btn small" data-resource="${index}">View path</button></div></article>`).join("")}</div>`;
}

let exploreScene;
let exploreSceneLoad;
let exploreGeometry;
let exploreSelected = "all";
let exploreDistrictLevel = false;
// The map measures live demand only (job postings from SerpAPI); supply/gap modes and the synthetic
// quarterly timeline were removed.
const exploreMetric = "demand";
let exploreMarket = { status: "loading", postings: [] };
let exploreListTab = "regions";

const exploreNicheColors = [0x8b5cf6, 0x22d3ee, 0x3b82f6, 0xf59e0b, 0x10b981, 0xec4899];
const exploreScales = {
  supply: [["Fewer profiles", 0x163b39], ["More profiles", 0x2dd4bf]],
  demand: [["Fewer openings", 0x3f2f10], ["More openings", 0xf5a524]],
  gap: [["Surplus", 0x4f8dff], ["Balanced", 0x3a4e52], ["Shortage", 0xff5a4d]]
};
// Live demand per region: region id ("all", state name or district id) -> per-niche [{ demand, supply: 0 }].
// The map holds a reference to this Map, so it is rebuilt in place.
const exploreRows = new Map();

function exploreDistrictFor(posting) {
  if (!exploreGeometry || !posting.state) return null;
  const location = posting.location.toLowerCase();
  return (exploreGeometry.children.get(posting.state) || []).find((district) => location.includes(district.name.toLowerCase())) || null;
}

function buildExploreRows() {
  exploreRows.clear();
  const ids = ["all", ...DATA.states, ...(exploreGeometry ? exploreGeometry.districts.keys() : [])];
  for (const id of ids) exploreRows.set(id, DATA.niches.map(() => ({ demand: 0, supply: 0 })));
  for (const posting of exploreMarket.postings) {
    posting.nicheIndex = DATA.niches.findIndex(({ name }) => name === posting.niche);
    posting.districtId = exploreDistrictFor(posting)?.id || null;
    if (posting.nicheIndex < 0) continue;
    for (const id of ["all", posting.state, posting.districtId]) {
      if (id && exploreRows.has(id)) exploreRows.get(id)[posting.nicheIndex].demand++;
    }
  }
}
buildExploreRows();

async function loadExploreMarket() {
  try {
    exploreMarket = await API.getMarket();
  } catch (error) {
    exploreMarket = { status: "error", message: `Couldn't load live postings: ${error.message}`, postings: [] };
  }
  buildExploreRows();
  renderExplore();
  if (exploreMarket.status === "refreshing") setTimeout(loadExploreMarket, 4000);
}

// Postings in a region (state, district or "all"), optionally one niche.
function explorePostingsIn(regionId, niche) {
  const district = exploreGeometry?.districts.get(regionId);
  return exploreMarket.postings.filter((posting) => posting.nicheIndex >= 0 && (!niche || posting.niche === niche) &&
    (regionId === "all" || (district ? posting.districtId === regionId : posting.state === regionId)));
}

function mixExploreColor(from, to, ratio) {
  return [16, 8, 0].reduce((color, shift) => color | Math.round((from >> shift & 255) * (1 - ratio) + (to >> shift & 255) * ratio) << shift, 0);
}

const exploreHex = (color) => `#${color.toString(16).padStart(6, "0")}`;
const exploreSigned = (value) => `${value > 0 ? "+" : ""}${value.toLocaleString()}`;
const exploreMetricValue = (row, metric) => metric === "gap" ? row.demand - row.supply : row[metric];

function exploreComposition(rows, metric) {
  return rows.map((row, index) => {
    const value = exploreMetricValue(row, metric);
    const color = exploreNicheColors[index];
    return { value, color: value < 0 ? mixExploreColor(color, 0x3a4e52, 0.6) : color };
  });
}

function loadExploreScript(path) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = path;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load ${path}`));
    document.head.append(script);
  });
}

function selectExploreRegion(id) {
  if (id === exploreSelected) return;
  exploreSelected = id;
  renderExplore();
}


function renderExploreKey(rows, nicheIndex) {
  const swatch = (color) => `<i aria-hidden="true" style="background:${exploreHex(color)}"></i>`;
  const chip = ([label, color]) => `<span>${swatch(color)}${escapeHTML(label)}</span>`;
  const all = nicheIndex === -1;
  const composition = $("exploreMapComposition");
  composition.classList.toggle("hidden", !all);
  if (!all) {
    $("exploreMapKey").innerHTML = exploreScales.demand.map(chip).join("");
    return;
  }
  const segments = exploreComposition(rows, exploreMetric);
  $("exploreMapKey").innerHTML = DATA.niches.map(({ name }, index) => chip([name, exploreNicheColors[index]])).join("");
  composition.innerHTML = `<h4>Posting mix</h4><div class="explore-map-composition-bar" aria-hidden="true">${segments.map(({ value, color }) => `<span style="flex:${value};background:${exploreHex(color)}"></span>`).join("")}</div><ul>${segments.map(({ value, color }, index) => `<li><span>${swatch(color)}${escapeHTML(DATA.niches[index].name)}</span><strong>${value.toLocaleString()}</strong></li>`).join("")}</ul>`;
}

// ---- Job posting detail (shared by Analyze "Jobs that fit you today" and the Explore postings list) ----

// Render a cleaned description (see clean_description in backend/app/jobs/serpapi.py): "• " lines become
// lists, short unpunctuated lines followed by more text become subheadings, "Label: value" lines get a bold label.
function formatJobText(text, limit = 2600) {
  const lines = String(text || "").split("\n").map((line) => line.trim());
  let html = "", bullets = [], budget = limit, clipped = false;
  const flush = () => { if (bullets.length) html += `<ul>${bullets.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</ul>`; bullets = []; };
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index];
    if (!line) { flush(); continue; }
    if (budget <= 0) { clipped = true; break; }
    if (line.length > budget) { line = `${line.slice(0, budget).replace(/\s+\S*$/, "")}…`; clipped = true; }
    budget -= line.length;
    if (line.startsWith("• ")) { bullets.push(line.slice(2)); continue; }
    flush();
    const field = line.match(/^([A-Z][\w &/-]{1,24}):\s+(.+)$/);
    const next = lines.slice(index + 1).find(Boolean);
    if (field) html += `<p class="job-field"><strong>${escapeHTML(field[1])}:</strong> ${escapeHTML(field[2])}</p>`;
    else if (next && line.length <= 48 && !/[.!?,;:]$/.test(line)) html += `<h5>${escapeHTML(line)}</h5>`;
    else html += `<p>${escapeHTML(line)}</p>`;
  }
  flush();
  return { html, clipped };
}

function jobDetailHTML(job) {
  const meta = [job.location, job.schedule, job.remote ? "Remote-friendly" : "", job.posted].filter(Boolean);
  const facts = [job.salary, job.niche, job.via ? `via ${job.via}` : ""].filter(Boolean);
  const highlights = job.highlights || [];
  // With structured highlights, the free text is only an intro; otherwise show more of it.
  const about = formatJobText(job.description, highlights.length ? 450 : 2600);
  const sections = highlights.map(({ title, items }) => `<section class="job-section"><h4>${escapeHTML(title)}</h4><ul>${items.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</ul></section>`).join("");
  const link = safeUrl(job.url) ? `<a class="btn primary small" href="${escapeHTML(job.url)}" target="_blank" rel="noopener noreferrer">View full posting</a>` : "";
  return `<div class="job-detail">
    <p class="job-company">${escapeHTML(job.company)}</p>
    <p class="muted small">${meta.map(escapeHTML).join(" · ")}</p>
    ${chips(facts)}
    ${about.html ? `<section class="job-section job-description">${highlights.length ? "<h4>About the role</h4>" : ""}${about.html}${about.clipped && link ? '<p class="muted small">Continued in the full posting.</p>' : ""}</section>` : ""}
    ${sections}
    ${link ? `<div class="job-actions">${link}</div>` : ""}
  </div>`;
}

// ---- Evidence behind the selected region's numbers ----
// Demand: live postings (SerpAPI Google Jobs). Below it, real local events and institutions to build skills.
function renderExploreEvidence(rows, nicheIndex) {
  const district = exploreGeometry?.districts.get(exploreSelected);
  const state = district?.state || exploreSelected;
  const place = district ? `${district.name}, ${district.state}` : exploreSelected === "all" ? "Malaysia" : exploreSelected;
  const niche = nicheIndex >= 0 ? DATA.niches[nicheIndex].name : null;
  const postings = explorePostingsIn(exploreSelected, niche);
  const national = explorePostingsIn("all", niche).length;
  const counts = DATA.niches.map((_, index) => rows[index].demand);
  const topNiche = counts.some(Boolean) ? DATA.niches[counts.indexOf(Math.max(...counts))].name : "—";
  const share = national ? `${Math.round(postings.length / national * 100)}%` : "—";
  const unplaced = exploreSelected === "all"
    ? explorePostingsIn("all", niche).filter((posting) => !posting.state).length
    : district ? explorePostingsIn(state, niche).filter((posting) => !posting.districtId).length : 0;
  const inRegion = (location) => state === "all" || location === state;
  const fitsNiche = (item) => !niche || item.niche === niche;
  const localEvents = publicEvents().filter((event) => fitsNiche(event) && inRegion(event.state));
  const onlineEvents = state === "all" ? [] : publicEvents().filter((event) => fitsNiche(event) && event.state === "Online");
  const institutions = DATA.institutions.filter((item) => inRegion(item.state) && (!niche || item.niches.includes(niche))).slice(0, 6);
  const eventRow = (event) => `<li><div><strong>${escapeHTML(event.title)}</strong><span>${dateLabel(event.date)} · ${escapeHTML(event.state)} · ${escapeHTML(event.type)} · ${escapeHTML(event.niche)}</span></div><button type="button" class="btn small" data-event="${escapeHTML(event.id)}">Details</button></li>`;
  const shownEvents = localEvents.length ? localEvents.slice(0, 4) : onlineEvents.slice(0, 3);
  const stat = (value, label, text = false) => `<div><strong${text ? ' class="text"' : ""}>${value}</strong><span>${label}</span></div>`;
  const refreshed = exploreMarket.refreshed_at ? new Date(exploreMarket.refreshed_at * 1000).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" }) : null;
  const status = exploreMarket.status !== "ready" && exploreMarket.message ? `<p class="explore-market-status">${escapeHTML(exploreMarket.message)}</p>` : "";

  $("exploreEvidenceScope").textContent = `${place} · ${niche || "All niches"} · live`;
  $("exploreMapEvidence").innerHTML = `
    <section>
      <h4>Demand · live job postings</h4>
      ${status}
      <div class="explore-map-evidence-stats">${stat(postings.length.toLocaleString(), "live postings")}${stat(share, "of Malaysia's listings")}${stat(escapeHTML(niche || topNiche), niche ? "niche" : "top hiring niche", true)}</div>
      <p class="section-label">Latest postings</p>
      ${postings.length ? `<ul>${postings.slice(0, 5).map((job) => `<li><div><strong>${escapeHTML(job.title)}</strong><span>${escapeHTML(job.company)} · ${escapeHTML(job.location)}</span><span>${escapeHTML(job.salary)} · ${escapeHTML(job.niche)}</span></div><button type="button" class="btn small" data-posting="${escapeHTML(job.key)}">Details</button></li>`).join("")}</ul>
        <button type="button" class="btn small mt" data-browse-postings="1">Browse all ${postings.length} in the list</button>` : '<p class="muted small">No live postings for this selection.</p>'}
      <p class="muted small mt">${refreshed ? `Google Jobs listings via SerpAPI, refreshed ${refreshed}.` : "Google Jobs listings via SerpAPI."} A sample of current listings, not every opening.${unplaced ? ` ${unplaced} posting${unplaced === 1 ? "" : "s"} ${exploreSelected === "all" ? "don't name a state" : `in ${escapeHTML(state)} don't name a district`}.` : ""}</p>
    </section>
    <section>
      <h4>Build skills here</h4>
      <p class="section-label">Upcoming events</p>
      ${shownEvents.length ? `${localEvents.length ? "" : `<p class="muted small">No events listed in ${escapeHTML(state)} yet. Online events open to everyone:</p>`}<ul>${shownEvents.map(eventRow).join("")}</ul>${localEvents.length > shownEvents.length ? `<p class="muted small">+${localEvents.length - shownEvents.length} more in the <a href="#community">community directory</a>.</p>` : ""}` : `<p class="muted small">No upcoming events listed${state === "all" ? "" : ` in ${escapeHTML(state)}`} for this niche.</p>`}
      <p class="section-label">Institutions teaching ${niche ? escapeHTML(niche) : "tech"}</p>
      ${institutions.length ? `<ul>${institutions.map((item) => `<li><div><strong>${escapeHTML(item.name)}</strong><span>${escapeHTML(item.type)} · ${escapeHTML(item.state)}</span><span>${item.niches.map(escapeHTML).join(", ")}</span></div></li>`).join("")}</ul>` : `<p class="muted small">No listed institutions in ${escapeHTML(state)} teach this niche.</p>`}
    </section>`;
}

// ---- List view: search regions or postings without using the map ----
function exploreRegionEntries() {
  if ($("exploreListLevel").value === "districts") {
    if (!exploreGeometry) return null;
    return [...exploreGeometry.districts.values()].map((district) => ({ id: district.id, name: district.name, sub: district.state }));
  }
  return DATA.states.map((name) => ({ id: name, name, sub: "State" }));
}

function renderExploreList() {
  for (const tab of document.querySelectorAll("[data-list-tab]")) {
    const active = tab.dataset.listTab === exploreListTab;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-pressed", String(active));
  }
  $("exploreListRegionsControls").classList.toggle("hidden", exploreListTab !== "regions");
  $("exploreListPostingsControls").classList.toggle("hidden", exploreListTab !== "postings");
  const nicheIndex = DATA.niches.findIndex(({ name }) => name === $("communityFilter").value);
  if (exploreListTab === "regions") {
    const query = $("exploreListSearch").value.trim().toLowerCase();
    const entries = exploreRegionEntries();
    if (!entries) {
      $("exploreListResults").innerHTML = '<p class="empty">The district list appears once the map has loaded.</p>';
      $("exploreListCount").textContent = "";
      return;
    }
    const count = (id) => {
      const rows = exploreRows.get(id) || [];
      return nicheIndex >= 0 ? rows[nicheIndex]?.demand || 0 : rows.reduce((sum, row) => sum + row.demand, 0);
    };
    const shown = entries.filter(({ name, sub }) => !query || name.toLowerCase().includes(query) || sub.toLowerCase().includes(query))
      .map((entry) => ({ ...entry, count: count(entry.id) }))
      .sort((a, b) => $("exploreListSort").value === "name" ? a.name.localeCompare(b.name) : b.count - a.count || a.name.localeCompare(b.name));
    const max = Math.max(1, ...shown.map(({ count }) => count));
    $("exploreListCount").textContent = `${shown.length} ${$("exploreListLevel").value}`;
    $("exploreListResults").innerHTML = shown.length ? shown.map(({ id, name, sub, count }) => {
      const rows = exploreRows.get(id) || [];
      const bar = nicheIndex >= 0 ? `<span style="width:${count / max * 100}%;background:${exploreHex(exploreNicheColors[nicheIndex])}"></span>`
        : rows.map((row, index) => `<span style="width:${row.demand / max * 100}%;background:${exploreHex(exploreNicheColors[index])}"></span>`).join("");
      return `<button type="button" class="explore-list-row${id === exploreSelected ? " selected" : ""}" data-region="${escapeHTML(id)}" aria-pressed="${id === exploreSelected}">
        <span class="name"><strong>${escapeHTML(name)}</strong><span>${escapeHTML(sub)}</span></span>
        <span class="explore-list-bar" aria-hidden="true">${bar}</span>
        <span class="value">${count.toLocaleString()}<em>postings</em></span>
      </button>`;
    }).join("") : '<p class="empty">No regions match your search.</p>';
    return;
  }
  const query = $("exploreListPostingSearch").value.trim().toLowerCase();
  const state = $("exploreListState").value, niche = $("exploreListNiche").value;
  const matches = exploreMarket.postings.filter((posting) => posting.nicheIndex >= 0 &&
    (state === "all" || (state === "none" ? !posting.state : posting.state === state)) &&
    (niche === "all" || posting.niche === niche) &&
    (!query || `${posting.title} ${posting.company} ${posting.location} ${posting.description}`.toLowerCase().includes(query)));
  const limit = 60;
  $("exploreListCount").textContent = `${matches.length} posting${matches.length === 1 ? "" : "s"}`;
  $("exploreListResults").innerHTML = matches.length ? matches.slice(0, limit).map((posting) => `<article class="list-row">
      <div class="left"><p class="item-title">${escapeHTML(posting.title)}</p><p class="item-meta">${escapeHTML(posting.company)} · ${escapeHTML(posting.location)}${posting.posted ? ` · ${escapeHTML(posting.posted)}` : ""}</p>${chips([posting.niche, posting.salary])}</div>
      <div class="explore-list-actions">${posting.state ? `<button class="btn small ghost" data-region="${escapeHTML(posting.districtId || posting.state)}">On map</button>` : ""}<button class="btn small" data-posting="${escapeHTML(posting.key)}">Details</button></div>
    </article>`).join("") + (matches.length > limit ? `<p class="muted small">Showing the first ${limit}. Narrow the search to see more.</p>` : "")
    : `<p class="empty">${exploreMarket.status === "ready" ? "No postings match your search." : escapeHTML(exploreMarket.message || "Loading live postings…")}</p>`;
}

function renderExploreMap() {
  if ($("view-explore").classList.contains("hidden")) return;
  const niche = $("communityFilter").value;
  const nicheIndex = DATA.niches.findIndex(({ name }) => name === niche);
  const district = exploreGeometry?.districts.get(exploreSelected);
  const rows = exploreRows.get(exploreSelected);
  const demand = nicheIndex >= 0 ? rows[nicheIndex].demand : rows.reduce((total, item) => total + item.demand, 0);
  $("exploreMapNiche").textContent = `${nicheIndex === -1 ? "All niches" : niche} · live`;
  $("exploreMapRegion").textContent = district?.name || (exploreSelected === "all" ? "Malaysia" : exploreSelected);
  $("exploreMapDemand").textContent = exploreMarket.status === "loading" ? "…" : demand.toLocaleString();
  const status = $("exploreMarketStatus");
  status.textContent = exploreMarket.status === "ready" ? "" : exploreMarket.message || (exploreMarket.status === "loading" ? "Loading live postings…" : "");
  status.classList.toggle("hidden", !status.textContent);
  const note = $("exploreMapRegionNote");
  note.textContent = district ? `Postings whose location names ${district.name}.`
    : exploreGeometry && exploreSelected !== "all" && !exploreGeometry.states.has(exploreSelected) ? "This territory has no separate outline on the map; use the list below." : "";
  note.classList.toggle("hidden", !note.textContent);
  renderExploreKey(rows, nicheIndex);
  renderExploreEvidence(rows, nicheIndex);

  if (exploreScene) {
    exploreScene.update(exploreSelected, exploreMetric, nicheIndex);
    $("exploreMapStatus").classList.add("hidden");
    for (const id of ["exploreMapReset", "exploreMapZoomIn", "exploreMapZoomOut"]) $(id).disabled = false;
    if (exploreScene.kind === "2d") {
      $("exploreMapType").textContent = "Malaysia · 2D map";
      $("exploreMapHint").textContent = "Drag to pan, scroll or use + and − to zoom. Select a region to show it on its own.";
    }
  } else if (!exploreSceneLoad) {
    exploreSceneLoad = Promise.all([loadExploreScript("./assets/reference-boundaries.js"), loadExploreScript("./explore-map.js")])
      .then(() => {
        exploreGeometry = prepareExploreGeometry(exploreBoundaryData);
        buildExploreRows();
        return createExploreMap($("exploreMapViewport"), $("exploreMapHover"), exploreGeometry, exploreRows, [exploreRows], loadExploreScript, selectExploreRegion, (districts) => {
          exploreDistrictLevel = districts;
        });
      })
      .then((scene) => {
        exploreScene = scene;
        renderExplore();
      })
      .catch((error) => {
        exploreScene = undefined;
        console.warn("Explore map startup failed", error);
        $("exploreMapStatus").textContent = "The map could not load. Use the region list to explore the data.";
        $("exploreMapStatus").classList.remove("hidden");
      });
  }
}

function renderExplore() {
  renderExploreMap();
  renderExploreList();
}

// Community directory: events and communities, filtered independently of the map.
function renderDirectory() {
  const state = $("directoryState").value, niche = $("directoryNiche").value;
  const fits = (item, location) => (niche === "all" || item.niche === niche) && (state === "all" || location === state || location === "Online");
  const communities = DATA.communities.filter((community) => fits(community, community.location));
  const upcoming = publicEvents().filter((event) => fits(event, event.state));
  $("communityList").innerHTML = communities.length ? communities.map((community) => `<article class="list-row"><div class="left"><p class="item-title">${escapeHTML(community.title)}</p><p class="item-meta">${escapeHTML(community.platform)} · ${escapeHTML(community.location)}</p>${chips([community.niche])}</div><button class="btn small" data-community="${DATA.communities.indexOf(community)}">About</button></article>`).join("") : '<p class="empty">No matching communities. Try another state or niche.</p>';
  $("exploreEvents").innerHTML = eventRows(upcoming);
  $("directoryEventsCount").textContent = `· ${upcoming.length}`;
  $("directoryCommunitiesCount").textContent = `· ${communities.length}`;
}


function login(name, email) {
  const key = email.toLowerCase();
  if (!demoAccounts.has(key)) demoAccounts.set(key, { name, email, points: 100, contributions: structuredClone(DATA.contributions), redeemed: [], shares: new Set() });
  session = demoAccounts.get(key);
  $("authForm").reset();
  renderContributor();
  toast("Signed in as a contributor.");
}

function renderContributor() {
  $("authView").classList.toggle("hidden", Boolean(session));
  $("dashView").classList.toggle("hidden", !session);
  if (!session) return;
  const verified = session.contributions.filter((item) => item.status === "verified").length;
  const pending = session.contributions.filter((item) => ["submitted", "reviewing"].includes(item.status)).length;
  $("dashName").textContent = session.name;
  $("statPoints").textContent = session.points;
  $("statVerified").textContent = verified;
  $("statPending").textContent = pending;
  $("statBadge").textContent = session.redeemed.some((item) => item.id === "badge") ? "Builder" : verified >= 5 ? "Trusted" : verified >= 2 ? "Rising" : "New";
  $("contribList").innerHTML = session.contributions.map((item) => {
    const statuses = ["submitted", "reviewing", "verified"];
    const index = statuses.indexOf(item.status);
    const steps = statuses.map((status, stepIndex) => `<span class="step ${item.status === "rejected" ? (stepIndex === 2 ? "fail" : "done") : stepIndex < index || item.status === "verified" ? "done" : stepIndex === index ? "current" : ""}">${item.status === "rejected" && stepIndex === 2 ? "Rejected" : status[0].toUpperCase() + status.slice(1)}</span>`).join("");
    return `<article class="list-row contribution-row"><div class="left"><p class="item-title">${escapeHTML(item.title)}</p><p class="item-meta">${escapeHTML(item.niche)} · ${escapeHTML(item.state)} · ${dateLabel(item.date)}</p><div class="steps" aria-label="Validation progress">${steps}</div><p class="muted small field-hint">${escapeHTML(item.note)}</p>${item.notes ? `<p class="small field-hint">Your notes: ${escapeHTML(item.notes)}</p>` : ""}</div><div class="contribution-actions"><span class="badge ${item.status}">${item.status[0].toUpperCase() + item.status.slice(1)}</span>${["submitted", "reviewing"].includes(item.status) ? `<button class="btn small" data-review="${escapeHTML(item.id)}">Complete review</button>` : ""}</div></article>`;
  }).join("");
  $("rewardList").innerHTML = DATA.rewards.map((reward) => {
    const redeemed = session.redeemed.some((item) => item.id === reward.id);
    return `<div class="list-row"><div class="left"><p class="item-title">${escapeHTML(reward.title)}</p><p class="item-meta">${escapeHTML(reward.partner)}</p><p class="small field-hint">${reward.cost} points</p></div><button class="btn small" data-reward="${reward.id}" ${redeemed || session.points < reward.cost ? "disabled" : ""}>${redeemed ? "Redeemed" : "Redeem"}</button></div>`;
  }).join("");
  $("shareRow").innerHTML = ["LinkedIn", "Facebook", "X"].map((platform) => {
    const shared = session.shares.has(`${today()}:${platform}`);
    return `<button class="btn small" data-share="${platform}" ${shared ? "disabled" : ""}>${platform} · ${shared ? "Claimed" : "+10"}</button>`;
  }).join("");
  const vouchers = session.redeemed.filter((item) => item.type === "voucher");
  $("voucherList").innerHTML = vouchers.length ? vouchers.map((voucher) => `<div class="list-row"><div class="left"><p class="small">${escapeHTML(voucher.title)}</p><span class="code">${escapeHTML(voucher.code)}</span></div><button class="btn small" data-copy="${escapeHTML(voucher.code)}">Copy</button></div>`).join("") : '<p class="empty">No vouchers yet. Redeem a reward to see it here.</p>';
}

function reviewContribution(id) {
  const item = session.contributions.find((contribution) => contribution.id === id);
  if (!item || !["submitted", "reviewing"].includes(item.status)) return;
  if (item.status === "submitted") {
    item.status = "reviewing";
    item.note = "Validation started. Complete the review again to finish.";
    toast("Contribution moved to review. No points awarded yet.");
  } else {
    const duplicate = events.some((event) => (item.link && item.link === event.link) || (item.title.toLowerCase() === event.title.toLowerCase() && item.date === event.date));
    if (duplicate || item.date < today()) {
      item.status = "rejected";
      item.note = duplicate ? "This event is already in the public feed. No points awarded." : "The event date has passed. No points awarded.";
      toast("Contribution rejected.");
    } else {
      item.status = "verified";
      item.note = "Validation complete. Published to the public feed. +50 points awarded.";
      session.points += 50;
      events.push({ ...item, price: "Free", description: item.notes || "A community-submitted event." });
      toast("Verified. +50 points; event added to Explore.");
    }
  }
  renderContributor();
  renderExplore();
  renderUpskilling();
}

populateSelect("analysisLocation", [...DATA.states, "Online"], "Anywhere in Malaysia");
populateSelect("communityFilter", DATA.niches.map((niche) => niche.name), "All niches");
populateSelect("cNiche", DATA.niches.map((niche) => niche.name));
populateSelect("cType", DATA.types);
populateSelect("cState", [...DATA.states, "Online"]);
$("cDate").min = today();
renderPlatforms();
route();
window.addEventListener("hashchange", route);

$("profiles").addEventListener("input", () => {
  showError("analysisError", "");
  renderPlatforms();
});
$("fillSample").addEventListener("click", () => {
  $("profiles").value = DATA.sample.profiles;
  $("job").value = DATA.sample.job;
  showError("analysisError", "");
  renderPlatforms();
});
$("analysisLocation").addEventListener("change", renderUpskilling);

// Resume attachment: the native picker can't un-select a file, so show what's attached with a Remove button.
const RESUME_MAX_BYTES = 5 * 1024 * 1024;
function renderResumeAttachment() {
  const file = $("resume").files[0];
  $("resume").classList.toggle("hidden", Boolean(file));
  $("resumeAttached").classList.toggle("hidden", !file);
  $("resumeName").textContent = file ? `${file.name} · ${file.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / 1024 / 1024).toFixed(1)} MB`}` : "";
}
function clearResume() {
  $("resume").value = "";
  renderResumeAttachment();
}
$("resume").addEventListener("change", () => {
  const file = $("resume").files[0];
  showError("analysisError", "");
  if (file && !/\.(pdf|txt)$/i.test(file.name)) {
    clearResume();
    showError("analysisError", "Your resume must be a PDF or .txt file.");
    return;
  }
  if (file && file.size > RESUME_MAX_BYTES) {
    clearResume();
    showError("analysisError", "Your resume is over 5 MB. Export a smaller PDF and try again.");
    return;
  }
  renderResumeAttachment();
});
$("resumeRemove").addEventListener("click", () => {
  clearResume();
  $("resume").focus();
});

$("analyzeForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!profileLines().length || profileLines().some((line) => !recognizeProfile(line) && !retiredPlatform(line))) {
    showError("analysisError", "Enter a supported public profile URL on each line. Supported platforms are listed beside the form.");
    return;
  }
  if (!$("job").value.trim()) {
    showError("analysisError", "Add a target job or a short description of the role.");
    return;
  }
  showError("analysisError", "");
  const submit = $("analyzeForm").querySelector('[type="submit"]');
  submit.disabled = true;
  $("fillSample").disabled = true;
  $("resumeRemove").disabled = true;
  $("results").classList.add("hidden");
  $("loading").classList.remove("hidden");
  $("loading").setAttribute("role", "status");
  $("loadingText").textContent = "Starting analysis…";
  $("loadingStages").innerHTML = "";
  const form = new FormData();
  form.append("profiles", $("profiles").value);
  form.append("job", $("job").value);
  form.append("location", $("analysisLocation").value);
  if ($("resume").files[0]) form.append("resume", $("resume").files[0]);
  let finished = null;
  try {
    const { id } = await API.startAnalysis(form);
    finished = await API.pollAnalysis(id, (status) => {
      $("loadingText").textContent = status.stage_label || "Queued…";
      $("loadingStages").innerHTML = status.stages.map((stage) => `<li class="${stage.state}">${escapeHTML(stage.label)}</li>`).join("");
    });
    renderAssessment(finished.result, finished.warnings);
  } catch (error) {
    const notes = error.warnings?.length ? ` (${error.warnings.join(" ")})` : "";
    showError("analysisError", `${error.message}${notes}`);
  } finally {
    $("loading").classList.add("hidden");
    submit.disabled = false;
    $("fillSample").disabled = false;
    $("resumeRemove").disabled = false;
  }
  if (!finished) return;
  if (!$("view-analyze").classList.contains("hidden")) $("results").scrollIntoView({ block: "start", behavior: "smooth" });
});

$("communityFilter").addEventListener("change", renderExplore);
populateSelect("directoryState", DATA.states, "All states");
populateSelect("directoryNiche", DATA.niches.map((niche) => niche.name), "All niches");
for (const id of ["directoryState", "directoryNiche"]) $(id).addEventListener("change", renderDirectory);
renderDirectory();
// Full screen takes the whole map card (toolbar, map, key and filters) so every control stays available.
// Uses the Fullscreen API where available, otherwise (e.g. iPhone) a fixed overlay.
const exploreCard = () => $("exploreMapViewport").closest(".explore-map");
const exploreNativeFullscreen = () => (document.fullscreenElement || document.webkitFullscreenElement) === exploreCard();
function exploreFullscreenActive() {
  return exploreNativeFullscreen() || exploreCard().classList.contains("is-expanded");
}
function setExploreFullscreen(on) {
  const card = exploreCard();
  const request = card.requestFullscreen || card.webkitRequestFullscreen;
  if (on) {
    if (request) Promise.resolve(request.call(card)).catch(() => card.classList.add("is-expanded")).finally(syncExploreFullscreen);
    else card.classList.add("is-expanded");
  } else {
    card.classList.remove("is-expanded");
    if (exploreNativeFullscreen()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  }
  syncExploreFullscreen();
}
function syncExploreFullscreen() {
  const on = exploreFullscreenActive(), button = $("exploreMapFullscreen"), card = exploreCard();
  card.classList.toggle("is-fullscreen", on);
  button.setAttribute("aria-pressed", String(on));
  button.setAttribute("aria-label", on ? "Exit full screen" : "Enter full screen");
  button.title = on ? "Exit full screen" : "Full screen";
  button.querySelector("span").textContent = on ? "Exit" : "Full screen";
  document.documentElement.classList.toggle("explore-map-locked", card.classList.contains("is-expanded"));
}
$("exploreMapFullscreen").addEventListener("click", () => setExploreFullscreen(!exploreFullscreenActive()));
for (const name of ["fullscreenchange", "webkitfullscreenchange"]) document.addEventListener(name, syncExploreFullscreen);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && exploreCard().classList.contains("is-expanded")) setExploreFullscreen(false);
});

$("exploreMapReset").addEventListener("click", () => exploreScene.reset());
$("exploreMapZoomIn").addEventListener("click", () => exploreScene.zoom(1));
$("exploreMapZoomOut").addEventListener("click", () => exploreScene.zoom(-1));
populateSelect("exploreListState", DATA.states, "All states");
$("exploreListState").add(new Option("No state given", "none"));
populateSelect("exploreListNiche", DATA.niches.map((niche) => niche.name), "All niches");
for (const id of ["exploreListSearch", "exploreListPostingSearch"]) $(id).addEventListener("input", renderExploreList);
for (const id of ["exploreListSort", "exploreListLevel", "exploreListState", "exploreListNiche"]) $(id).addEventListener("change", renderExploreList);
loadExploreMarket();
$("demoLogin").addEventListener("click", () => login("Aisyah Rahman", "aisyah@example.com"));
$("authSwitch").addEventListener("click", (event) => {
  event.preventDefault();
  signup = !signup;
  $("nameField").classList.toggle("hidden", !signup);
  $("authName").required = signup;
  $("authTitle").textContent = signup ? "Become a contributor" : "Contributor login";
  $("authSubmit").textContent = signup ? "Create account" : "Log in";
  $("authSwitchText").textContent = signup ? "Already a contributor?" : "New here?";
  $("authSwitch").textContent = signup ? "Log in" : "Create an account";
});
$("authForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = signup ? $("authName").value.trim() : $("authEmail").value.split("@")[0];
  if (!name) return toast("Enter a display name.");
  login(name, $("authEmail").value.trim());
});
$("openContribute").addEventListener("click", () => {
  $("contribForm").reset();
  showError("contribError", "");
  $("cDate").min = today();
  openModal("contribModal");
});
$("fillContributionSample").addEventListener("click", () => {
  $("cLink").value = "https://example.com/events/web-accessibility-workshop";
  $("cTitle").value = "Web Accessibility Workshop";
  $("cNiche").value = "Web development";
  $("cType").value = "Workshop";
  $("cDate").value = today();
  $("cDate").stepUp(7);
  $("cState").value = "Online";
  $("cNotes").value = "A hands-on session on keyboard navigation and accessible forms.";
  showError("contribError", "");
});
$("contribForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const url = new URL($("cLink").value);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return showError("contribError", "Use a public HTTP or HTTPS event link without embedded credentials.");
  const title = $("cTitle").value.trim();
  if (!title) return showError("contribError", "Enter an event name.");
  url.hash = "";
  session.contributions.unshift({
    id: `contrib-${contributionId++}`, title, link: url.href,
    niche: $("cNiche").value, type: $("cType").value,
    date: $("cDate").value, state: $("cState").value,
    notes: $("cNotes").value.trim(), status: "submitted",
    note: "Submitted for validation. Not visible in Explore until verified."
  });
  closeModal();
  renderContributor();
  toast("Contribution submitted. Follow its progress from your dashboard.");
});
$("openAccount").addEventListener("click", () => {
  $("accName").value = session.name;
  $("accEmail").value = session.email;
  $("accPass").value = "";
  openModal("accountModal");
});
$("accountForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("accName").value.trim();
  const email = $("accEmail").value.trim();
  if (!name) return toast("Enter a display name.");
  const existing = demoAccounts.get(email.toLowerCase());
  if (existing && existing !== session) return toast("That email belongs to another account.");
  demoAccounts.delete(session.email.toLowerCase());
  session.name = name;
  session.email = email;
  demoAccounts.set(email.toLowerCase(), session);
  const passwordChanged = Boolean($("accPass").value);
  $("accPass").value = "";
  closeModal();
  renderContributor();
  toast(passwordChanged ? "Profile saved. Password updated." : "Profile saved.");
});
$("logoutBtn").addEventListener("click", () => {
  closeModal();
  session = null;
  renderContributor();
  $("demoLogin").focus();
  toast("Logged out.");
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (button?.hasAttribute("data-close") || event.target === activeModal) return closeModal();
  if (!button) return;
  const { sub, project, resource, job, community, niche, review, reward, share, copy, posting, region, listTab, browsePostings } = button.dataset;
  const eventId = button.dataset.event;
  if (sub) {
    document.querySelectorAll(".subtab[data-sub]").forEach((tab) => {
      const active = tab.dataset.sub === sub;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-pressed", active);
    });
    document.querySelectorAll(".sub").forEach((panel) => panel.classList.toggle("hidden", panel.id !== `sub-${sub}`));
  }
  if (project !== undefined) {
    const item = assessment.projects[Number(project)];
    showDetail(item.title, `<p class="muted">${escapeHTML(item.description)}</p>${chips(item.tags)}<ol class="detail-steps">${item.steps.map((step) => `<li>${escapeHTML(step)}</li>`).join("")}</ol>${item.proof ? `<div class="map-steps"><span class="map-label">What this proves</span><p class="small">${escapeHTML(item.proof)}</p></div>` : ""}<p class="muted small">Deliverable: a public repository, a reproducible demo and a short write-up. Estimated effort: ${escapeHTML(item.duration)}.</p>`);
  }
  if (resource !== undefined) {
    const item = assessment.resources[Number(resource)];
    showDetail(item.title, `<p class="eyebrow">${escapeHTML(item.type)}</p><p>${escapeHTML(item.description)}</p><p class="muted small field-hint">${escapeHTML(item.duration)}</p>`);
  }
  if (job !== undefined) {
    const item = assessment.jobs[Number(job)];
    showDetail(item.title, jobDetailHTML(item));
  }
  if (posting) {
    const item = exploreMarket.postings.find((entry) => entry.key === posting);
    if (item) showDetail(item.title, jobDetailHTML(item));
  }
  if (region) {
    selectExploreRegion(region);
    $("exploreMapViewport").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  if (listTab) {
    exploreListTab = listTab;
    renderExploreList();
  }
  if (browsePostings) {
    const district = exploreGeometry?.districts.get(exploreSelected);
    exploreListTab = "postings";
    $("exploreListState").value = exploreSelected === "all" ? "all" : district?.state || exploreSelected;
    $("exploreListNiche").value = $("communityFilter").value;
    $("exploreListPostingSearch").value = district ? district.name : "";
    renderExploreList();
    $("exploreList").scrollIntoView({ block: "start", behavior: "smooth" });
  }
  if (community !== undefined) {
    const item = DATA.communities[Number(community)];
    showDetail(item.title, `<p>${escapeHTML(item.description)}</p>${chips([item.niche, item.location, item.platform])}`);
  }
  if (eventId) {
    const item = events.find((entry) => entry.id === eventId);
    showDetail(item.title, `<p class="eyebrow">${escapeHTML(item.type)}</p><p class="muted small field-hint">${dateLabel(item.date)} · ${escapeHTML(item.state)}</p>${chips([item.niche, item.price || "Free"])}<p class="mt">${escapeHTML(item.description)}</p>`);
  }
  if (niche) {
    $("communityFilter").value = niche;
    renderExplore();
    $("communityFilter").focus();
  }
  if (review && session) reviewContribution(review);
  if (reward && session) {
    const item = DATA.rewards.find((entry) => entry.id === reward);
    if (session.points < item.cost || session.redeemed.some((entry) => entry.id === item.id)) return;
    session.points -= item.cost;
    session.redeemed.push({ ...item, code: `DT-${item.id.toUpperCase()}-${String(session.redeemed.length + 1).padStart(3, "0")}` });
    renderContributor();
    toast(item.type === "badge" ? "Community Builder badge unlocked." : "Voucher unlocked.");
  }
  if (share && session) {
    const key = `${today()}:${share}`;
    if (session.shares.has(key)) return;
    session.shares.add(key);
    session.points += 10;
    renderContributor();
    toast(`+10 points for sharing on ${share}.`);
  }
  if (copy) {
    try {
      await navigator.clipboard.writeText(copy);
      toast("Voucher code copied.");
    } catch {
      toast(`Copy this code manually: ${copy}`);
    }
  }
});

document.addEventListener("keydown", (event) => {
  if (!activeModal) return;
  if (event.key === "Escape") closeModal();
  if (event.key === "Tab") {
    const focusable = [...activeModal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]')];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});
