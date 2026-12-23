#!/usr/bin/env node
// Builds index.html and experiments.json from the metadata in experiments/*/meta.json.
// No dependencies: run with `node scripts/build.mjs`.

import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const experimentsDir = path.join(root, "experiments");

const escapeHtml = (value = "") =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
  );

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

const fileExists = async (file) => {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
};

const formatDate = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
};

const toIsoDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
};

const warn = (message) => console.warn(`warning: ${message}`);

const toCount = (value) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
};

// Accepts meta.token_usage with totals, per-run records, or both.
const normalizeUsage = (usage) => {
  if (!usage || typeof usage !== "object") return null;

  const runs = Array.isArray(usage.runs)
    ? usage.runs.filter((run) => run && typeof run === "object")
    : [];
  const totals = usage.totals && typeof usage.totals === "object" ? usage.totals : null;
  const sum = (key) => runs.reduce((total, run) => total + toCount(run[key]), 0);
  const field = (key) => (totals?.[key] != null ? toCount(totals[key]) : sum(key));

  const input = field("input");
  const cached = field("cached_input");
  const output = field("output");
  const steps = field("steps");
  const fresh = totals?.fresh_input != null ? toCount(totals.fresh_input) : Math.max(0, input - cached);
  const total = totals?.total != null ? toCount(totals.total) : input + output;

  if (total === 0 && steps === 0) return null;

  return {
    runs: runs.length || 1,
    steps,
    input,
    cached,
    fresh,
    output,
    total,
  };
};

const compactTokens = (value) => {
  for (const [size, suffix] of [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "k"],
  ]) {
    if (value >= size) {
      const scaled = value / size;
      const digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
      return `${Number(scaled.toFixed(digits))}${suffix}`;
    }
  }
  return String(Math.round(value));
};

const isExternal = (ref) => /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref);

// Relative files (./x, ../x) and, for HTML attributes, plain names like "game.js".
const isRelative = (ref) => ref.startsWith("./") || ref.startsWith("../");

const collectHtmlRefs = (html) => {
  const refs = [];
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) refs.push(match[1]);
  for (const match of html.matchAll(/<script type="importmap">([\s\S]*?)<\/script>/g)) {
    try {
      const walk = (value) => {
        if (typeof value === "string") refs.push(value);
        else if (value && typeof value === "object") Object.values(value).forEach(walk);
      };
      walk(JSON.parse(match[1]));
    } catch {
      warn("could not parse an import map; skipping its targets");
    }
  }
  return refs;
};

const collectJsImports = (source) => {
  const imports = [];
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s+['"]([^'"]+)['"]/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) imports.push(match[1]);
  }
  return imports;
};

const checkAssets = async (experiments) => {
  let missing = 0;
  for (const experiment of experiments) {
    const dir = path.join(experimentsDir, experiment.slug);
    const refs = [];

    try {
      const html = await readFile(path.join(dir, "index.html"), "utf8");
      for (const ref of collectHtmlRefs(html)) {
        if (!isExternal(ref) && !ref.startsWith("/")) refs.push({ base: dir, ref });
      }
    } catch {
      continue;
    }

    const files = await readdir(dir, { recursive: true, withFileTypes: true });
    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith(".js")) continue;
      const full = path.join(file.parentPath ?? file.path, file.name);
      if (full.includes(`${path.sep}node_modules${path.sep}`)) continue;
      const source = await readFile(full, "utf8");
      for (const ref of collectJsImports(source)) {
        if (isRelative(ref)) refs.push({ base: path.dirname(full), ref });
      }
    }

    const seen = new Set();
    for (const { base, ref } of refs) {
      const target = ref.split("?")[0].split("#")[0];
      if (!target) continue;
      const resolved = path.resolve(base, target);
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      try {
        await stat(resolved);
      } catch {
        warn(`experiments/${experiment.slug}: missing local file "${ref}"`);
        missing += 1;
      }
    }
  }
  return missing;
};

