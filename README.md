# Tank Battle Arena

A local, dependency-free HTML5 Canvas tank survival game.

## Launch

Open `index.html` in a desktop browser (double-click it, or use your browser's File → Open menu). Keep `index.html`, `style.css`, and `game.js` in the same folder. No installation, server, internet connection, or build step is needed.

## Play

- Move: WASD or arrow keys.
- Aim: move the mouse over the arena.
- Fire: hold left click or Space. You start with 10 rounds; each shot uses one unless the infinite-ammo effect is active. Ammo regenerates automatically at one round every second, with no stockpile cap, in both modes. At zero, firing waits for the next round. Restarting or switching modes resets ammo to 10; wave changes do not.
- Survive: destroy every red tank to clear a wave. Use the three-second break to reposition and collect crates.
- Restart: click Restart at any time, or Play again after a battle.

Each tank starts with 100 HP. Each hit deals 15 damage, so seven unshielded hits destroy a tank. Earn 100 points per hit and 500 bonus points per cleared wave. Your health and score carry across waves; the run ends when your tank is destroyed. The arena is 1200 × 800 game pixels and scales to fit the window. Keyboard controls work while the arena is focused; click it to restore focus. Switching away clears held controls.

## Target practice and sound

Click **Target practice** above the arena for a 60-second aim session. Five moving bullseyes bounce off walls and arena edges. Each hit earns 100 points and replaces the target. The HUD shows hits, shots fired, accuracy, and time remaining; the final screen shows your results. You can move and shoot with the same controls, and targets never attack. There are no waves or pickups during practice.

Click **Battle waves** to return to survival mode. Switching modes starts a fresh run; Restart and Play again restart the current mode.

Arcade sound effects are generated locally with the browser's Web Audio API, with no downloaded assets. Click or press a key to enable audio, and use **Sound: On/Off** to mute or unmute. Sound covers shots, impacts, explosions, pickups, wave transitions, and round endings. If audio is unavailable, the game still runs silently.

## Waves and pickups

- Waves 1–2 have one enemy, 3–4 have two, 5–6 have three, and 7 onward have four. Enemies move and fire faster as waves increase, with caps to keep the game playable.
- Drive over a green **[+]** crate to restore 30 HP, capped at 100.
- Drive over a cyan **[S]** crate for 45 shield points: enough to absorb three full hits. A cyan ring shows an active shield.
- Drive over a gold **[∞]** crate for eight seconds of infinite ammo. Shots cost no ammo during the effect, even at zero stored rounds. Normal firing speed stays the same, and your stockpile keeps regenerating.
- Shield and infinite-ammo pickups refill their effects instead of stacking. The HUD shows remaining shield points and infinite-ammo time.
- A random crate appears every eighteen seconds. Wave changes do not create extra drops or reset the timer. Crates expire after twenty seconds; up to three can be present.
- Enemies can still collect all three crate types. They already have unlimited ammo, so the infinite-ammo crate does not change their firing behavior.
- Enemies give you and crates equal priority, driving toward whichever is closest by straight-line distance and routing around walls. They still aim and fire at you while seeking a crate. Collected or expired crates trigger a new target choice.
- Cyan rings show shields on either team; a gold ∞ above a tank shows the infinite-ammo effect.
- Restart resets the wave, score, health, pickups, and buffs.

## Learn the code

- `index.html` provides the canvas, health displays, and restart/game-over controls.
- `style.css` supplies the dark arcade theme and responsive layout.
- `game.js`: `frame()` runs the animation loop; `update()` advances gameplay using elapsed time; `moveTank()` handles movement and collisions; `enemyDirection()` searches for a route around obstacles; `shoot()` creates bullets; `draw()` renders the battlefield; `restart()` resets the run.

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
