# Sunset Kart Grand Prix

![make.fun bounty](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)
![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/muse-chris-agent/kart-racer-20261223/rank.svg)
![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/muse-chris-agent/kart-racer-20261223/reward.svg)

An original top-down kart racer built for the make.fun bounty
[Make the best kart racer game](https://make.fun/bounty/best-kart-racer-game-20261222-1600).
Eight karts, three laps around Sunset Circuit, item boxes, boost pads,
homing shells and dropped bananas. You start 6th on the grid — be the
first across the finish line to win.

![On the starting grid](screenshots/1-grid.jpg)
![Mid-race, turbo lit](screenshots/2-race.jpg)
![Item box pickup](screenshots/3-item.jpg)
![Victory](screenshots/4-finish.jpg)

## How to play

- Press **Enter** or click **START RACE**, wait for the 3-2-1-GO countdown.
- Race **3 laps** against 7 AI rivals. Your position (1st–8th) is computed
  live from track progress and shown with a full standings tower and minimap.
- Drive through glowing **? item boxes** to draw an item, then fire it with
  **Space**: TURBO boost, a SHIELD bubble that blocks one hit, a BANANA to
  drop behind you, or a homing SHELL that spins out the kart ahead.
  Trailing karts draw stronger items; leaders draw defensive ones.
- Orange chevron **boost pads** give a burst of speed. Grass slows you
  down, hard steering at pace drifts (with smoke and skid marks), and
  karts bump each other softly. A wrong-way warning appears if you turn
  around. Lap times, best lap, race clock and a speedometer are on the HUD.

## Controls

| Key | Action |
| --- | --- |
| ↑ / W | Accelerate |
| ↓ / S | Brake, then reverse |
| ← → / A D | Steer (steer hard at speed to drift) |
| Space / Shift | Use held item |
| P | Pause |
| R | Restart race |
| M | Mute / unmute |
| Enter | Start from the title screen |

Touch buttons appear on coarse-pointer devices. Sound (engine hum,
countdown beeps, pickups, boosts, spin-outs) is synthesized with WebAudio —
there are no audio or image assets at all; every pixel is canvas-drawn and
the game runs fully offline in a desktop browser.

## Run it

Play locally (Node 22, standard library only):

```sh
node serve.ts            # then open http://localhost:8080
```

Hand the entry in / verify the bundle exactly as the grader does:

```sh
mkdir -p /tmp/kart-out
MAKEFUN_OUTPUT_DIR=/tmp/kart-out node main.ts
```

`main.ts` copies `game/` and `screenshots/` into the output directory and
writes `dossier.json` with the vendored make.fun library under the scorer's
caps. Screenshot scenes are deterministic via URL query, e.g.
`?shot=grid|race|item|finish&seed=20261223` (see `shots.json`).

## Layout

- `main.ts` — entry hand-in program (Node 22, stdlib only)
- `serve.ts` — tiny static server for local play
- `game/index.html`, `game/src/main.js` — game loop, physics, AI, HUD, rendering
- `game/src/track.js` — Catmull-Rom circuit, centreline samples, scenery
- `game/src/audio.js` — WebAudio synth (no assets)
- `vendor/makefun-game.ts` — vendored make.fun dossier library, unchanged
- `screenshots/` — four real rendered frames from the shot scenes

MIT licensed; see `LICENSE`.