const loadExperiments = async () => {
  let entries;
  try {
    entries = await readdir(experimentsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const experiments = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith("_") || entry.name.startsWith(".")) {
      continue;
    }

    const slug = entry.name;
    const metaPath = path.join(experimentsDir, slug, "meta.json");
    let meta;
    try {
      meta = await readJson(metaPath);
    } catch (error) {
      warn(`skipping experiments/${slug}: cannot read meta.json (${error.message})`);
      continue;
    }

    if (meta.draft === true) continue;
    if (!meta.title) {
      warn(`skipping experiments/${slug}: meta.json needs a "title"`);
      continue;
    }

    const isoDate = toIsoDate(meta.date);
    if (!isoDate) warn(`experiments/${slug}: missing or invalid "date", sorting it last`);

    const requestedThumbnail = meta.thumbnail ? String(meta.thumbnail) : "cover.png";
    const thumbnailPath = path.join(experimentsDir, slug, requestedThumbnail);
    let thumbnail = "";
    if (await fileExists(thumbnailPath)) {
      thumbnail = `experiments/${slug}/${requestedThumbnail}`;
    } else if (meta.thumbnail) {
      warn(
        `experiments/${slug}: missing thumbnail "${requestedThumbnail}"; using the fallback pattern`,
      );
    } else {
      warn(`experiments/${slug}: no cover.png; using the fallback pattern`);
    }

    experiments.push({
      slug,
      title: String(meta.title),
      description: meta.description ? String(meta.description) : "",
      prompt: meta.prompt ? String(meta.prompt) : "",
      date: isoDate ?? "0000-00-00",
      displayDate: isoDate ? formatDate(isoDate) : "",
      type: meta.type ? String(meta.type) : "",
      badge: meta.badge ? String(meta.badge) : "",
      tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
      duration: meta.duration ? String(meta.duration) : "",
      url: meta.url ? String(meta.url) : `experiments/${slug}/`,
      thumbnail,
      usage: normalizeUsage(meta.token_usage),
    });
  }

  experiments.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  return experiments;
};

const renderUsage = (usage) => {
  if (!usage) return "";

  const exact = (value) => value.toLocaleString("en-US");
  const share = (value) => (usage.total > 0 ? (value / usage.total) * 100 : 0);
  const cachedRate = usage.input > 0 ? (usage.cached / usage.input) * 100 : 0;
  const segments = [
    ["cached", usage.cached],
    ["fresh", usage.fresh],
    ["output", usage.output],
  ]
    .filter(([, value]) => value > 0)
    .map(
      ([name, value]) =>
        `<span class="usage-seg usage-seg--${name}" style="width:${share(value).toFixed(2)}%"></span>`,
    )
    .join("");

  return `<div class="usage">
              <div class="usage-head">
                <span class="usage-label">tokens</span>
                <span class="usage-total" title="${exact(usage.total)} tokens">${compactTokens(usage.total)}</span>
                <span class="usage-meta">${exact(usage.steps)} steps${usage.runs > 1 ? ` · ${exact(usage.runs)} runs` : ""} · ${cachedRate.toFixed(1)}% cached</span>
              </div>
              <div class="usage-bar" role="img" aria-label="Token mix: ${exact(usage.cached)} cached input, ${exact(usage.fresh)} fresh input, ${exact(usage.output)} output">
                ${segments}
              </div>
              <ul class="usage-legend">
                <li><span class="usage-dot usage-dot--cached" aria-hidden="true"></span>cached ${compactTokens(usage.cached)}</li>
                <li><span class="usage-dot usage-dot--fresh" aria-hidden="true"></span>fresh ${compactTokens(usage.fresh)}</li>
                <li><span class="usage-dot usage-dot--output" aria-hidden="true"></span>output ${compactTokens(usage.output)}</li>
              </ul>
            </div>`;
};

