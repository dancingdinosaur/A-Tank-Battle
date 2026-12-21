# Tank Battle Arena

An HTML5 Canvas tank game with offline modes and online room-code duels.

## Launch

Open `index.html` in a desktop browser (double-click it, or use your browser's File → Open menu). Keep `index.html`, `style.css`, and `game.js` in the same folder. Battle Waves and Target Practice need no installation, server, internet connection, or build step. Online 1v1 needs the published website and an internet connection.

## Play

First-time visitors see a short starting tutorial. You can replay it from **How to play** on Home. The setup flow is **Home → Mode → Map → Tank → Play**: choose Battle Waves, Target Practice, or Online 1v1, select a map, choose your tank, then press Start. The top-left **Back** button returns to the previous screen. Gameplay, buffs, ammo regeneration, and timers pause in menus; starting again creates a fresh run.

The play screen contains the arena and a compact status display. Setup controls, sound settings, and instructions live in the menus and tutorial instead of above and below the battlefield.

- Move: WASD or arrow keys.
- Aim: move the mouse over the arena.
- Fire: hold left click or Space. You start with 10 rounds; each shot uses one unless the infinite-ammo effect is active. Ammo regenerates automatically at one round every second, with no stockpile cap, in both modes. At zero, firing waits for the next round. Restarting or switching modes resets ammo to 10; wave changes do not.
- Survive: destroy every red tank to clear a wave. Use the three-second break to reposition and collect crates.
- Restart: press **R** during play, or Play again after a battle. R restarts the current mode, including after game over.

Small health bars follow the player and each enemy above their tanks. Regular player tanks and standard enemies start with 100 HP; Scouts and Heavies have their own health totals. Each hit deals 15 damage, so seven unshielded hits destroy a standard tank. Earn 100 points per hit and 500 bonus points per cleared wave. Your health and score carry across waves; the run ends when your tank is destroyed. The arena is 1200 × 800 game pixels and scales to fit the window. Keyboard controls work while the arena is focused; click it to restore focus. Switching away clears held controls.

## Online 1v1

Open [the published game](https://dancingdinosaur.github.io/A-Tank-Battle/) on two computers or browser tabs.

1. Choose **Online 1v1 → Host a room**. Pick any preset or saved custom map, choose a tank, and press **Create room**.
2. Copy the six-character room code and send it to a friend.
3. Your friend chooses **Online 1v1 → Join a room**, enters the code, chooses a tank, and presses **Join room**. They automatically receive the host's map.
4. Both tanks spawn with a three-second countdown. Destroy your opponent to win.
5. After a completed fight, both players can choose **Rematch** (or press R) to start another round. **Back** leaves the room.

Each room has exactly two players. Players choose their own tank type. Duels use normal ammo, movement, damage, cover, and pickup rules; enemy AI and waves are disabled. The opponent appears in a red palette while your own tank appears blue. If a player leaves or loses their connection for about fifteen seconds, the round ends. Rooms expire after one hour. The room code is not an account login; anyone you give it to can occupy the second slot.

`online.js` renders both tanks from server-confirmed positions, using the same short 40 ms blend for your tank and your opponent. Local movement keys send controls but never simulate a different tank position on one screen. Shot visuals and hit particles still respond locally. Short clicks are latched so they are not lost between updates, and opponents are interpolated between received positions so delayed packets do not repeatedly make them overshoot and snap back. The server owns positions, damage, ammo, and room membership; clients cannot set their own health or teleport by sending coordinates. Snapshots update through short HTTP polling requests. Input changes use a bounded priority request lane, so they can reach the server while an older status poll is still waiting. Both tanks use the same 40 ms animation smoothing rather than separate movement timelines. Touching a pickup requests prompt confirmation; the crate dims while confirmation is pending, then confirmed collection produces particles, sound, and a short status message. Health and buffs remain server-confirmed. Unchanged maps are omitted from routine snapshots and browser preflight checks are cached. Bullets stop when they touch a visible tank, with immediate hit particles and a flash. Health and shield bars always show server-confirmed values; a rejected visual hit cannot make a health bar drop and then appear to regenerate. Event IDs prevent a second hit animation when damage is confirmed. Only health pickups restore health during a round; a new round resets health. Server-confirmed health decides deaths and winners. Network latency can still delay final hit confirmation, while impact feedback remains immediate. Movement waits for a confirmed update, so internet latency is still visible. Both tank views reach the exact confirmed position after each short blend; there are no locally predicted movement corrections. Consumed bullets are remembered for the round and cannot reappear in late updates. Tank positions hold at the latest confirmed state if the connection stalls. Battle Waves and Target Practice never call this server.

The room service is hosted with Sites at `https://tank-battle-arena-duel.browncondor1.chatgpt.site`. GitHub Pages continues hosting the game files. Browser CORS access is configured for `https://dancingdinosaur.github.io`; offline file copies still play the offline modes.

## Choose your tank

After choosing a map, select a **Regular**, **Scout**, or **Heavy** card, then press **Start battle** or **Start practice**. Selection alone does not start the game. Restart, new waves, and mode switches keep your selection; refreshing the page defaults to Regular. Player tanks mirror the enemy light/dark palettes in blue: medium blue Regular, light blue Scout, and dark blue Heavy, with the same role markings.

| Player tank | Health | Speed | Time between shots |
| --- | --- | --- | --- |
| Regular | 100 HP | 225 px/s | 0.28 seconds |
| Scout | 60 HP | 315 px/s | 0.28 seconds |
| Heavy | 180 HP | 146.25 px/s | 0.35 seconds |

All choices start with 10 ammo, regenerate one round per second, and deal 15 damage per hit. Healing and health bars use the chosen tank's maximum health. Tank selection is disabled while editing a map.

## Build your own map

The map selection screen offers **Original Arena**, **Crossfire**, **Outposts**, **Open Field**, and **five Custom Map slots**, each with a preview. Each slot unlocks for play after a valid map is saved. Your previously saved map is preserved as Custom Map 1.

Click **Build your own map** on map selection to edit the battlefield before starting a run. Choose **Place wall** or **Erase wall**, then click or drag across the 80-pixel grid. Erasing an original obstacle removes the whole obstacle. The blue player-start area is protected.

- **Clear map** starts an empty arena; **Original map** restores the original obstacles in the editor.
- **Save & choose tank** validates the layout, saves it to the chosen **Save to** slot in this browser, and continues to tank selection. Each slot has its own **Create map / Edit map** button. Saving replaces only the selected slot; other slots stay intact. Leave wide, connected paths and enough open space for enemies to spawn safely. If a layout cannot be played, the editor explains what to fix.
- **Cancel** or **Back** discards unsaved edits and returns to map selection.
- Your saved map is available next time in the same browser. Choose any saved **Custom Map** slot to reuse it, or select another arena. Restart and new waves keep the map used by the current run.

Maps are saved locally with `localStorage`, not to GitHub. If browser storage is blocked or cleared, the map cannot persist; the game displays a message if saving is unavailable. The layout still works for the current session.

## Target practice and sound

Choose **Target Practice** on the Home screen for a 60-second aim session. Five moving bullseyes bounce off walls and arena edges. Each hit earns 100 points and replaces the target. The HUD shows hits, shots fired, accuracy, and time remaining; the final screen shows your results. You can move and shoot with the same controls, and targets never attack. There are no waves or pickups during practice.

Use **Back** through tank and map selection to reach Home, then choose **Battle Waves** to return to survival mode. Switching modes starts a fresh run; Restart and Play again restart the current mode.

Arcade sound effects are generated locally with the browser's Web Audio API, with no downloaded assets. Click or press a key to enable audio, and use **Sound: On/Off** to mute or unmute. Sound covers shots, impacts, explosions, pickups, wave transitions, and round endings. If audio is unavailable, the game still runs silently.

## Waves and pickups

- Wave 1 introduces Standard tanks, wave 2 Scouts, wave 3 Heavies, and wave 4 Turrets. Wave 3 has only a Heavy; wave 4 has only a Turret. Neither wave includes Standard tanks or Scouts. Waves 5–6 have three enemies, and 7 onward have one of each type. Base movement speed and firing rate scale with waves up to caps; each type applies its own multiplier.

| Enemy | Health | Movement | Firing interval | Appearance |
| --- | --- | --- | --- | --- |
| Standard | 100 | Normal | Normal | Red tank |
| Scout | 60 | 40% faster | Normal | Peach tank with a chevron |
| Heavy | 180 | 35% slower | 25% longer | Dark red tank with pale armor plates |
| Turret | 120 | Stationary | 20% shorter | Round, bolted base |

All bullets still deal 15 damage. Scouts take four unshielded hits, Heavies twelve, and Turrets eight. Moving enemies still choose the closer player or pickup. Turrets aim and fire but cannot pursue pickups; they can collect a crate if it touches their base. Healing caps at each tank's own maximum, and health bars show the proportion remaining.

- Drive over a green **[+]** crate to restore 30 HP, capped at the collecting tank's maximum health.
- Drive over a cyan **[S]** crate for 45 shield points: enough to absorb three full hits. A cyan ring shows an active shield. A small cyan bar and remaining shield points appear beside the tank’s health bar, shrinking with damage and disappearing when depleted.
- Drive over a gold **[∞]** crate for eight seconds of infinite ammo. Shots cost no ammo during the effect, even at zero stored rounds. Normal firing speed stays the same, and your stockpile keeps regenerating.
- Shield and infinite-ammo pickups refill their effects instead of stacking. The HUD shows remaining shield points and infinite-ammo time.
- A random crate appears every eighteen seconds. Wave changes do not create extra drops or reset the timer. Crates expire after twenty seconds; up to three can be present.
- Enemies can still collect all three crate types. They already have unlimited ammo, so the infinite-ammo crate does not change their firing behavior.
- Enemies give you and crates equal priority, driving toward whichever is closest by straight-line distance and routing around walls. They still aim and fire at you while seeking a crate. Collected or expired crates trigger a new target choice.
- Cyan rings show shields on either team; a gold ∞ above a tank shows the infinite-ammo effect.
- Restart resets the wave, score, health, pickups, and buffs.

## Learn the code

- `index.html` provides the canvas, score and status displays, and restart/game-over controls.
- `style.css` supplies the dark arcade theme and responsive layout.
- `game.js`: `frame()` runs the animation loop; `update()` advances gameplay using elapsed time; `moveTank()` handles movement and collisions; `enemyDirection()` searches for a route around obstacles; `shoot()` creates bullets; `draw()` renders the battlefield; `drawTankStatus()` draws the small health bars above tanks; `restart()` resets the run.

Try changing movement speeds, fire cooldowns, or the `walls` array to see how they affect the battle.

The new wave and pickup functions keep each job small:

- `startWave()` creates safely spaced enemies and adjusts difficulty.
- `spawnPosition()` finds open positions away from the player and other objects.
- `spawnPickup()` places a crate; `collectPickup()` applies its effect to the tank that touches it.
- `chooseEnemyTarget()` compares distances to you and each crate; `enemyDirection()` finds a route to the chosen target.
- `update()` counts down buffs, checks collection, absorbs damage with shields, and starts the next wave after a short break.

Practice uses `makePracticeTarget()` to create moving bullseyes and `updatePractice()` to move them, check hits, and track the timer. `updatePlayerMovement()` shares controls across both modes. `unlockAudio()` enables the browser audio engine after input; `playSound()` schedules short tones and disconnects them when finished.

A next improvement could add more varied explosion animations.

`regenerateAmmo()` tracks the one-second refill timer; `shoot()` spends a round only when a player shot is actually fired. Enemies keep their existing unlimited ammo.

Map editing uses `paintMap()` for grid walls, `validateMap()` for spawn space and connected paths, and `loadSavedMap()` for local persistence. Validation, enemy navigation, and spawning share a fine 20-pixel grid so one-tile-wide (80-pixel) corridors remain usable. The `editing` flag pauses gameplay and prevents shooting or restarting while you build.

`ENEMY_TYPES` stores each enemy role’s stats. `enemyTypesForWave()` picks the wave lineup, and `makeEnemy()` applies the role and wave difficulty. All roles share bullet collision, shields, and damage handling.

`makePlayer()` applies the selected tank role with a blue role palette and player controls. `choosePlayerTank()` updates the selection; `startGame()` creates the run after setup.

`navigateTo()`, `renderScreen()`, and `goBack()` manage screen history and clear held input. `renderMapPreviews()` draws arena thumbnails, and `renderTankPreviews()` uses the same drawing code as the game. Tutorial completion is remembered with a separate browser storage key.

## Multiplayer server development

Server source lives in `multiplayer/worker/`. `simulation.mjs` contains duel physics and rules; `index.mjs` implements create/join/sync/leave/rematch endpoints. D1 stores rooms with optimistic version checks to handle simultaneous requests safely. Room session tokens are returned only to their player and sent in the `X-Room-Token` header. The SQL schema is in `multiplayer/drizzle/`.

With Node.js 22.13 or later, run:

```sh
node multiplayer/tests/server.test.mjs
node multiplayer/tests/client.test.mjs
node multiplayer/tests/prediction.test.mjs
```

The server tests use Node's built-in SQLite module, without npm dependencies. The client tests run two isolated browser-like JavaScript contexts against the real server handlers and SQLite. These tests cover synchronization, position consistency between both player roles, delayed snapshots, collision boundaries, short-click delivery, and state handling; they do not replace visual browser QA.

To package the Worker, run `node build.mjs` from `multiplayer/`. Deployment uses the Sites source workflow and the tracked `.openai/hosting.json`; D1 migrations are applied during publication. Updating GitHub Pages alone does not deploy server changes.

### Invisibility ability
Press **1** during a match to cloak for **10 seconds**. The ability starts ready and recharges **75 seconds after activation**. Your own tank stays faintly visible; opponents cannot see its body or bars. CPU enemies stop tracking and firing at you while cloaked. You can still fire, collect items, and take damage. Restarting starts a fresh cooldown.

### Bombing runs
Battle Waves and Online 1v1 bomb 15 distinct random 80×80 tiles every 30 seconds. At 27 seconds, faint red squares and red **!** marks give you 3 seconds to escape the first strike. Each strike deals 30 damage if your tank's center is in a marked tile; shields absorb damage first, and cloaking does not protect you. Each 80×80 wall-tile section tracks its own hits, shows cracks after hits, and disappears on its third hit. A strike removes only the marked section of a long wall; adjoining wall tiles remain intact. Walls return on Restart or Rematch; saved maps remain intact. Timers pause in offline menus, and Target Practice has no bombs. The server controls online warnings, damage, and wall destruction for both players.
