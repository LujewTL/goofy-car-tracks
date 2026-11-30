# Track Party (prototype)

Party racing game: each player builds a section of track on a blank canvas (max 8 pieces + 3 obstacles) and submits it; nobody sees the others' sections. When all 4 are in, the sections are joined into one long wacky track and everyone races it. This prototype is local: you build all 4 sections yourself (the 4 player tabs).

## Run

```sh
node server.mjs          # http://127.0.0.1:5180
```

Libraries (three.js 0.170, Rapier 0.14) load from jsDelivr; no install or build.

## Flow

Pick a player tab → build (pieces + obstacles) → TEST MY SECTION (optional) → SUBMIT SECTION (locks and hides it) → when all 4 are submitted, START RACE. After the race, ESC = next round (all sections unlock).

## Files

- `src/tiles.js`: the tile generator. Every piece = SHAPE (straight, slight turn 30°, 90° turn, U-turn) × PROFILE (flat road, ramp up/down, bridge, quarter pipe, half pipe). Built in its own frame (entry at origin, driving +z), placed by a pose {x, y, z, th}.
- `src/track.js`: `assembleSolo` = one player's section from a start pad at the origin (the editor); `assemble` joins the 4 sections for the race (connector pieces are added only where one would run into another). Overlap checks, meshes, gates, Rapier colliders, `placeObstacles`.
- `src/obstacles.js`: 7 obstacles (barrier, bumper, spinner, moving wall, boost pad, oil slick, launch pad): meshes, animation, race behaviour (`ObstacleSim`). Stored in their piece's frame so they move with the section.
- `src/car.js`: arcade car that never flips. The body never rotates; the car keeps its own orientation, follows the surface (drives up pipe walls), launches straight up off pipe lips and lands back in, hugs the road over crests, rights itself in the air. Tuning numbers in `CAR`.
- `src/main.js`: editor UI, submit flow, driving, HUD, chase camera, anti soft-lock respawn (falling off the same piece twice puts you on the next piece), self tests.

## Controls

↑/W gas · ↓/S brake, reverse · ←→/A D steer · Space handbrake (slide) · A/D also steer a little in the air · R respawn · Esc back to the editor.

## Self tests (headless browser, `--dump-dom`)

- `/?autotest=1&seed=N[&obs=1][&maxt=S]`: random track N (+ random obstacles), a centre-line bot that brakes for bends drives it; result in `<pre id="result">`. Seeds 1-10 with obstacles all finish (2026-11-29).
- `/?autotest=1&pipe=1&steer=0.15..1.2`: swerve into a half-pipe wall at speed; checks the climb, lip launch and landing (all finish, never upside down).
- `/?autotest=1&obtest=<type>[&ox=X]`: drive straight through one obstacle.
- `/?demo=1`: a sample section with obstacles in the editor (not saved).

## Next steps

1. Online lobby: 4 players build at the same time with a timer, then race; other cars as ghosts (no car collisions for now).
2. Rounds: 5 rounds, each round add or change 5 pieces + 1 obstacle on a random section; points by finishing place.
3. Feel pass with real play, art, sound.