const renderCard = (experiment) => {
  const tagItems = experiment.tags
    .map((tag) => `<li>${escapeHtml(tag)}</li>`)
    .join("");
  const typeClass = experiment.type
    ? `type-${experiment.type.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
    : "type-unknown";
  const typeLabel = experiment.type
    ? experiment.type.charAt(0).toUpperCase() + experiment.type.slice(1)
    : "Experiment";
  const type = experiment.type
    ? `<span class="type ${typeClass}"><span class="gem" aria-hidden="true"></span>${escapeHtml(typeLabel)}</span>`
    : "";
  const date = experiment.displayDate
    ? `<time datetime="${experiment.date}">${experiment.displayDate}</time>`
    : "";
  const thumbBadge = experiment.badge
    ? `<span class="thumb-badge">${escapeHtml(experiment.badge)}</span>`
    : "";
  const preview = experiment.thumbnail
    ? `<div class="thumb"><img src="${escapeHtml(experiment.thumbnail)}" alt="" width="800" height="450" loading="lazy">${thumbBadge}</div>`
    : `<div class="thumb thumb-fallback" role="img" aria-label="No preview available"><span class="fallback-mark" aria-hidden="true">◈</span></div>`;
  const description = experiment.description
    ? `<p class="card-description">${escapeHtml(experiment.description)}</p>`
    : "";
  const prompt = experiment.prompt
    ? `<div class="prompt">
              <div class="prompt-head"><span class="prompt-label">Prompt</span><span class="prompt-glyph" aria-hidden="true">&lt;/&gt;</span></div>
              <p class="prompt-text">&ldquo;${escapeHtml(experiment.prompt)}&rdquo;</p>
            </div>`
    : "";
  const search = [experiment.title, experiment.description, experiment.prompt, ...experiment.tags]
    .join(" ")
    .toLowerCase();
  const usage = renderUsage(experiment.usage);

  return `        <article class="card" data-tags="${escapeHtml(experiment.tags.join(" "))}" data-search="${escapeHtml(search)}">
          <span class="corner corner--tl" aria-hidden="true">+</span>
          <span class="corner corner--tr" aria-hidden="true">+</span>
          <span class="corner corner--bl" aria-hidden="true">+</span>
          <span class="corner corner--br" aria-hidden="true">+</span>
          <a class="thumb-link" href="${escapeHtml(experiment.url)}" aria-label="Open ${escapeHtml(experiment.title)}">
            ${preview}
          </a>
          <div class="card-body">
            <div class="card-meta">${type}${date}</div>
            <h2><a href="${escapeHtml(experiment.url)}">${escapeHtml(experiment.title)}</a></h2>
            ${description}
            ${prompt}
            ${usage}
            ${tagItems ? `<ul class="tags">${tagItems}</ul>` : ""}
          </div>
        </article>`;
};

const renderFilters = (experiments) => {
  const counts = new Map();
  for (const experiment of experiments) {
    for (const tag of experiment.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const tags = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag);

  const buttons = [
    `<button class="filter is-active" type="button" data-filter="*" aria-pressed="true">all</button>`,
    ...tags.map(
      (tag) =>
        `<button class="filter" type="button" data-filter="${escapeHtml(tag)}" aria-pressed="false">${escapeHtml(tag)}</button>`,
    ),
  ];

  return buttons.join("\n        ");
};

const build = async () => {
  const site = await readJson(path.join(root, "site.json"));
  const experiments = await loadExperiments();
  const missing = await checkAssets(experiments);
  if (missing > 0) {
    warn(`${missing} referenced file${missing === 1 ? "" : "s"} missing; those experiments may not load`);
  }

  const cards = experiments.map(renderCard).join("\n");
  const filters = renderFilters(experiments);
  const count = experiments.length;
  const countLabel = `${count} experiment${count === 1 ? "" : "s"}`;
  const repoLink = site.repo
    ? ` · <a href="${escapeHtml(site.repo)}">source</a>`
    : "";
  const cloneUrl = site.repo ? `${escapeHtml(site.repo)}.git` : "<repo-url>";
  const emptyState = count
    ? ""
    : `      <div class="empty">
        <p>No experiments yet. Add one under <code>experiments/&lt;slug&gt;/</code> with a <code>meta.json</code>, then run <code>node scripts/build.mjs</code>.</p>
      </div>`;
  const noResults = count
    ? `      <p class="no-results" id="no-results" hidden>No experiments match that filter.</p>`
    : "";

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(site.title)}</title>
  <meta name="description" content="${escapeHtml(site.description ?? "")}">
  <meta name="theme-color" content="#0d1015">
  <link rel="icon" href="assets/icon.svg" type="image/svg+xml">
  <link rel="preload" href="assets/fonts/space-grotesk-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="assets/fonts/jetbrains-mono-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="assets/style.css">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${escapeHtml(site.title)}">
  <meta property="og:description" content="${escapeHtml(site.description ?? "")}">
</head>
<body>
  <header class="site-header">
    <div class="masthead">
      <a class="brand" href="./">
        <img src="assets/icon.svg" alt="" width="42" height="42">
        <span>${escapeHtml(site.title)}</span>
      </a>
      <span class="masthead-actions">
        <span class="status"><span class="gem" aria-hidden="true"></span>schematic log</span>
        <button class="how-trigger" id="how-trigger" type="button" aria-haspopup="dialog" aria-controls="how-dialog">
          <span class="how-mark" aria-hidden="true">?</span>how to recreate
        </button>
      </span>
    </div>
    <p class="tagline">${escapeHtml(site.tagline ?? "")}</p>
  </header>

  <main>
    <div class="toolbar">
      <div class="toolbar-group">
        <p class="count" id="count" aria-live="polite">${countLabel}</p>
        <div class="filters" role="group" aria-label="Filter experiments by tag">
          ${filters}
        </div>
      </div>
      <label class="search" for="search">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="7" cy="7" r="4.5"></circle><path d="m10.5 10.5 3 3"></path></svg>
        <input id="search" type="search" placeholder="search experiments" autocomplete="off" aria-label="Search experiments">
      </label>
    </div>

    <section class="grid" aria-label="Experiments">
${cards}
    </section>
${noResults}
${emptyState}
  </main>

  <footer class="site-footer">
    <p>Built with a tiny script${repoLink}</p>
    <p>prompt → artifact · one shot</p>
  </footer>

  <dialog class="how-dialog" id="how-dialog" aria-labelledby="how-title">
    <div class="how-shell">
      <header class="how-head">
        <div>
          <p class="how-kicker">run your own</p>
          <h2 id="how-title">Try an experiment yourself</h2>
        </div>
        <button class="how-close" type="button" aria-label="Close">&times;</button>
      </header>
      <div class="how-body">
        <p class="how-lead">Experiments start as one prompt run through <a href="https://github.com/Kagandi/microharness" target="_blank" rel="noreferrer">microharness</a> in a fresh Harbor container. Clone the repo and run your own:</p>
        <ol class="how-steps">
          <li>
            <h3><span>01</span>Clone &amp; install</h3>
            <pre class="how-code"><code>git clone ${cloneUrl}
cd fabrials
uv tool install harbor</code></pre>
            <p>Docker must be running; the task image pre-installs microharness.</p>
          </li>
          <li>
            <h3><span>02</span>Run</h3>
            <pre class="how-code"><code>python3 harbor/run_experiment.py --slug my-game \\
  --prompt "i'm on a plane with no wifi and bored. can you build me a simple car sim?" \\
  --title "My Game" --tag three.js</code></pre>
            <p><code>harbor/job.yaml</code> is just an example — point it at any local model (Ollama, vLLM) or hosted subscription (OpenAI, Anthropic, OpenRouter, …). Or run the task directly with <code>harbor run --path harbor/runs/&lt;slug&gt; --agent &lt;agent&gt; --model &lt;model&gt;</code>.</p>
          </li>
        </ol>
        <p class="how-outro">Each run starts from the prompt and provided libraries only; passing results land in <code>experiments/&lt;slug&gt;/</code>, failed ones stay in <code>jobs/&lt;job&gt;/&lt;trial&gt;/</code> (<code>artifacts/game/index.html</code>). Full details in <code>harbor/README.md</code>.</p>
      </div>
    </div>
  </dialog>

  <script>
    (() => {
      const buttons = [...document.querySelectorAll(".filter")];
      const cards = [...document.querySelectorAll(".card")];
      const search = document.querySelector("#search");
      const count = document.querySelector("#count");
      const noResults = document.querySelector("#no-results");
      const total = cards.length;
      let active = "*";

      const apply = () => {
        const query = search.value.trim().toLowerCase();
        let shown = 0;

        for (const button of buttons) {
          const isActive = button.dataset.filter === active;
          button.setAttribute("aria-pressed", String(isActive));
          button.classList.toggle("is-active", isActive);
        }

        for (const card of cards) {
          const tags = (card.dataset.tags || "").split(" ");
          const matchesTag = active === "*" || tags.includes(active);
          const matchesQuery = !query || (card.dataset.search || "").includes(query);
          const visible = matchesTag && matchesQuery;
          card.hidden = !visible;
          if (visible) shown += 1;
        }

        count.textContent = shown === total
          ? \`\${total} experiment\${total === 1 ? "" : "s"}\`
          : \`\${shown} / \${total} shown\`;
        if (noResults) noResults.hidden = shown !== 0;
      };

      for (const button of buttons) {
        button.addEventListener("click", () => {
          active = button.dataset.filter;
          apply();
        });
      }

      search.addEventListener("input", apply);
      search.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          search.value = "";
          apply();
        }
      });

      const howDialog = document.querySelector("#how-dialog");
      const howTrigger = document.querySelector("#how-trigger");
      if (howDialog && howTrigger) {
        const lockScroll = () => {
          document.documentElement.style.overflow = howDialog.open ? "hidden" : "";
        };
        const syncHash = (open) => {
          const url = new URL(location.href);
          if (open) url.hash = "how";
          else if (url.hash === "#how") url.hash = "";
          history.replaceState(null, "", url);
        };
        const openHow = () => {
          if (typeof howDialog.showModal === "function") howDialog.showModal();
          else howDialog.setAttribute("open", "");
          lockScroll();
        };
        howTrigger.addEventListener("click", () => {
          openHow();
          syncHash(true);
        });
        howDialog.querySelector(".how-close")?.addEventListener("click", () => howDialog.close());
        howDialog.addEventListener("click", (event) => {
          if (event.target === howDialog) howDialog.close();
        });
        howDialog.addEventListener("close", () => {
          lockScroll();
          syncHash(false);
        });
        if (location.hash === "#how") openHow();
      }

      apply();
    })();
  </script>
</body>
</html>
`;

  await writeFile(path.join(root, "index.html"), html, "utf8");
  await writeFile(
    path.join(root, "experiments.json"),
    JSON.stringify(
      experiments.map(({ displayDate, ...rest }) => rest),
      null,
      2,
    ) + "\n",
    "utf8",
  );

  console.log(`built index.html with ${count} experiment${count === 1 ? "" : "s"}`);
};

await build();
