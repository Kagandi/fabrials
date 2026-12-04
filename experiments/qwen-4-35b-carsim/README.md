# 🏎️ carsim

A tiny, fully-offline 3D car simulator built on [three.js](https://threejs.org).
Perfect for planes.

## Run it

```sh
node server.js        # or: npm start
```

Then open **http://localhost:8080**. No internet required — three.js is served
locally from `node_modules`.

## Controls

| Key | Action |
| --- | --- |
| `W` / `↑` | accelerate |
| `S` / `↓` | brake / reverse |
| `A` `D` / `←` `→` | steer |
| `SPACE` | handbrake (initiate drift) |
| `R` | reset to start line |
| `M` | toggle synthesized engine sound |

## What's in here

- **Procedural circuit** — a closed Catmull-Rom spline (~920 m) with road,
  edge lines, lane dashes, guard posts, and a checkered start/finish line.
- **Arcade physics** — bicycle-model yaw, forward/lateral velocity split,
  speed-sensitive steering, handbrake drifting, and grass that slows you down.
- **Lap timer** — current / last / best lap, validated by a halfway checkpoint.
- **Juice** — skid marks, body lean, brake lights, speed-sensitive chase cam
  and FOV, WebAudio engine hum (no audio files).
- **Headless tests** — physics and track-generation math run in plain Node:

```sh
npm test
```

## Layout

```
index.html      HUD + import map (three.js from node_modules)
server.js       zero-dependency static server
src/main.js     renderer, input, fixed-step loop, chase cam, lap timing
src/car.js      car model + physics
src/track.js    circuit generation, road meshes, crossing detection
src/world.js    sky, lights, ground, trees, posts, mountains
src/fx.js       pooled skid marks
src/hud.js      DOM HUD bindings
src/audio.js    WebAudio engine synth
test/           headless smoke tests
```