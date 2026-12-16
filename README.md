# Workout Program

A simple, mobile-friendly workout planner and tracker. It runs in the browser with no installation, build step, or account.

## Features

- **Training plans:** four ready-made plans (Beginner Full Body, Push/Pull/Legs, Upper/Lower, Home Bodyweight). You can also create, edit, and duplicate your own.
- **Workout logging:** enter weight and reps for each set and tick each set when it's done. The app fills in the weight you used last time, and you can add or remove sets and exercises during a workout.
- **Rest timer:** starts automatically when you tick a set. You can add 15 seconds or skip it.
- **Rotation:** after each workout the plan moves to the next day automatically.
- **History:** every finished workout with its duration, set count, and total volume.
- **Progress:** workout counts, total weight lifted, and a trend chart for each exercise (estimated one-rep max, or best reps for bodyweight moves).
- **Settings:** kg/lb units, rest duration, and JSON backup export/import.

## Running it

Open `index.html` in any modern browser, or host the folder on GitHub Pages or any static host.

Your data is stored only in the browser's `localStorage`. Use **Settings → Export backup** to move it to another device.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Page shell and bottom navigation |
| `styles.css` | Dark, mobile-first styling |
| `app.js` | All app logic: plans, logging, timer, history, charts |
