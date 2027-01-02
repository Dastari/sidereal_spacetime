const $ = (selector) => document.querySelector(selector);
const repo = "https://github.com/Dastari/sidereal_spacetime/";
const symbols = {
  filter: "M3 5h18l-7 8v6l-4 2v-8z",
  layers: "M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5",
  board: "M3 4h18v16H3z M9 4v16 M15 4v16",
  list: "M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12",
  search: "M17 17l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  external: "M7 17L19 5M7 5h12v12",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  down: "M5 9l7 7 7-7",
  close: "M5 5l14 14M5 19L19 5",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10v.5",
  open: "M6 9l6-6 6 6M6 15l6 6 6-6",
  fold: "M6 3l6 6 6-6M6 21l6-6 6 6",
  pr: "M5 8v8M3 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M3 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0M16 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0M18 16V9q0-4-4-4h-3m3-3-3 3 3 3",
  issue:
    "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0",
  check: "M4 12l5 5L20 6",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  ship: "M12 2L2 21l10-5 10 5zM12 2v14",
  star: "M12 2l2 8 8 2-8 2-2 8-2-8-8-2 8-2z",
  person: "M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21v-2a8 6 0 0 1 16 0v2z",
  screen: "M2 4h20v13H2zM12 17v4M7 21h10",
  tech: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3",
  combat: "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 1v6m0 10v6M1 12h6m10 0h6",
  box: "M12 2L2 7v10l10 5 10-5V7zM2 7l10 5 10-5M12 12v10",
};
const icon = (k) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${symbols[k]}"/></svg>`;
for (const i of document.querySelectorAll("[data-icon]"))
  i.outerHTML = icon(i.dataset.icon);
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const date = (value, time = false) =>
  new Date(value).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(time ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
const groups = [
  [
    "World & exploration",
    "star",
    /planet|moon|stellar|star\b|radiation|galaxy|system map|waypoint|hazard|asteroid|nebula/i,
  ],
  [
    "Characters",
    "person",
    /hair|character|outfit|wardrobe|clothing|helmet|jumpsuit|crew model|face\b/i,
  ],
  [
    "Ships & flight",
    "ship",
    /\bship|helm|flight|thruster|hull|pilot|berth|boarding|brak|dock|tractor|jump drive/i,
  ],
  [
    "Combat",
    "combat",
    /weapon|shield|bullet|turret|combat|armou?r|missile|gun\b|damage|fire\b|hits?\b/i,
  ],
  [
    "Interface",
    "screen",
    /canvas|inspect|hud|\bui\b|phone|screen|tooltip|login|window|menu|button|action|interface|console|chat|label|hint|sign.in/i,
  ],
  [
    "Items & industry",
    "box",
    /item|cargo|freight|storage|crate|inventory|machine|craft|factory|resource|ore\b/i,
  ],
  [
    "Core technology",
    "tech",
    /perf|memory|optim|server|view|shader|load|build|render|cache|network|pipeline|test|cpu|gpu/i,
  ],
  ["Gameplay & more", "layers", /.*/s],
];
const views = ["releases", "kanban", "tracker"];
const params = new URLSearchParams(location.search);
let view = views.includes(params.get("view")) ? params.get("view") : views[0];
let offset = 0,
  limit = 60,
  expanded = null,
  mode = "all",
  versions = [],
  items = [],
  byId,
  related,
  windowSize;
const filters = ["q", "version", "type", "agent"];
const link = (id, pr, label) =>
  `<a class="ref" target="_blank" rel="noopener" href="${repo}${pr ? "pull" : "issues"}/${id}">${icon(pr ? "pr" : "issue")}${label || (pr ? "PR " : "Issue ") + "#" + id}</a>`;
const other = (t) => (t.pr ? t.issues : related.get(t.id) || []);
const peers = (t) =>
  other(t)
    .map((id) => byId.get(id))
    .filter(Boolean);
const pretty = (t) =>
  esc(
    t.title
      .replace(/^\[\d+\]\s*/, "")
      .replace(/^(?:fix|feat|perf|refactor|chore)(?:\([^)]+\))?:\s*/i, "")
      .replace(/\s*\(#\d+\)$/, "")
      .replace(/^./, (c) => c.toUpperCase()),
  );
const state = (s) =>
  `<span class="state" data-stage="${esc(s)}">${esc(s)}</span>`;
const eta = (t) =>
  ["Released", "Closed", "Merged"].includes(t.stage)
    ? "—"
    : t.eta
      ? date(t.eta)
      : t.release
        ? "Release " + t.release
        : "No estimate";
function refs(t) {
  return [link(t.id, t.pr), ...other(t).map((id) => link(id, !t.pr))].join("");
}
function photo(t, full = false) {
  const source = t.sampleFrom ? byId.get(t.sampleFrom) : t;
  if (!source?.sample) return "";
  const src = "/roadmap/samples/" + source.id + "-" + source.sample + "-";
  const label = `Preview for ${source.pr ? "PR" : "issue"} #${source.id}`;
  const img = `<img loading="lazy" alt="${label}" title="${label}" src="${src}${full ? "full" : "thumb"}.webp">`;
  return full
    ? `<a class="full" href="${src}full.webp" target="_blank" rel="noopener">${img}</a>`
    : `<button class="photo" data-item="${t.id}">${img}</button>`;
}
function card(t) {
  return `<article><div class="row">${state(t.stage)}<small>${t.type}</small></div>
${photo(t)}<button class="title" data-item="${t.id}">${pretty(t)}${icon("external")}</button>
${t.agent || (t.release && view === "kanban") ? `<div class="meta">${esc(t.agent || "")}${view === "kanban" && t.release ? " · R" + t.release : ""}${t.eta ? " · " + eta(t) : ""}</div>` : ""}
<div class="refs">${refs(t)}</div></article>`;
}
function show(item) {
  const detail = $("#details");
  if (!item)
    detail.innerHTML = `<h2 id="dialog-title">Reading the roadmap</h2>
<p>Releases group changes by the Git history of each release branch. Select an area to see its work. Released means the release was merged into main. Deployment may follow later.</p>
<p>Kanban shows open work and the latest merged release. Tracker includes the full archive. A pull request may cover several issues. Select a title for its details, or open a numbered link on GitHub.</p>
<p>Issue links come from explicit references and GitHub closing links. Types use GitHub labels and title conventions. Areas are grouped by title.</p>
<p>Models and targets are reported by the team. The model is the last recorded assignment, including work already finished. A target release is an estimate. Dates appear only when supplied.</p><p>Public GitHub records refresh every 15 minutes. This page checks for changes every 30 seconds.</p>`;
  else {
    const t = byId.get(item);
    if (!t) return;
    detail.innerHTML = `${state(t.stage)}<h2 id="dialog-title">${esc(t.title)}</h2><div class="refs">${link(t.id, t.pr)}<span>${t.type}</span></div>
${photo(t, true)}<dl><dt>Release</dt><dd>${t.release ? "R" + t.release : "Unassigned"}</dd><dt>Agent model</dt><dd>${esc(t.agent || "Unreported")}</dd><dt>ETA</dt><dd>${eta(t)}</dd><dt>GitHub update</dt><dd>${date(t.updated, true)}</dd></dl>
<h3>${t.pr ? "Linked issues" : "Covering pull requests"}</h3>${
      peers(t)
        .map(
          (p) =>
            `<section class="peer">${link(p.id, p.pr)} ${state(p.stage)}<button class="title" data-item="${p.id}">${pretty(p)}</button><small>${esc(p.agent || "")}${p.release ? " · R" + p.release : ""}</small></section>`,
        )
        .join("") || "<p>No explicit links recorded.</p>"
    }`;
  }
  if (!$("dialog").open) $("dialog").showModal();
  $("dialog").scrollTop = 0;
}
function column(v, list) {
  const status = v.status;
  const hasSample = (t) => Boolean(t.sample || t.sampleFrom);
  const firstSample = list.find(hasSample);
  const top = firstSample
    ? groups.findIndex((g) => g[2].test(firstSample.title))
    : -1;
  let first = true;
  const buckets = groups.map(() => []);
  for (const t of list)
    buckets[groups.findIndex((g) => g[2].test(t.title))].push(t);
  for (const bucket of buckets)
    bucket.sort((a, b) => Number(hasSample(b)) - Number(hasSample(a)));
  const order = buckets.map((_, i) => i);
  if (top >= 0) order.unshift(...order.splice(top, 1));
  const sections = order
    .map((i) => {
      const rows = buckets[i];
      if (!rows.length) return "";
      const open = expanded ?? (first || !!$("#q").value);
      const preview =
        open && expanded === null && !$("#q").value && rows.length > 1;
      first = false;
      return `<details data-key="${v.number}-${i}" ${open ? "open" : ""}><summary>${icon(groups[i][1])}${groups[i][0]}<span>${rows.length}</span>${icon("down")}</summary>${rows
        .slice(0, preview ? 1 : rows.length)
        .map(card)
        .join(
          "",
        )}${preview ? `<button class="more-area">Show ${rows.length - 1} more ${icon("down")}</button><div hidden>${rows.slice(1).map(card).join("")}</div>` : ""}</details>`;
    })
    .join("");
  const reviewed = list.filter((t) =>
    ["Review", "Testing", "Released", "Merged"].includes(t.stage),
  ).length;
  return `<section class="lane" data-lane="${v.number}" data-stage="${status}"><div class="cap">
<div class="row"><h2>Release ${v.number}</h2>${state(status)}</div>
<div class="row sub">${v.pr ? link(v.pr, true) : "<span>Target release</span>"}<span>${v.date ? date(v.date) : status === "Testing" ? "Final checks" : "Date pending"}</span></div>
<meter min="0" max="${list.length}" value="${reviewed}" aria-label="Changes at review or later"></meter>
<div class="row sub"><span>${list.length} change${list.length === 1 ? "" : "s"}</span><span>${status === "Released" ? "Merged" : status === "Testing" ? "In testing" : reviewed + " in review"}</span></div></div>${sections}</section>`;
}
function options(id, values, label) {
  const el = $("#" + id);
  el.replaceChildren(
    new Option(label, ""),
    ...values.map(([v, l]) => new Option(l, v)),
  );
}
function render() {
  const scrolling = Array.from(document.querySelectorAll(".lane,.table")).map(
    (el) => [el.scrollLeft, el.scrollTop],
  );
  const { q, version, type, agent } = Object.fromEntries(
    filters.map((k) => [k, $("#" + k).value]),
  );
  const query = q
    .trim()
    .toLowerCase()
    .replace(/^(?:issue|pr)?\s*#(?=\d)/, "");
  const filtering = !!(q || version || type || agent);
  $("#reset").hidden = !filtering;
  $("#filter-toggle").classList.toggle("active", filtering);
  $("#filter-toggle").setAttribute(
    "aria-label",
    filtering ? "Filters applied" : "Filters",
  );
  const params = new URLSearchParams({ view });
  for (const k of filters)
    if ($("#" + k).value) params.set(k, $("#" + k).value);
  history.replaceState(null, "", "?" + params);
  for (const tab of document.querySelectorAll("nav button"))
    tab.setAttribute("aria-pressed", tab.dataset.view === view);
  const matches = (t) =>
    (!version || String(t.release) === version) &&
    (!agent || t.agent === agent) &&
    (!type || t.type === type);
  const result = items.filter((t) => {
    const chain = [t, ...peers(t)];
    return (
      (matches(t) ||
        (!t.pr && view === "tracker" && chain.slice(1).some(matches))) &&
      (!query ||
        chain.some((i) =>
          /^\d+$/.test(query)
            ? String(i.id) === query ||
              versions.some(
                (v) => String(v.pr) === query && v.number === i.release,
              )
            : i.title.toLowerCase().includes(query),
        ))
    );
  });
  const rows = result.filter(
    (t) =>
      t.pr ||
      !other(t).length ||
      (view === "kanban" && t.stage === "Backlog") ||
      (t.release && !peers(t).some((p) => p.release === t.release)),
  );
  const board = $("#content");
  board.className = view;
  $("#expand").hidden = $("#arrows").hidden = view !== "releases";
  let count = "",
    html = "";
  if (view === "releases") {
    const data = versions
      .map((v) => [
        v,
        rows.filter(
          (t) =>
            t.release === v.number &&
            (!version || String(v.number) === version),
        ),
      ])
      .filter(([, r]) => r.length);
    windowSize = Number(getComputedStyle(board).getPropertyValue("--cols"));
    offset = Math.min(offset, Math.max(0, data.length - windowSize));
    $("#older").disabled = offset + windowSize >= data.length;
    $("#newer").disabled = offset === 0;
    $("#expand").innerHTML =
      icon(expanded ? "fold" : "open") +
      (expanded ? "Collapse all" : "Expand all");
    html = data
      .slice(offset, offset + windowSize)
      .map(([v, r]) => column(v, r))
      .join("");
    count = data.length
      ? `Showing ${offset + 1}–${Math.min(data.length, offset + windowSize)} of ${data.length} releases`
      : "";
  } else if (view === "kanban") {
    const latest = versions.find((v) => v.status === "Released")?.number;
    const columns = ["Backlog", "In progress", "Review", "Testing", "Released"];
    const work = rows.filter(
      (t) =>
        columns.includes(t.stage) &&
        (t.stage !== "Released" || version || t.release === latest),
    );
    if (work.length)
      html = columns
        .map((stage) => {
          const group = work.filter((t) => t.stage === stage);
          return `<section class="lane" data-lane="${stage}" data-stage="${stage}"><div class="row cap">${state(stage)}<b>${group.length}</b></div>${group.slice(0, limit).map(card).join("") || "<p>No changes</p>"}${group.length > limit ? "<button data-more>Show more</button>" : ""}</section>`;
        })
        .join("");
    count =
      work.length +
      " changes · " +
      (version ? "Release " + version : "Open work and latest release");
  } else {
    const group = result.filter(
      (t) => mode === "all" || t.pr === (mode === "prs"),
    );
    html = `<div class="switch">${[
      ["all", "All records"],
      ["issues", "Issues"],
      ["prs", "Pull requests"],
    ]
      .map(
        ([k, l]) =>
          `<button data-mode="${k}" aria-pressed="${mode === k}">${l}</button>`,
      )
      .join("")}</div>`;
    if (group.length)
      html += `<div class="table"><table><thead><tr><th>Work item</th><th>Stage</th><th>Release</th><th>Agent model</th><th>ETA</th><th>GitHub links</th></tr></thead><tbody>${group
        .slice(0, limit)
        .map(
          (t) =>
            `<tr><td>${photo(t)}<small>${t.type} · ${t.pr ? "PR" : "Issue"} #${t.id}</small><button data-item="${t.id}" class="title">${pretty(t)}</button></td><td>${state(t.stage)}</td><td>${t.release ? "R" + t.release : "—"}</td><td>${esc(t.agent || "Unreported")}</td><td>${eta(t)}</td><td><div class="refs">${refs(t)}</div></td></tr>`,
        )
        .join(
          "",
        )}</tbody></table>${group.length > limit ? "<button data-more>Show more</button>" : ""}</div>`;
    else html += "<p>No matching records.</p>";
    count = group.length + " records · Recently updated first";
  }
  board.innerHTML =
    html ||
    '<div class="empty"><h2>No matching changes</h2><p>Try the full archive for work without a release.</p><button data-view="tracker">Open tracker</button></div>';
  if (limit > 60)
    document.querySelectorAll(".lane,.table").forEach((el, i) => {
      if (scrolling[i]) el.scrollTo(...scrolling[i]);
    });
  $("#count").textContent = count;
  board.setAttribute("aria-busy", "false");
}
let snapshot;
async function refresh() {
  if ((document.hidden && snapshot) || $("dialog").open) return;

  const response = await fetch("/roadmap/data.json");
  if (!response.ok) throw Error("Snapshot unavailable");
  const data = await response.json();
  if (snapshot === data.updated) {
    $("#stamp").textContent = "Updated " + date(snapshot, true);
    return;
  }
  const isUpdate = Boolean(snapshot);
  const table = $(".table") && [$(".table").scrollLeft, $(".table").scrollTop];
  const positions = new Map(
    [...document.querySelectorAll("[data-lane]")].map((l) => [
      l.dataset.lane,
      l.scrollTop,
    ]),
  );
  const sections = new Map(
    [...document.querySelectorAll("details")].map((d) => [
      d.dataset.key,
      { open: d.open, limited: !!d.querySelector(".more-area") },
    ]),
  );
  const previous = new URLSearchParams(location.search);
  versions = data.versions.sort((a, b) => b.number - a.number);
  items = data.items.sort((a, b) => b.updated.localeCompare(a.updated));
  byId = new Map(items.map((t) => [t.id, t]));
  related = new Map();
  for (const t of items)
    for (const id of t.issues) {
      if (!related.has(id)) related.set(id, []);
      related.get(id).push(t.id);
    }
  const latest = versions.find((v) => v.status === "Released");
  $("#current").innerHTML = `Latest release <b>R${latest.number}</b>`;
  $("#stamp").textContent = "Updated " + date(data.updated, true);
  options(
    "version",
    versions.map((v) => [v.number, "Release " + v.number]),
    "All releases",
  );
  options(
    "agent",
    [...new Set(items.map((i) => i.agent).filter(Boolean))]
      .sort()
      .map((a) => [a, a]),
    "All agents",
  );
  for (const k of filters) {
    const input = $("#" + k);
    input.value = previous.get(k) || "";
    if (input.selectedIndex === -1) input.selectedIndex = 0;
    input.oninput = () => {
      offset = 0;
      limit = 60;
      expanded = null;
      render();
    };
  }
  snapshot = data.updated;
  render();
  if (isUpdate) {
    for (const d of document.querySelectorAll("details")) {
      const old = sections.get(d.dataset.key);
      if (!old) continue;
      d.open = old.open;
      if (!old.limited) {
        const b = d.querySelector(".more-area");
        if (b) {
          b.nextElementSibling.hidden = false;
          b.remove();
        }
      }
    }
    if (table && $(".table")) $(".table").scrollTo(...table);
    for (const l of document.querySelectorAll("[data-lane]"))
      l.scrollTop = positions.get(l.dataset.lane) || 0;
  }
}
async function init() {
  await refresh();
  const update = () =>
    refresh().catch(() => {
      $("#stamp").textContent = "Offline · " + date(snapshot, true);
    });
  setInterval(update, 30000);
  document.addEventListener("visibilitychange", update);
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const { item, view: next, mode: tab } = b.dataset;
    if (b.classList.contains("more-area")) {
      b.nextElementSibling.hidden = false;
      b.nextElementSibling
        .querySelector(".title")
        .focus({ preventScroll: true });
      b.remove();
      return;
    }
    if (item) return show(Number(item));
    if (b.id === "filter-toggle") {
      b.setAttribute(
        "aria-expanded",
        b.getAttribute("aria-expanded") !== "true",
      );
      return;
    }
    if (b.id === "about") return show();
    if (next) {
      view = next;
      offset = 0;
      expanded = null;
      mode = "all";
      limit = 60;
    } else if (tab) {
      mode = tab;
      limit = 60;
    } else if (b.hasAttribute("data-more")) limit += 60;
    else if (b.id === "older") offset++;
    else if (b.id === "newer") offset = Math.max(0, offset - 1);
    else if (b.id === "expand") expanded = !expanded;
    else if (b.id === "reset") {
      for (const k of filters) $("#" + k).value = "";
      offset = 0;
      expanded = null;
    } else return;
    render();
  });
  window.addEventListener("resize", () => {
    if (
      view === "releases" &&
      windowSize !==
        Number(getComputedStyle($("#content")).getPropertyValue("--cols"))
    )
      render();
  });
}
init().catch((e) => {
  console.error(e);
  $("#current").textContent = "Roadmap unavailable";
  $("#content").innerHTML =
    '<p>Unable to load the archive. <a href="">Retry</a></p>';
});
