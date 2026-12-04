# Template

Copy this folder to `experiments/<your-slug>/`, rename it, and edit `meta.json`.

- `slug` is the folder name, used as the link.
- `url` is optional; leave it empty to link to `experiments/<slug>/`.
  Set it to a full URL for experiments hosted elsewhere.
- `date` drives sorting (newest first).
- `draft: true` keeps it out of the build.
- Folders starting with `_` or `.` are ignored by the build.

Then run `node scripts/build.mjs` (or just push; the GitHub Action does it).
