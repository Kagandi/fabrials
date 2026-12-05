# 3D Dino Run

A simple 3D take on the Chrome dino game, built with three.js (vendored at
`../../assets/vendor/three.module.js` via an import map, so it runs fully
offline).

## Play

Open `index.html` in a browser (or via the site's dev server).

- **Space / ↑ / W / tap** — start, jump
- **↓ / S** — duck (while airborne: dive down fast)

Dodge cacti, then pterodactyls after 250 points. Speed ramps up over time;
your high score is stored in `localStorage`.

## Notes

- Tagged `cloud-run` (also `one-shot`, `three.js`, `qwen-4-35b`).
- **Took 5:40** (5 min 40 sec); recorded as `"duration": "5:40"` in `meta.json`.

## Files

- `index.html` — the whole game (scene, dino, obstacles, UI, logic)
- `meta.json` — experiment metadata for the site build