# CarSim — three.js arcade car

A self-contained 3D arcade driving sim (offline-friendly, no CDN).

## Run

```sh
npm run serve        # python3 -m http.server 8080
# then open http://localhost:8080
```

(or any static file server — the page uses ES modules + an importmap, so it needs a server, not `file://`)

## Controls

| Key | Action |
| --- | --- |
| W / ↑ | throttle |
| S / ↓ | brake / reverse |
| A / D / ← / → | steer |
| Space | handbrake |
| R | reset to start line |
| C | toggle chase / top-down camera |

## Notes

- Circular track with curbs, cones, trees, checkered start line
- Arcade physics: speed-dependent steering, body roll, wheel spin, soft track bounds
- three.js is vendored in `node_modules` (installed offline from the npm cache)
