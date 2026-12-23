<img src="assets/icon.svg" width="64" height="64" alt="">

# fabrials

A small site for experiments — LLM prompts turned into games, generative
interfaces, and whatever comes next. Built for GitHub Pages:
<https://kagandi.github.io/fabrials/>

## How it works

The main page is **generated**, not hand-edited. Each experiment lives in its
own folder with a `meta.json` next to it:

```
experiments/
  my-game/
    meta.json
    index.html
    cover.png      # 16:9 preview capture
scripts/
  build.mjs        # scans experiments/, writes index.html + experiments.json
site.json          # title, tagline, description
```

`node scripts/build.mjs` reads every `experiments/*/meta.json` (skipping folders
that start with `_` or `.`), sorts by date, and writes the root `index.html`.
The GitHub Action in `.github/workflows/pages.yml` runs that on every push to
`main` and deploys the result.

The generated page includes tag filters, a small client-side search over
titles, descriptions, prompts, and tags, and a **how to recreate** button that
opens the `#how` dialog with the short Harbor + microharness recipe for running
a prompt.

## Visual system

The index uses an "obsidian & gemstones" schematic theme:

- Deep slate background (`#0d1015`) with a faint 24px grid.
- Panels at `#141820`, hairline borders, and `+` crosshairs on card corners.
- Gemstone dots by type: games are amethyst (`#a78bfa`), visuals/interfaces are
  emerald (`#34d399`), and utilities/models/tools are amber (`#f59e0b`).
- Space Grotesk for headings/body and JetBrains Mono for dates, tags, prompts,
  and UI labels. Both are vendored in `assets/fonts/` so the page needs no font
  CDN.
- Every card shows a 16:9 cover, the original prompt in a terminal-style block,
  and its tags. Descriptions clamp to two lines so the prompt blocks line up
  across each row.

## Shared assets

Experiments that `import ... from "three"` resolve it through an import map to
`assets/vendor/three.module.js` (vendored three.js r187), so they work on Pages
with no `node_modules` install and no CDN. See `assets/vendor/README.md`.

The build also checks every local `src`/`href` and relative JS import, and warns
about missing files — a missing `node_modules/...` target shows up immediately
instead of as a blank game on the live site.

## Adding an experiment (isolated, via Harbor)

New experiments are generated inside an isolated Harbor task — a throwaway
container containing only the prompt and the libraries the run may use (e.g.
the pinned three.js from `assets/vendor/`), never the repo or previous
experiments, so runs cannot copy a sibling experiment's solution. The
default agent is **MicroHarness** (`muse-ember-1.1`, see `harbor/job.yaml`).

**How to run** — one command does generate → run → keep the result:

```sh
python3 harbor/run_experiment.py --slug muse-ember-dino-3d \
    --prompt-from experiments/qwen4-35b-dino-splash/meta.json \
    --title "Dino Dash 3D" --tag three.js
```

That generates `harbor/runs/<slug>/`, runs it with `harbor/job.yaml`, and on
a passing verdict installs the game into `experiments/<slug>/` — outside
Harbor, served by this site like every other experiment — then rebuilds the
index. A failing trial is not installed; it stays under `jobs/` for
inspection (`--install-anyway` overrides, `--dry-run` prints the commands).

Step by step, if you want control:

```sh
python3 harbor/make_task.py --slug muse-ember-dino-3d --lib three \
    --prompt-from experiments/qwen4-35b-dino-splash/meta.json   # or --prompt "..."
harbor run -c harbor/job.yaml --path harbor/runs/muse-ember-dino-3d
python3 harbor/install_artifact.py --trial-dir jobs/<job>/<trial> \
    --task-dir harbor/runs/muse-ember-dino-3d --title "Dino Dash 3D" --tag three.js
```

The installer also records the trial's token usage and duration into the
experiment's `meta.json` (`token_usage` / `duration`, read from the Harbor
trial result — input/cached/output tokens and agent wall-clock), which is
what the token-usage bars on the cards display. Capture a 16:9 `cover.png`
into the experiment folder afterwards, then `node scripts/build.mjs`.
Full details, isolation guarantees, and the output contract:
[`harbor/README.md`](harbor/README.md).

Handmade experiments still work the old way:

1. Copy `experiments/_template/` to `experiments/<slug>/` (the folder name is
   the URL, e.g. `experiments/word-game/` → `/word-game/`).
2. Put your files there (`index.html` for a game, images, etc.).
3. Add a `cover.png` preview. Use a 16:9 capture, ideally 800×450 or 1200×675.
   The build warns if it is missing and falls back to a generated geometric
   pattern, so a missing cover is visible in the build output rather than
   silently shipping an empty card.
4. Edit `meta.json`:

   ```json
   {
     "title": "Word game",
     "description": "A prompt that turns a word list into a playable game.",
     "prompt": "i'm on a plane with no wifi and bored. can you build me a word game?",
     "date": "2026-12-04",
     "type": "game",
     "tags": ["one-shot", "llm", "prompt"],
     "url": "",
     "thumbnail": "cover.png",
     "draft": false
   }
   ```

   - `prompt` — the original instruction given to the model. It is shown in the
     card's terminal-style prompt block.
   - `url` — leave empty to link to the folder; set a full URL if it is hosted
     elsewhere.
   - `thumbnail` — path relative to the experiment folder. Defaults to
     `cover.png` when omitted.
   - `type` — drives the gemstone color (`game`, `visual`, `interface`,
     `utility`, `model`, or `tool`).
   - `badge` — optional short label for the cover's bottom-right corner, such as
     `"3D"`. Leave it out for 2D or non-visual experiments; no badge is rendered
     by default.
   - `draft: true` — keep it out of the build while you work on it.
5. Run `node scripts/build.mjs` locally to preview, then commit and push.
   The workflow rebuilds and deploys.

To capture a cover, run the game through the local server (see below), wait for
the scene you want, and take a 16:9 screenshot. The build only checks that the
file exists; it does not resize images.

If you forget to run the script locally, the deployed site is still correct —
the action always builds from the metadata.

## Local preview

```sh
node scripts/build.mjs
python3 -m http.server 8000
# open http://localhost:8000
```

## One-time GitHub setup

In the repository: **Settings → Pages → Build and deployment → Source** =
**GitHub Actions**. Then push to `main`.

Created in [T3 Code](https://t3.codes).
