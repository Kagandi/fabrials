# Flight Sim 2

A tiny arcade flight sim built for a passenger with no wifi. Everything lives
in `index.html`; three.js is resolved through an import map to the repo's
vendored copy (`assets/vendor/three.module.js`), so there is no build step,
no CDN, and nothing to install — it works with the network fully off.

## Run it

From the repo root:

```sh
python3 -m http.server 8000
# open http://localhost:8000/experiments/qwen-4-35b-flight-sim-2/
```

(A plain `file://` open won't work — browsers block ES module imports from
disk. Any static server does the job.)

## Play

- **↑ / ↓** — nose up / nose down
- **← / →** — roll and turn (banking turns the plane)
- **W / S** — throttle up / down
- **Space** — wheel brakes
- **C** — chase / cockpit camera, **P** — pause, **M** — mute, **R** — restart

Take off from the airfield and fly through the 12 rings in order — the golden
ring with the light beam is your next target. Finishing a lap times you, and
your best lap is saved in `localStorage`. Landing hard (or into a hill) ends
the flight.

## Notes

- Flight model is arcade-simple: thrust vs drag, bank-to-turn, and a stall
  that drops the nose when you're too slow.
- Terrain, trees, clouds, and the plane are all procedural (noise + primitive
  geometry); all sound is synthesized with WebAudio. No assets, no network.