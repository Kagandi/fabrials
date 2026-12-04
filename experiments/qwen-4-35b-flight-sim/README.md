# ✈️ PlaneSim

A tiny offline flight simulator built with three.js — no build step, no network needed.
Perfect for flights.

## Run it

```sh
npm start          # or: python3 -m http.server 8000
```

Then open **http://localhost:8000** in your browser.
(A local server is required — browsers block ES modules over `file://`.)

## Controls

| Key | Action |
| --- | --- |
| ↑ / ↓ | Pitch (nose up / down) |
| ← / → | Roll (ailerons — bank to turn) |
| W / S | Throttle up / down |
| Space | Airbrake (in air) / wheel brakes (on ground) |
| C | Toggle chase / cockpit camera |
| R | Reset to the runway |
| M | Toggle sound |
| H | Show / hide the help panel |

## How to fly

1. Hold **W** to spool up the throttle.
2. Once you're past ~110 kts, pull **↑** to rotate.
3. Bank gently with **← / →** to turn — lift does the work.
4. Fly through the 16 golden rings scattered over the island.
5. Come back down: reduce throttle, flare slightly, and touch down
   gently (under ~155 kts, wings level). Speeding or tipping = 💥.

The plane stalls below ~93 kts: the nose drops, so dive to build
airspeed and recover. Full aerobatics (loops!) are allowed.

## Tech notes

- Procedural island: seeded value-noise fBm heightmap with an radial
  island falloff, vertex-colored by height/slope (sand → grass → rock → snow).
- Runway site is auto-selected above water, and its heading is chosen to
  face the flattest approach corridor.
- Arcade flight model: thrust + quadratic drag + gravity + lift along the
  body-up axis; velocity coherence (scaled by lift support) makes the plane
  fly where it points, with coordinated turns from bank angle.
- Everything is generated at runtime — no external assets, works offline.