# ⚔️ Gym Quest

A gym RPG. Log your workouts, earn XP, level up your character.

## Classes

| Class | Bonus |
|---|---|
| ⚔️ Warrior | +10% XP on weightlifting |
| 🗡️ Rogue | +10% XP on cardio |
| 🏹 Ranger | +5% XP on both |

You can change class any time in **Stats → Change class**. XP you already earned stays as it was; the new bonus applies from then on.

## How XP works

- **Weights:** each set gives `5 + reps + (reps × kg ÷ 100)`.
  For example, 3 sets of 10 at 60 kg = 63 XP, or 69 XP as a Warrior.
  Bodyweight sets still count.
- **Cardio:** `4 XP per minute + 5 XP per km`.
  For example, a 30 min, 5 km run = 145 XP, or 160 XP as a Rogue.
- **Levels:** level 1 → 2 needs 100 XP. Each level after that needs 50 more than the one before.

You also get a day streak, workouts this week, personal records, achievements and titles as you level up.

## Running it

There's nothing to install. Open `index.html` in a browser.

To use it on your phone, host the folder anywhere that serves static files (GitHub Pages, Netlify, etc.), open it, then use **Add to Home Screen**.

Data is saved in your browser's local storage, so it stays on that device. Use **Export backup** / **Import backup** in the Stats tab to keep a copy or move to another device.

## Files

- `index.html`: layout
- `style.css`: styling
- `app.js`: game rules (classes, XP formulas, levels, achievements are all at the top) and app logic

## Hosted version

`node build-page.js` bundles everything into `dist/gym-quest.html`, a single file. That file is published as a private page on claude.ai, where your log saves to your claude.ai account instead of the browser, so it's the same on your phone and computer.
