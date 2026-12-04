<img src="assets/icon.svg" width="64" height="64" alt="">

# fabrials

A small site for experiments — LLM prompts turned into games, generative
interfaces, and whatever comes next. Published with GitHub Pages:
<https://kagandi.github.io/fabrials/>

## How it works

The main page is **generated**, not hand-edited. Each experiment lives in its
own folder with a `meta.json` next to it:

```
experiments/
  my-game/
    meta.json
    index.html
scripts/
  build.mjs        # scans experiments/, writes index.html + experiments.json
site.json          # title, tagline, description
```

`node scripts/build.mjs` reads every `experiments/*/meta.json` (skipping folders
that start with `_` or `.`), sorts by date, and writes the root `index.html`.
The GitHub Action in `.github/workflows/pages.yml` runs that on every push to
`main` and deploys the result.

## Shared assets

Experiments that `import ... from "three"` resolve it through an import map to
`assets/vendor/three.module.js` (vendored three.js r187), so they work on Pages
with no `node_modules` install and no CDN. See `assets/vendor/README.md`.

The build also checks every local `src`/`href` and relative JS import, and warns
about missing files — a missing `node_modules/...` target shows up immediately
instead of as a blank game on the live site.

## Adding an experiment

1. Copy `experiments/_template/` to `experiments/<slug>/` (the folder name is
   the URL, e.g. `experiments/word-game/` → `/word-game/`).
2. Put your files there (`index.html` for a game, images, etc.).
3. Edit `meta.json`:

   ```json
   {
     "title": "Word game",
     "description": "A prompt that turns a word list into a playable game.",
     "prompt": "i'm on a plane with no wifi and bored. can you build me a word game?",
     "date": "2026-12-04",
     "type": "game",
     "tags": ["llm", "prompt"],
     "url": "",
     "thumbnail": "cover.png",
     "draft": false
   }
   ```

   - `prompt` — the prompt you gave the model to make it (kept for posterity;
     not shown on the site).
   - `url` — leave empty to link to the folder; set a full URL if it is hosted
     elsewhere.
   - `thumbnail` — optional path relative to the experiment folder.
   - `draft: true` — keep it out of the build while you work on it.
4. Run `node scripts/build.mjs` locally to preview, then commit and push.
   The workflow rebuilds and deploys.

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
