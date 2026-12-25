import { createClient } from '@supabase/supabase-js';

'use strict';

/* ---------- Helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const uid = () => Math.random().toString(36).slice(2, 10);
const clone = (o) => JSON.parse(JSON.stringify(o));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};
const fmtTime = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const fmtDate = (ts) => new Date(ts).toLocaleDateString(undefined, {
  weekday: 'short', month: 'short', day: 'numeric',
});
// Local calendar day (not UTC), so late-night entries land on the right date.
const dayKey = (date = new Date()) => {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const shiftDay = (key, days) => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + days);
  return dayKey(d);
};
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const isCindyName = (name) => /cindy/i.test(name);
const fmtNum = (n) => Math.round(n).toLocaleString();
const fmtMacro = (n) => Number(n).toFixed(1).replace(/\.0$/, '');
const convertWeight = (weight, from, to) => (
  from === to ? num(weight) : from === 'lb' ? num(weight) / 2.20462 : num(weight) * 2.20462
);

/* ---------- Built-in plans ---------- */
const ex = (name, sets, reps) => ({ name, sets, reps: String(reps) });

const BUILTIN_PLANS = [
  {
    id: 'calisthenics',
    name: 'Calisthenics Foundation',
    days: [
      { name: 'Push', exercises: [
        ex('Push-up', 4, '8-15'), ex('Pike Push-up', 3, '6-10'), ex('Dip', 3, '6-12'),
        ex('Dumbbell Lateral Raise', 3, '12-15'), ex('Spiderman Push-up', 3, '8-12'),
      ] },
      { name: 'Pull', exercises: [
        ex('Pull-up', 4, '5-10'), ex('Ring Row', 4, '8-12'), ex('Chin-up', 3, '6-10'),
        ex('Dumbbell Biceps Curl', 3, '10-15'), ex('Band Face Pull', 3, '12-20'),
      ] },
      { name: 'Strength & Skill', exercises: [
        ex('Muscle-up progression', 4, 3), ex('Weighted Pull-up', 4, 5), ex('Ring Dip', 3, 8),
        ex('Hanging Knee Raise', 3, 12), ex('Hollow Body Hold (sec)', 3, 30),
      ] },
      { name: 'Cindy · 20 min AMRAP', exercises: [
        ex('Cindy rounds (5 pull-ups + 10 push-ups + 15 squats)', 1, 'rounds'),
      ] },
    ],
  },
];

/* ---------- State ---------- */
const STORAGE_KEY = 'workout-program-v1';

function defaultState() {
  return {
    plans: clone(BUILTIN_PLANS),
    activePlanId: 'calisthenics',
    nextDay: {},
    sessions: [],
    current: null,
    unit: 'kg',
    restSeconds: 90,
    profile: null,
    foodEntries: [],
    customFoods: [],
    savedMeals: [],
    mealPlan: null,
    measurements: [],
    activityLevel: 1.45,
    showRpe: false,
  };
}

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Array.isArray(saved.plans)) return { ...defaultState(), ...saved };
  } catch { /* corrupted data: start fresh */ }
  return defaultState();
}

let state = load();
const SUPABASE_CONFIG = {
  url: import.meta.env.VITE_SUPABASE_URL || '',
  anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
};
const backendConfigured = Boolean(
  SUPABASE_CONFIG.url && SUPABASE_CONFIG.anonKey &&
  !SUPABASE_CONFIG.url.includes('YOUR_') && !SUPABASE_CONFIG.anonKey.includes('YOUR_'),
);
if (backendConfigured) state = defaultState();
const supabase = backendConfigured
  ? createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey)
  : null;
let currentUser = null;
let authBusy = false;
let authMode = new URLSearchParams(window.location.hash.slice(1)).get('type') === 'recovery'
  ? 'update-password'
  : 'login';
let saveTimer = null;
let backendError = '';
let authNotice = '';
let cloudReady = false; // true once this account's data has loaded; nothing is saved before that
const cacheKey = (userId) => (userId ? `${STORAGE_KEY}:${userId}` : STORAGE_KEY);
const pendingKey = (userId) => `${cacheKey(userId)}:pending`;

function save() {
  if (backendConfigured && (!currentUser || !cloudReady)) return;
  const userId = currentUser ? currentUser.id : null;
  localStorage.setItem(cacheKey(userId), JSON.stringify(state));
  if (!userId) return;
  localStorage.setItem(pendingKey(userId), String(Date.now()));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(pushToCloud, 450);
}

async function pushToCloud() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!supabase || !currentUser || !cloudReady) return;
  const userId = currentUser.id;
  const payload = clone(state);
  const pending = localStorage.getItem(pendingKey(userId));
  let error = null;
  try {
    ({ error } = await supabase.from('user_app_data').upsert({
      user_id: userId,
      payload,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' }));
    if (!error && payload.profile) {
      ({ error } = await supabase.from('profiles').upsert({
        user_id: userId,
        display_name: payload.profile.name,
        age: payload.profile.age,
        gender: payload.profile.gender,
        height_cm: payload.profile.height,
        weight_kg: payload.profile.weight,
        goal: payload.profile.goal,
        profile_data: payload.profile,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' }));
    }
  } catch (caught) {
    error = caught;
  }
  if (!error) {
    // Keep the marker if something else changed while this upload was running.
    if (localStorage.getItem(pendingKey(userId)) === pending) localStorage.removeItem(pendingKey(userId));
    backendError = '';
  } else if (currentUser && currentUser.id === userId) {
    if (!backendError) toast('Could not sync. Your changes are saved on this device.');
    backendError = 'Not synced yet. Your changes are saved on this device and will sync with your next change.';
  }
}

// UI-only state (not persisted)
const ui = {
  tab: 'dashboard',
  selectedDay: null,
  editingPlan: null,
  planBefore: '',
  progressTab: 'history',
  progressExercise: null,
  expanded: new Set(),
  openDetails: new Set(),
  foodDate: null, // null = today
  addMeal: null, // meal being added to; null = show the day
  pick: null, // food waiting for an amount
  pickGrams: 100,
  foodChoices: [],
  foodResults: [],
  foodSearch: '',
  foodMessage: '',
  foodBusy: false,
  loadFailed: '',
  photos: [],
  photosBusy: false,
  photosLoadedFor: null,
};

const activePlan = () => state.plans.find((p) => p.id === state.activePlanId) || state.plans[0];

/* ---------- Workout logic ---------- */
function lastPerformance(name) {
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    const e = state.sessions[i].exercises.find((x) => x.name === name);
    if (e && e.sets.length) {
      const best = e.sets.reduce((currentBest, set) => (
        num(set.weight) > num(currentBest.weight) ||
        (num(set.weight) === num(currentBest.weight) && num(set.reps) > num(currentBest.reps)) ? set : currentBest
      ), e.sets[0]);
      return { ...best, unit: state.sessions[i].unit || state.unit };
    }
  }
  return null;
}

// Every set from the most recent session that included this exercise.
function lastSets(name, unit = state.unit) {
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    const session = state.sessions[i];
    const e = session.exercises.find((x) => x.name === name);
    if (e && e.sets.length) {
      return e.sets.map((set) => ({
        reps: num(set.reps),
        weight: num(set.weight) > 0 ? Number(convertWeight(set.weight, session.unit || unit, unit).toFixed(1)) : 0,
      }));
    }
  }
  return [];
}

const setText = (set, unit) => (num(set.weight) > 0 ? `${num(set.weight)} ${unit} × ${set.reps}` : `${set.reps}`);

function startWorkout(plan, dayIdx) {
  const day = plan.days[dayIdx];
  state.current = {
    id: uid(),
    planId: plan.id,
    dayIdx,
    dayName: day.name,
    start: Date.now(),
    exercises: day.exercises.map((e) => {
      const last = lastSets(e.name);
      const targetReps = parseInt(e.reps, 10) || '';
      return {
        name: e.name,
        target: `${e.sets} × ${e.reps}`,
        sets: Array.from({ length: Math.max(1, e.sets) }, (_, i) => {
          const before = last[Math.min(i, last.length - 1)]; // start from what you did last time
          return {
            weight: before && before.weight ? before.weight : '',
            reps: before && !isCindyName(e.name) ? before.reps : targetReps,
            rpe: '',
            restSeconds: state.restSeconds,
            done: false,
          };
        }),
      };
    }),
    notes: '',
    cindyRounds: '',
    cindyExtraReps: '',
    unit: state.unit,
    cindyEnd: null, // set when the person starts the 20-minute clock
  };
  save();
}

async function finishWorkout() {
  const cur = state.current;
  if (/cindy/i.test(cur.dayName)) {
    const rounds = Number(cur.cindyRounds);
    const extra = Number(cur.cindyExtraReps);
    if (cur.cindyRounds === '' || !Number.isInteger(rounds) || rounds < 0 || !Number.isInteger(extra) || extra < 0 || extra > 29) {
      toast('Add your rounds first. Extra reps can be 0 to 29.');
      return;
    }
  }
  const invalidSet = cur.exercises.some((exercise) => exercise.sets.some((set) => (
    set.done && (
      num(set.weight) < 0 || num(set.reps) < 0 ||
      (set.rpe !== '' && (num(set.rpe) < 1 || num(set.rpe) > 10))
    )
  )));
  if (invalidSet) {
    toast('Check your sets: reps and weight can’t be below 0, and effort (RPE) goes from 1 to 10.');
    return;
  }
  const exercises = cur.exercises
    .map((e) => ({ name: e.name, sets: e.sets.filter((s) => s.done).map(({ weight, reps, rpe, restSeconds }) => ({ weight: num(weight), reps: num(reps), rpe: num(rpe), restSeconds: num(restSeconds) })) }))
    .filter((e) => e.sets.length);

  if (!exercises.length) {
    toast('Tick ✓ at least one set before finishing.');
    return;
  }
  const unticked = cur.exercises.reduce((t, e) => t + e.sets.filter((s) => !s.done).length, 0);
  if (unticked && !await ask({
    title: 'Finish workout?',
    text: `${plural(unticked, 'set')} not ticked ✓. Only ticked sets are saved.`,
    ok: 'Finish', cancel: 'Keep training',
  })) return;

  const savedSession = {
    id: cur.id,
    date: cur.date || cur.start,
    end: cur.editingSessionId ? cur.end : Date.now(),
    planId: cur.planId,
    dayName: cur.dayName,
    unit: cur.unit || state.unit,
    exercises,
    notes: cur.notes || '',
    cindyRounds: cur.cindyRounds === '' ? null : num(cur.cindyRounds),
    cindyExtraReps: cur.cindyExtraReps === '' ? null : num(cur.cindyExtraReps),
  };
  if (isCindyName(cur.dayName) && savedSession.cindyExtraReps === null) savedSession.cindyExtraReps = 0;
  const previousIndex = state.sessions.findIndex((session) => session.id === cur.id);
  const isEditing = previousIndex >= 0;
  if (isEditing) state.sessions[previousIndex] = savedSession;
  else state.sessions.push(savedSession);
  const plan = state.plans.find((p) => p.id === cur.planId);
  if (!isEditing && plan && plan.days.length) state.nextDay[plan.id] = (cur.dayIdx + 1) % plan.days.length;
  state.current = null;
  stopAmrapTimer();
  ui.selectedDay = null;
  save();
  stopRest();
  toast(isEditing ? 'Changes saved' : isCindyName(savedSession.dayName) ? `Workout saved. ${plural(savedSession.cindyRounds, 'round')} 💪` : `Workout saved. ${plural(sessionSets(savedSession), 'set')} done 💪`);
  ui.tab = 'progress';
  ui.progressTab = 'history';
  ui.expanded = new Set([savedSession.id]);
  render();
  window.scrollTo(0, 0);
}

const sessionVolume = (s, unit = state.unit) => s.exercises.reduce(
  (t, e) => t + e.sets.reduce((a, set) => a + convertWeight(set.weight, s.unit || unit, unit) * num(set.reps), 0), 0,
);
const sessionSets = (s) => s.exercises.reduce((t, e) => t + e.sets.length, 0);
const e1rm = (w, r) => (r <= 1 ? w : w * (1 + r / 30)); // Epley

/* ---------- Rest timer ---------- */
const rest = { end: 0, interval: null };
const amrapClock = { interval: null, warned: false };

function updateAmrapTimer() {
  const timer = $('#amrap-time');
  if (!timer || !state.current || !state.current.cindyEnd) {
    clearInterval(amrapClock.interval);
    amrapClock.interval = null;
    return;
  }
  const seconds = Math.max(0, Math.ceil((state.current.cindyEnd - Date.now()) / 1000));
  timer.textContent = fmtTime(seconds);
  if (seconds === 0) {
    clearInterval(amrapClock.interval);
    amrapClock.interval = null;
    if (!amrapClock.warned) {
      amrapClock.warned = true;
      beep();
      toast('Time! Add any extra reps, then finish.');
    }
  }
}

function startAmrapTimer() {
  if (!state.current || !state.current.cindyEnd) return;
  clearInterval(amrapClock.interval);
  amrapClock.interval = setInterval(updateAmrapTimer, 1000);
  updateAmrapTimer();
}

function stopAmrapTimer() {
  clearInterval(amrapClock.interval);
  amrapClock.interval = null;
}

// Short beep when a timer ends (phones without vibration, or face-down on the floor).
let audio = null;
function unlockAudio() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch { audio = null; }
}
function beep() {
  if (!audio) return;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.frequency.value = 880;
  gain.gain.setValueAtTime(0.2, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.5);
  osc.connect(gain).connect(audio.destination);
  osc.start();
  osc.stop(audio.currentTime + 0.5);
}

function startRest(seconds) {
  unlockAudio();
  rest.end = Date.now() + seconds * 1000;
  clearInterval(rest.interval);
  rest.interval = setInterval(tickRest, 250);
  tickRest();
}

function tickRest() {
  const left = Math.ceil((rest.end - Date.now()) / 1000);
  if (left <= 0) {
    stopRest();
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    beep();
    toast('Rest over. Next set!');
    return;
  }
  $('#rest').hidden = false;
  $('#rest-time').textContent = fmtTime(left);
}

function stopRest() {
  clearInterval(rest.interval);
  rest.interval = null;
  $('#rest').hidden = true;
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

/* ---------- Dialog (replaces browser confirm/prompt) ---------- */
// Resolves to null when cancelled, otherwise true, or the text when `field` is given.
function ask({ title, text = '', ok = 'OK', cancel = 'Cancel', danger = false, field = null }) {
  const dialog = $('#dialog');
  dialog.innerHTML = `<form method="dialog"><h2 id="dialog-title">${esc(title)}</h2>
    ${text ? `<p class="muted">${esc(text)}</p>` : ''}
    ${field ? `<label>${esc(field.label)}<input id="dialog-input" value="${esc(field.value || '')}" placeholder="${esc(field.placeholder || '')}" ${field.list ? 'list="exercise-names"' : ''} autocomplete="off" required></label>${field.list ? exerciseDatalist() : ''}` : ''}
    <div class="row"><button type="submit" class="grow" value="cancel" formnovalidate>${esc(cancel)}</button><button type="submit" class="grow ${danger ? 'danger-solid' : 'primary'}" value="ok">${esc(ok)}</button></div></form>`;
  // Enter in the text field should confirm, not trigger the first (cancel) button.
  $('#dialog-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('button[value="ok"]', dialog).click(); }
  });
  dialog.returnValue = '';
  dialog.showModal();
  if (field) $('#dialog-input').select(); else $('button[value="ok"]', dialog).focus();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      if (dialog.returnValue !== 'ok') resolve(null);
      else resolve(field ? $('#dialog-input').value.trim() || null : true);
    }, { once: true });
  });
}

const exerciseDatalist = () => {
  const names = new Set([
    ...BUILTIN_PLANS.flatMap((p) => p.days.flatMap((d) => d.exercises.map((e) => e.name))),
    ...state.plans.flatMap((p) => p.days.flatMap((d) => d.exercises.map((e) => e.name))),
    ...state.sessions.flatMap((s) => s.exercises.map((e) => e.name)),
  ].filter((name) => name && !isCindyName(name)));
  return `<datalist id="exercise-names">${[...names].sort().map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>`;
};

/* ---------- Views ---------- */
function macroTargets() {
  const p = state.profile;
  if (!p) return { calories: 0, protein: 0, carbs: 0, fat: 0, bmr: 0, tdee: 0 };
  const weight = num(p.weight);
  const height = num(p.height);
  const age = num(p.age);
  const sexOffset = p.gender === 'male' ? 5 : p.gender === 'female' ? -161 : -78;
  const bmr = Math.max(0, 10 * weight + 6.25 * height - 5 * age + sexOffset);
  const tdee = bmr * num(state.activityLevel || 1.45);
  const adjustment = p.goal === 'fat_loss' ? -350 : p.goal === 'muscle_gain' ? 200 : 0;
  const calories = Math.max(1200, Math.round(tdee + adjustment));
  const protein = Math.round(weight * 1.8);
  const fat = Math.round(weight * 0.8);
  return { bmr: Math.round(bmr), tdee: Math.round(tdee), calories, protein, fat, carbs: Math.max(0, Math.round((calories - protein * 4 - fat * 9) / 4)) };
}

function dayFoods(date = dayKey()) {
  return state.foodEntries.filter((entry) => entry.date === date);
}

function nutritionTotals(entries) {
  return entries.reduce((sum, item) => {
    ['calories', 'protein', 'carbs', 'fat'].forEach((key) => { sum[key] += num(item[key]); });
    return sum;
  }, { calories: 0, protein: 0, carbs: 0, fat: 0 });
}

function macroBar(label, amount, target, unit) {
  const pct = target ? Math.min(100, amount / target * 100) : 0;
  return `<div class="macro-row"><div class="row between"><span>${label}</span><span class="muted">${fmtNum(amount)} / ${fmtNum(target)} ${unit}</span></div><div class="progress-track"><span style="width:${pct}%"></span></div></div>`;
}

// A collapsible section that stays open when the screen redraws.
function details(id, title, body, hint = '') {
  return `<details class="card" data-details="${id}" ${ui.openDetails.has(id) ? 'open' : ''}><summary><span class="grow"><b>${title}</b>${hint ? `<span class="muted small summary-hint">${hint}</span>` : ''}</span></summary><div class="details-body">${body}</div></details>`;
}

function viewAuth() {
  const isRecovery = authMode === 'recovery';
  const isPasswordUpdate = authMode === 'update-password';
  const isSignup = authMode === 'signup';
  const title = isRecovery ? 'Reset password' : isPasswordUpdate ? 'Choose a new password' : isSignup ? 'Create your account' : 'Welcome back';
  const button = isRecovery ? 'Email me a reset link' : isPasswordUpdate ? 'Update password' : isSignup ? 'Create account' : 'Sign in';
  return `<section class="auth-shell"><form class="auth-card" id="auth-form">
    <h1>${title}</h1>
    <p class="muted">${isRecovery ? 'We’ll email you a link to set a new password.' : isPasswordUpdate ? 'Use at least 8 characters.' : isSignup ? 'Your workouts and food log are private and available on all your devices.' : 'Sign in to see your workouts and food log.'}</p>
    ${authNotice ? `<p class="notice">${esc(authNotice)}</p>` : ''}
    ${backendError ? `<p class="notice error" role="alert">${esc(backendError)}</p>` : ''}
    ${!isPasswordUpdate ? `<label>Email<input name="email" type="email" autocomplete="email" value="${esc(ui.authEmail || '')}" required></label>` : ''}
    ${!isRecovery ? `<label>${isPasswordUpdate ? 'New password' : 'Password'}<input name="password" type="password" autocomplete="${isPasswordUpdate || isSignup ? 'new-password' : 'current-password'}" minlength="8" required></label>${isSignup ? '<p class="muted small">At least 8 characters.</p>' : ''}` : ''}
    <button class="primary block" type="submit" ${authBusy ? 'disabled' : ''}>${authBusy ? 'Please wait…' : button}</button>
    <div class="auth-links">${isRecovery || isPasswordUpdate ? '<button type="button" class="link-button" data-action="auth-mode" data-mode="login">Back to sign in</button>' : isSignup ? '<button type="button" class="link-button" data-action="auth-mode" data-mode="login">I already have an account</button>' : '<button type="button" class="link-button" data-action="auth-mode" data-mode="signup">Create an account</button><button type="button" class="link-button" data-action="auth-mode" data-mode="recovery">Forgot password?</button>'}</div>
  </form></section>`;
}

function viewLoadFailed() {
  return `<section class="auth-shell"><div class="auth-card"><h1>Couldn’t load your data</h1>
    <p class="muted">Check your internet connection and try again. Nothing has been lost.</p>
    <p class="muted small">${esc(ui.loadFailed)}</p>
    <button class="primary block" data-action="retry-load">Try again</button>
    <div class="auth-links"><button class="link-button" data-action="logout">Sign out</button></div></div></section>`;
}

function choices(name, legend, options, current) {
  return `<fieldset class="choices"><legend>${legend}</legend><div>${options.map(([value, label]) => `<label class="choice"><input type="radio" name="${name}" value="${value}" ${value === current ? 'checked' : ''} required><span>${label}</span></label>`).join('')}</div></fieldset>`;
}

function profileForm(profile = {}) {
  const option = (value, label, current) => `<option value="${value}" ${String(value) === String(current) ? 'selected' : ''}>${label}</option>`;
  return `
    <label>Name<input name="name" value="${esc(profile.name || '')}" autocomplete="given-name" required maxlength="80"></label>
    ${choices('goal', 'Main goal', [['fat_loss', 'Lose fat'], ['muscle_gain', 'Build muscle'], ['performance', 'Get stronger'], ['maintenance', 'Stay in shape']], profile.goal || 'maintenance')}
    <div class="form-grid three">
      <label>Age<input name="age" type="number" inputmode="numeric" min="13" max="100" value="${esc(profile.age || '')}" required></label>
      <label>Height (cm)<input name="height" type="number" inputmode="decimal" min="100" max="250" step="any" value="${esc(profile.height || '')}" required></label>
      <label>Weight (kg)<input name="weight" type="number" inputmode="decimal" min="30" max="300" step="any" value="${esc(profile.weight || '')}" required></label>
    </div>
    ${choices('gender', 'Sex, for the calorie estimate', [['male', 'Male'], ['female', 'Female'], ['other', 'Prefer not to say']], profile.gender)}
    <div class="form-grid">
      <label>Training days per week<select name="frequency">${[['1-2', '1–2 days'], ['3-4', '3–4 days'], ['5-6', '5–6 days'], ['7', 'Every day']].map(([v, l]) => option(v, l, profile.frequency || '3-4')).join('')}</select></label>
      <label>Daily activity outside training<select name="activity">${[[1.2, 'Mostly sitting'], [1.375, 'Lightly active'], [1.45, 'Moderately active'], [1.55, 'Active'], [1.725, 'Very active']].map(([v, l]) => option(v, l, state.activityLevel)).join('')}</select></label>
    </div>
    <details class="inline-details"><summary>More about you (optional)</summary>
      <div class="form-grid three">
        <label>Max pull-ups<input name="pullups" type="number" inputmode="numeric" min="0" max="200" value="${esc(profile.pullups ?? '')}"></label>
        <label>Max push-ups<input name="pushups" type="number" inputmode="numeric" min="0" max="300" value="${esc(profile.pushups ?? '')}"></label>
        <label>Max dips<input name="dips" type="number" inputmode="numeric" min="0" max="200" value="${esc(profile.dips ?? '')}"></label>
      </div>
      <label>Training experience<select name="experience">${[['beginner', 'Beginner'], ['intermediate', 'Intermediate'], ['advanced', 'Advanced']].map(([v, l]) => option(v, l, profile.experience || 'beginner')).join('')}</select></label>
      <label>Food preferences<input name="diet" value="${esc(profile.diet || '')}" placeholder="e.g. vegetarian, lactose-free"></label>
      <label>Equipment you have<input name="equipment" value="${esc(profile.equipment ?? '')}" placeholder="e.g. pull-up bar, rings"></label>
    </details>`;
}

function viewOnboarding() {
  return `<div class="narrow"><h2 class="page-title">Let’s set you up</h2><p class="muted">This takes about a minute. We use it to set your daily calorie and protein targets, and you can change it any time.</p><form id="profile-form" class="card">${profileForm()}<button class="primary block" type="submit">Get started</button></form>${backendConfigured ? '' : '<p class="muted small">Your data is saved in this browser only.</p>'}</div>`;
}

function recommendation(name) {
  if (/cindy/i.test(name)) {
    const attempts = state.sessions.filter((session) => /cindy/i.test(session.dayName));
    if (!attempts.length) return 'do it once to get a score you can try to beat.';
    const latest = attempts[attempts.length - 1];
    const score = num(latest.cindyRounds) * 30 + num(latest.cindyExtraReps);
    if (attempts.length > 1) {
      const previous = attempts[attempts.length - 2];
      const previousScore = num(previous.cindyRounds) * 30 + num(previous.cindyExtraReps);
      if (score < previousScore) return 'your last score dipped a little. Go at the same pace next time and rest well before it.';
    }
    return `last time you got ${latest.cindyRounds} rounds + ${latest.cindyExtraReps || 0} reps. Try to beat it by a few reps.`;
  }
  const history = [];
  for (const session of state.sessions) {
    const exercise = session.exercises.find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (exercise && exercise.sets.length) history.push({ session, exercise });
  }
  if (!history.length) return 'pick a number of reps you can do with good form. We’ll suggest targets after your first workout.';
  const latest = history[history.length - 1];
  const sets = latest.exercise.sets;
  const avgReps = sets.reduce((sum, set) => sum + num(set.reps), 0) / sets.length;
  const avgRpe = sets.reduce((sum, set) => sum + num(set.rpe || 7), 0) / sets.length;
  const score = (entry) => Math.max(...entry.exercise.sets.map((set) => (
    num(set.weight) > 0 ? e1rm(convertWeight(set.weight, entry.session.unit || state.unit, state.unit), num(set.reps)) : num(set.reps)
  )));
  if (history.length > 1 && score(latest) < score(history[history.length - 2]) * 0.9) {
    return 'last time was harder than usual. Take it a bit easier today, or do one set less.';
  }
  if (avgRpe >= 9.5) return 'that was close to your limit last time, so keep the same target today.';
  if (sets.some((set) => num(set.weight) > 0) && avgRpe <= 7 && sets.length >= 3) {
    const topWeight = Math.max(...sets.map((set) => convertWeight(set.weight, latest.session.unit || state.unit, state.unit)));
    const increment = Math.max(0.5, Math.round(topWeight * 0.025 * 2) / 2);
    return `that felt easy last time. Keep the same reps and add ${increment} ${state.unit}.`;
  }
  if (avgRpe <= 8 && sets.length >= 3) return `try one more rep per set today, about ${Math.round(avgReps) + 1} each.`;
  return `aim for about ${Math.round(avgReps)} reps per set again, with good form.`;
}

function recentPersonalRecords(limit = 3) {
  const bestByExercise = new Map();
  const records = [];
  for (const session of state.sessions) {
    for (const exercise of session.exercises) {
      for (const set of exercise.sets) {
        if (/cindy/i.test(exercise.name)) continue;
        const score = num(set.weight) > 0
          ? e1rm(convertWeight(set.weight, session.unit || state.unit, state.unit), num(set.reps))
          : num(set.reps);
        const recordKey = `${exercise.name}:${num(set.weight) > 0 ? 'weighted' : 'bodyweight'}`;
        const previousBest = bestByExercise.get(recordKey) || 0;
        if (score > previousBest) {
          bestByExercise.set(recordKey, score);
          records.push({
            name: exercise.name,
            weight: convertWeight(set.weight, session.unit || state.unit, state.unit),
            reps: num(set.reps),
            date: session.date, score,
          });
        }
      }
    }
  }
  // Newest best per exercise only.
  const seen = new Set();
  return records.reverse().filter((r) => !seen.has(r.name) && seen.add(r.name)).slice(0, limit);
}

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? 'Hi' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

const nextDayIndex = (plan) => (plan && plan.days.length ? (state.nextDay[plan.id] || 0) % plan.days.length : 0);

function weekStrip() {
  const trained = new Set(state.sessions.map((s) => dayKey(s.date)));
  const today = dayKey();
  return `<div class="week">${Array.from({ length: 7 }, (_, i) => shiftDay(today, i - 6)).map((key) => {
    const date = new Date(`${key}T12:00:00`);
    const on = trained.has(key);
    return `<div class="${on ? 'on' : ''} ${key === today ? 'today' : ''}"><span>${date.toLocaleDateString(undefined, { weekday: 'short' })}</span><b aria-label="${on ? 'Trained' : 'No workout'}">${on ? '✓' : date.getDate()}</b></div>`;
  }).join('')}</div>`;
}

function viewDashboard() {
  const targets = macroTargets();
  const totals = nutritionTotals(dayFoods());
  const weekStart = shiftDay(dayKey(), -6);
  const week = state.sessions.filter((session) => dayKey(session.date) >= weekStart).length;
  const weeklyGoal = { 7: 7, '5-6': 5, '1-2': 2 }[state.profile.frequency] || 4;
  const plan = activePlan();
  const day = plan?.days[nextDayIndex(plan)];
  const left = targets.calories - Math.round(totals.calories);
  const records = recentPersonalRecords();

  let hero;
  if (state.current) {
    const all = state.current.exercises.flatMap((e) => e.sets);
    hero = `<div class="eyebrow">Workout in progress</div><h2>${esc(state.current.dayName)}</h2><p class="muted">${all.filter((s) => s.done).length} of ${plural(all.length, 'set')} done</p><button class="primary block" data-action="start">Continue workout</button>`;
  } else if (day && day.exercises.length) {
    hero = `<div class="eyebrow">Next workout</div><h2>${esc(day.name)}</h2><p class="muted">${day.exercises.slice(0, 3).map((e) => esc(e.name)).join(', ')}${day.exercises.length > 3 ? ` and ${day.exercises.length - 3} more` : ''}</p><button class="primary block" data-action="start-next">Start workout</button><button class="link-button" data-action="tab" data-tab="today">See it first or pick another</button>`;
  } else {
    hero = '<h2>No workout planned</h2><p class="muted">Add some exercises to your plan to get going.</p><button class="primary block" data-action="tab" data-tab="plans">Set up my plan</button>';
  }

  return `<h2 class="page-title">${greeting()}, ${esc(state.profile.name.split(' ')[0])}</h2>
    <div class="columns">
      <section class="card hero">${hero}</section>
      <section class="card"><div class="row between"><h3>Food today</h3><button class="small" data-action="add-food">+ Add food</button></div>
        <p class="big-number">${fmtNum(Math.abs(left))} <small>kcal ${left >= 0 ? 'left' : 'over'}</small></p>
        ${macroBar('Calories', totals.calories, targets.calories, 'kcal')}${macroBar('Protein', totals.protein, targets.protein, 'g')}</section>
      <section class="card"><div class="row between"><h3>Last 7 days</h3><span class="muted small">${week} of ${plural(weeklyGoal, 'workout')}</span></div>${weekStrip()}</section>
      <section class="card"><h3>Latest bests</h3>${records.length ? `<ul class="plain">${records.map((r) => `<li><span>${esc(r.name)}</span><b>${r.weight ? `${fmtMacro(r.weight)} ${state.unit} × ` : ''}${plural(r.reps, 'rep')}</b></li>`).join('')}</ul>` : '<p class="muted small">Your personal bests show up here after your first workout.</p>'}</section>
    </div>`;
}

/* ---------- Food ---------- */
const MEALS = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
const foodDate = () => ui.foodDate || dayKey();
const mealForNow = () => {
  const h = new Date().getHours();
  return h >= 4 && h < 11 ? 'Breakfast' : h >= 11 && h < 16 ? 'Lunch' : h >= 18 && h < 23 ? 'Dinner' : 'Snack';
};
const scaleFood = (food, grams) => Object.fromEntries(
  ['calories', 'protein', 'carbs', 'fat'].map((key) => [key, num(food[key]) * grams / 100]),
);

let foodRequest = 0;
async function searchFoods(query) {
  const request = ++foodRequest;
  ui.foodBusy = true;
  ui.foodSearch = query;
  ui.foodMessage = '';
  render();
  try {
    const url = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(query)}&page_size=20&fields=product_name,brands,nutriments`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.json();
    if (request !== foodRequest) return;
    ui.foodResults = (data.hits || []).filter((item) => (
      item.product_name && item.nutriments && Number.isFinite(Number(item.nutriments['energy-kcal_100g'] ?? undefined))
    )).slice(0, 10).map((item) => {
      const n = item.nutriments;
      const brand = [].concat(item.brands || [])[0] || '';
      return {
        name: item.product_name,
        brand: String(brand).replace(/^[a-z]{2}:/, ''),
        calories: num(n['energy-kcal_100g']), protein: num(n.proteins_100g),
        carbs: num(n.carbohydrates_100g), fat: num(n.fat_100g),
        source: 'Open Food Facts',
      };
    });
    if (!ui.foodResults.length) ui.foodMessage = 'Nothing found. Try a simpler word, or enter the food yourself below.';
  } catch {
    if (request !== foodRequest) return;
    ui.foodResults = [];
    ui.foodMessage = 'Food search isn’t available right now. You can enter the food yourself below.';
  }
  ui.foodBusy = false;
  render();
}

// Foods logged before (newest first), then custom foods not logged yet, with values per 100 g.
function recentFoods(limit = 8) {
  const seen = new Set();
  const foods = [];
  for (const entry of [...state.foodEntries].reverse()) {
    if (seen.has(entry.name) || !num(entry.grams)) continue;
    seen.add(entry.name);
    const per100 = Object.fromEntries(['calories', 'protein', 'carbs', 'fat'].map((k) => [k, num(entry[k]) / entry.grams * 100]));
    foods.push({ name: entry.name, source: entry.source, grams: entry.grams, ...per100 });
  }
  for (const food of [...state.customFoods].reverse()) {
    if (!seen.has(food.name)) { seen.add(food.name); foods.push({ ...food, source: 'Custom food estimate' }); }
  }
  return foods.slice(0, limit);
}

function pickSummary() {
  const v = scaleFood(ui.pick, num(ui.pickGrams));
  return `<b>${fmtNum(v.calories)} kcal</b> · ${fmtMacro(v.protein)} g protein · ${fmtMacro(v.carbs)} g carbs · ${fmtMacro(v.fat)} g fat`;
}

function viewPickFood() {
  const editing = Boolean(ui.pick.entryId);
  return `<div class="narrow"><button class="back" data-action="food-back">‹ Back</button>
    <h2 class="page-title">${esc(ui.pick.name)}</h2>
    <form id="pick-form" class="card">
      <label>How much? (grams)<input id="pick-grams" name="grams" type="number" inputmode="decimal" min="1" max="5000" step="any" value="${esc(ui.pickGrams)}" data-bind="pick-grams" required></label>
      <div class="chips">${[50, 100, 150, 200, 300].map((g) => `<button type="button" class="chip" data-action="quick-grams" data-g="${g}">${g} g</button>`).join('')}</div>
      <label>Meal<select name="meal">${MEALS.map((m) => `<option ${m === (ui.pick.meal || ui.addMeal) ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <p id="pick-summary" aria-live="polite">${pickSummary()}</p>
      <button class="primary block" type="submit">${editing ? 'Save changes' : 'Add to log'}</button>
      ${editing ? `<button type="button" class="block ghost danger" data-action="delete-food" data-id="${ui.pick.entryId}">Remove from log</button>` : ''}
    </form></div>`;
}

function viewAddFood() {
  const recents = recentFoods();
  ui.foodChoices = [...ui.foodResults, ...recents];
  const row = (food, i) => `<button class="list-button" data-action="pick-food" data-i="${i}"><span class="grow"><b>${esc(food.name)}</b><span class="muted small block-text">${food.brand ? `${esc(food.brand)} · ` : ''}${fmtNum(food.calories)} kcal and ${fmtMacro(food.protein)} g protein per 100 g</span></span><span class="plus" aria-hidden="true">+</span></button>`;
  return `<div class="narrow"><button class="back" data-action="food-back">‹ Back</button>
    <h2 class="page-title">Add to ${esc(ui.addMeal.toLowerCase())}</h2>
    <form id="food-search-form" class="row" role="search"><input id="food-query" class="grow" name="query" type="search" placeholder="Search foods, e.g. greek yogurt" aria-label="Search foods" value="${esc(ui.foodSearch)}" required><button class="primary" type="submit" ${ui.foodBusy ? 'disabled' : ''}>${ui.foodBusy ? 'Searching…' : 'Search'}</button></form>
    ${ui.foodMessage ? `<p class="notice" role="status">${esc(ui.foodMessage)}</p>` : ''}
    ${ui.foodResults.length ? `<div class="card list"><h3>Results</h3>${ui.foodResults.map(row).join('')}</div>` : ''}
    ${state.savedMeals.length ? `<div class="card list"><h3>Saved meals</h3>${state.savedMeals.map((meal) => `<button class="list-button" data-action="use-saved-meal" data-id="${meal.id}"><span class="grow"><b>${esc(meal.name)}</b><span class="muted small block-text">${plural(meal.items.length, 'food')} · ${fmtNum(nutritionTotals(meal.items).calories)} kcal</span></span><span class="plus" aria-hidden="true">+</span></button>`).join('')}</div>` : ''}
    ${recents.length ? `<div class="card list"><h3>Your recent foods</h3>${recents.map((food, i) => row(food, ui.foodResults.length + i)).join('')}</div>` : ''}
    ${details('custom-food', 'Enter a food yourself', `<form id="custom-food-form">
      <label>Food name<input name="name" required></label>
      <p class="muted small">Copy these from the label, per 100 g.</p>
      <div class="form-grid four">
        <label>Calories<input name="calories" type="number" inputmode="decimal" min="0" step="any" required></label>
        <label>Protein (g)<input name="protein" type="number" inputmode="decimal" min="0" step="any"></label>
        <label>Carbs (g)<input name="carbs" type="number" inputmode="decimal" min="0" step="any"></label>
        <label>Fat (g)<input name="fat" type="number" inputmode="decimal" min="0" step="any"></label>
      </div><button class="primary block" type="submit">Next: choose amount</button></form>`)}</div>`;
}

function viewNutrition() {
  if (ui.pick) return viewPickFood();
  if (ui.addMeal) return viewAddFood();
  const date = foodDate();
  const today = dayKey();
  const entries = dayFoods(date);
  const totals = nutritionTotals(entries);
  const targets = macroTargets();
  const left = targets.calories - Math.round(totals.calories);
  const label = date === today ? 'Today' : date === shiftDay(today, -1) ? 'Yesterday' : fmtDate(`${date}T12:00:00`);

  const meals = MEALS.map((meal) => {
    const items = entries.filter((entry) => entry.meal === meal);
    return `<section class="card list"><div class="row between"><h3>${meal}${items.length ? ` <span class="muted small">${fmtNum(nutritionTotals(items).calories)} kcal</span>` : ''}</h3><button class="small" data-action="add-food" data-meal="${meal}" aria-label="Add food to ${meal.toLowerCase()}">+ Add</button></div>
      ${items.map((item) => `<button class="list-button" data-action="edit-food" data-id="${item.id}"><span class="grow">${esc(item.name)}<span class="muted small block-text">${fmtNum(item.grams)} g</span></span><span>${fmtNum(item.calories)} kcal</span><span class="muted" aria-hidden="true">›</span></button>`).join('')}
      ${items.length > 1 ? `<button class="link-button small" data-action="save-meal" data-meal="${meal}">Save as a meal to reuse</button>` : ''}</section>`;
  }).join('');

  const plan = state.mealPlan || {};
  const planned = nutritionTotals(MEALS.flatMap((slot) => state.savedMeals.find((m) => m.id === plan[slot])?.items || []));
  const mealTools = state.savedMeals.length ? `
    <ul class="plain">${state.savedMeals.map((meal) => `<li><span>${esc(meal.name)}</span><button class="small ghost danger" data-action="delete-saved-meal" data-id="${meal.id}" aria-label="Delete ${esc(meal.name)}">Delete</button></li>`).join('')}</ul>
    <h3 class="gap-top">Plan a full day</h3><p class="muted small">Pick a saved meal for each slot to see how the day adds up.</p>
    <form id="meal-plan-form" class="form-grid">${MEALS.map((slot) => `<label>${slot}<select name="${slot}"><option value="">None</option>${state.savedMeals.map((meal) => `<option value="${meal.id}" ${plan[slot] === meal.id ? 'selected' : ''}>${esc(meal.name)}</option>`).join('')}</select></label>`).join('')}<button class="primary" type="submit">Save plan</button></form>
    ${state.mealPlan ? `${macroBar('Calories', planned.calories, targets.calories, 'kcal')}${macroBar('Protein', planned.protein, targets.protein, 'g')}` : ''}`
    : '<p class="muted small">Add two or more foods to a meal, then choose “Save as a meal to reuse”. Saved meals can be logged in one tap.</p>';

  const weekStart = shiftDay(today, -6);
  const weekEntries = state.foodEntries.filter((entry) => entry.date >= weekStart && entry.date <= today);
  const loggedDays = new Set(weekEntries.map((entry) => entry.date)).size;
  const weekly = nutritionTotals(weekEntries);

  return `<div class="day-nav"><button data-action="food-day" data-by="-1" aria-label="Previous day">‹</button><h2>${label}</h2><button data-action="food-day" data-by="1" aria-label="Next day" ${date >= today ? 'disabled' : ''}>›</button></div>
    <section class="card"><p class="big-number">${fmtNum(Math.abs(left))} <small>kcal ${left >= 0 ? 'left' : 'over'} of ${fmtNum(targets.calories)}</small></p>
      <div class="macros">${macroBar('Protein', totals.protein, targets.protein, 'g')}${macroBar('Carbs', totals.carbs, targets.carbs, 'g')}${macroBar('Fat', totals.fat, targets.fat, 'g')}</div>
      ${loggedDays ? `<p class="muted small">7-day average: ${fmtNum(weekly.calories / loggedDays)} kcal and ${fmtNum(weekly.protein / loggedDays)} g protein on days you logged.</p>` : ''}</section>
    <div class="columns">${meals}</div>
    ${details('meals', 'Saved meals and meal plan', mealTools)}
    ${details('targets', 'How is my target worked out?', `<p class="small">Your body uses about ${fmtNum(targets.bmr)} kcal at rest and ${fmtNum(targets.tdee)} kcal with your activity level. ${state.profile.goal === 'fat_loss' ? 'We take off 350 kcal to help you lose fat.' : state.profile.goal === 'muscle_gain' ? 'We add 200 kcal to help you build muscle.' : 'We keep your target close to that.'}</p><p class="small">Protein is 1.8 g and fat 0.8 g per kg of body weight. Carbs fill the rest.</p><p class="muted small">This is an estimate (Mifflin–St Jeor formula), not medical advice. You can change your goal and activity in Profile.</p>`)}`;
}

function viewProfile() {
  return `<div class="narrow"><h2 class="page-title">Profile</h2>
    ${details('profile', 'About you', `<form id="profile-form">${profileForm(state.profile)}<button class="primary block" type="submit">Save</button></form>`, `${esc(state.profile.name)} · ${fmtMacro(num(state.profile.weight))} kg · ${{ fat_loss: 'Lose fat', muscle_gain: 'Build muscle', performance: 'Get stronger' }[state.profile.goal] || 'Stay in shape'}`)}
    <section class="card"><h3>Workout settings</h3>
      <div class="setting"><label for="set-rest">Rest between sets</label><select id="set-rest" data-bind="rest">${[...new Set([0, 30, 60, 90, 120, 150, 180, 240, 300, state.restSeconds])].sort((a, b) => a - b).map((s) => `<option value="${s}" ${s === state.restSeconds ? 'selected' : ''}>${s ? `${fmtTime(s)} min` : 'No timer'}</option>`).join('')}</select></div>
      <div class="setting"><label for="set-unit">Weight unit</label><select id="set-unit" data-bind="unit"><option value="kg" ${state.unit === 'kg' ? 'selected' : ''}>kg</option><option value="lb" ${state.unit === 'lb' ? 'selected' : ''}>lb</option></select></div>
      <div class="setting"><label for="set-rpe">Effort score for every set<span class="muted small block-text">Adds a 1–10 box (RPE) to each set. When off, you rate each exercise with one tap.</span></label><select id="set-rpe" data-bind="show-rpe"><option value="" ${state.showRpe ? '' : 'selected'}>Off</option><option value="1" ${state.showRpe ? 'selected' : ''}>On</option></select></div>
    </section>
    <button class="card list-button nav-card" data-action="tab" data-tab="plans"><span class="grow"><b>Training plans</b><span class="muted small block-text">${esc(activePlan()?.name || 'No plan')}</span></span><span class="muted" aria-hidden="true">›</span></button>
    <section class="card"><h3>Your data</h3><p class="muted small">${currentUser ? `Signed in as ${esc(currentUser.email)}. Your data syncs to your account.` : 'Saved in this browser only. Clearing your browser data deletes it, so download a backup now and then.'}</p>
      <div class="row wrap"><button data-action="export">Download backup</button><button data-action="import">Restore backup</button>${currentUser ? '<button data-action="logout">Sign out</button>' : ''}</div>
      <input type="file" id="import-file" accept="application/json" hidden>
      <button class="link-button danger gap-top" data-action="reset">Delete all my data</button></section></div>`;
}

function viewToday() {
  if (state.current) return viewSession();
  const plan = activePlan();
  if (!plan || !plan.days.length) {
    return '<div class="empty"><h2>Your plan is empty</h2><p>Add a workout day to start training.</p><button class="primary" data-action="tab" data-tab="plans">Set up my plan</button></div>';
  }
  const next = nextDayIndex(plan);
  const idx = Math.min(ui.selectedDay ?? next, plan.days.length - 1);
  const day = plan.days[idx];
  const list = day.exercises.map((e) => {
    const last = lastSets(e.name);
    return `<li><span>${esc(e.name)}${last.length && !isCindyName(e.name) ? `<span class="muted small block-text">Last time: ${last.map((s) => setText(s, state.unit)).join(', ')}</span>` : ''}</span><span class="muted nowrap">${isCindyName(e.name) ? '20 min' : `${e.sets} × ${esc(e.reps)}`}</span></li>`;
  }).join('');
  return `<div class="narrow"><h2 class="page-title">Choose a workout</h2>
    <div class="chips">${plan.days.map((d, i) => `<button class="chip ${i === idx ? 'on' : ''}" data-action="pick-day" data-i="${i}" aria-pressed="${i === idx}">${esc(d.name)}${i === next ? ' (next)' : ''}</button>`).join('')}</div>
    <section class="card"><h3>${esc(day.name)}</h3><ul class="plain">${list || '<li class="muted">No exercises here yet.</li>'}</ul>
      ${day.exercises.length ? `<p class="tip small"><b>Tip for ${isCindyName(day.exercises[0].name) ? 'Cindy' : esc(day.exercises[0].name)}:</b> ${esc(recommendation(day.exercises[0].name))}</p>` : ''}
      <button class="primary block" data-action="start" ${day.exercises.length ? '' : 'disabled'}>Start workout</button></section>
    <button class="block ghost" data-action="tab" data-tab="plans">Change my plan</button></div>`;
}

const EFFORTS = [['6.5', 'Easy'], ['8', 'Just right'], ['10', 'All out']];

function viewCindy(session) {
  const rounds = num(session.cindyRounds);
  const extra = num(session.cindyExtraReps);
  const seconds = session.cindyEnd ? Math.max(0, Math.ceil((session.cindyEnd - Date.now()) / 1000)) : 1200;
  return `<section class="card cindy"><p class="muted">As many rounds as you can in 20 minutes:<br><b>5 pull-ups, 10 push-ups, 15 squats</b></p>
    ${session.editingSessionId ? '' : `<div id="amrap-time" class="clock" role="timer">${fmtTime(seconds)}</div>${session.cindyEnd ? '<button class="small ghost" data-action="cindy-start">Restart clock</button>' : '<button class="primary block" data-action="cindy-start">Start the clock</button>'}`}
    <div class="score"><b>${rounds}</b> ${rounds === 1 ? 'round' : 'rounds'}</div>
    <div class="row"><button data-action="cindy-round" data-by="-1" aria-label="Remove a round" ${rounds ? '' : 'disabled'}>−</button><button class="primary grow tall" data-action="cindy-round" data-by="1">+1 round done</button></div>
    <label class="gap-top">Extra reps in an unfinished round (0–29)<input type="number" inputmode="numeric" min="0" max="29" step="1" value="${extra || ''}" placeholder="0" data-bind="cindy-extra"></label></section>`;
}

function viewSession() {
  const session = state.current;
  const editing = Boolean(session.editingSessionId);
  const unit = session.unit || state.unit;
  const all = session.exercises.filter((e) => !isCindyName(e.name)).flatMap((e) => e.sets);
  const done = all.filter((s) => s.done).length;
  const cards = session.exercises.map((e, ei) => {
    if (isCindyName(e.name) && isCindyName(session.dayName)) return '';
    const last = editing ? [] : lastSets(e.name, unit);
    const complete = e.sets.every((s) => s.done);
    const timed = /\bsec/i.test(e.name);
    const rows = e.sets.map((s, si) => {
      const at = `data-ex="${ei}" data-set="${si}"`;
      return `<div class="set ${s.done ? 'done' : ''}"><span class="num">${si + 1}</span>
        <input class="weight" type="number" inputmode="decimal" min="0" step="any" placeholder="–" value="${esc(num(s.weight) ? s.weight : '')}" data-bind="weight" ${at} aria-label="Set ${si + 1} added weight in ${unit}">
        <div class="stepper"><button data-action="step-reps" data-by="-1" ${at} aria-label="One less">−</button><input type="number" inputmode="numeric" min="0" step="any" value="${esc(s.reps)}" data-bind="reps" ${at} aria-label="Set ${si + 1} ${timed ? 'seconds' : 'reps'}"><button data-action="step-reps" data-by="1" ${at} aria-label="One more">+</button></div>
        ${state.showRpe ? `<input class="rpe" type="number" inputmode="decimal" min="1" max="10" step="0.5" placeholder="1–10" value="${esc(s.rpe || '')}" data-bind="rpe" ${at} aria-label="Set ${si + 1} effort, 1 to 10">` : ''}
        <button class="check" data-action="toggle-set" ${at} aria-pressed="${s.done}" aria-label="Set ${si + 1} done">✓</button></div>`;
    }).join('');
    const effort = e.sets.every((s) => String(s.rpe) === String(e.sets[0].rpe)) ? String(e.sets[0].rpe) : '';
    return `<section class="card exercise ${complete ? 'complete' : ''}">
        <div class="row between"><h3 class="grow">${esc(e.name)}</h3>${e.target ? `<span class="muted small nowrap">Goal ${esc(e.target)}</span>` : ''}</div>
        ${last.length ? `<p class="muted small">Last time: ${last.map((s) => setText(s, unit)).join(', ')}</p>` : ''}
        <div class="sets ${state.showRpe ? 'with-rpe' : ''}"><div class="set head"><span>Set</span><span>+ ${unit}</span><span>${timed ? 'Seconds' : 'Reps'}</span>${state.showRpe ? '<span>Effort</span>' : ''}<span>Done</span></div>${rows}</div>
        ${!state.showRpe && complete ? `<div class="effort"><span class="muted small">How did it feel?</span>${EFFORTS.map(([value, label]) => `<button class="chip ${effort === value ? 'on' : ''}" data-action="effort" data-ex="${ei}" data-value="${value}" aria-pressed="${effort === value}">${label}</button>`).join('')}</div>` : ''}
        <div class="row exercise-tools"><button class="small ghost" data-action="add-set" data-ex="${ei}">+ Set</button><button class="small ghost" data-action="remove-set" data-ex="${ei}" ${e.sets.length > 1 ? '' : 'disabled'}>− Set</button><span class="grow"></span><button class="small ghost muted" data-action="remove-exercise" data-ex="${ei}" aria-label="Remove ${esc(e.name)}">Remove</button></div>
      </section>`;
  }).join('');
  return `<div class="narrow"><h2 class="page-title">${editing ? 'Edit: ' : ''}${esc(session.dayName)}</h2>
    ${all.length && !editing ? `<div class="session-progress"><div class="row between small"><span>${done} of ${plural(all.length, 'set')} done</span></div><div class="progress-track"><span style="width:${done / all.length * 100}%"></span></div></div>` : ''}
    ${!done && all.length && !editing ? '<p class="muted small">Tap ✓ after each set. The rest timer starts by itself.</p>' : ''}
    ${isCindyName(session.dayName) ? viewCindy(session) : ''}
    ${cards}
    <button class="block" data-action="add-exercise">+ Add exercise</button>
    <label class="gap-top">Notes (optional)<textarea data-bind="session-notes" rows="2" placeholder="How did it go?">${esc(session.notes || '')}</textarea></label>
    <button class="primary block tall" data-action="finish">${editing ? 'Save changes' : 'Finish workout'}</button>
    <button class="block ghost danger" data-action="discard">${editing ? 'Cancel editing' : 'Discard workout'}</button></div>`;
}

function viewPlans() {
  if (ui.editingPlan) return viewPlanEditor();
  const cards = state.plans.map((p) => {
    const active = p.id === state.activePlanId;
    return `<section class="card"><div class="row between"><h3 class="grow">${esc(p.name)}</h3>${active ? '<span class="badge">Using now</span>' : ''}</div>
        <p class="muted small">${p.days.map((d) => esc(d.name)).join(', ') || 'No days yet'}</p>
        <div class="row wrap">${active ? '' : `<button class="small primary" data-action="use-plan" data-id="${p.id}">Use this plan</button>`}<button class="small" data-action="edit-plan" data-id="${p.id}">Edit</button><button class="small" data-action="copy-plan" data-id="${p.id}">Make a copy</button>${state.plans.length > 1 ? `<button class="small ghost danger" data-action="delete-plan" data-id="${p.id}">Delete</button>` : ''}</div></section>`;
  }).join('');
  return `<div class="narrow"><button class="back" data-action="tab" data-tab="today">‹ Back to training</button><h2 class="page-title">Training plans</h2>${cards}<button class="block" data-action="new-plan">+ New plan</button></div>`;
}

function viewPlanEditor() {
  const p = ui.editingPlan;
  const days = p.days.map((d, di) => `<section class="card">
      <div class="row"><input class="grow day-name" value="${esc(d.name)}" placeholder="Day name, e.g. Push" aria-label="Day name" data-bind="ed-day-name" data-day="${di}"><button class="ghost danger small" data-action="ed-remove-day" data-day="${di}">Remove day</button></div>
      ${d.exercises.length ? '<div class="ex-edit muted small"><span>Exercise</span><span>Sets</span><span>Reps</span><span></span></div>' : '<p class="muted small gap-top">No exercises yet.</p>'}
      ${d.exercises.map((e, xi) => `<div class="ex-edit">
        <input value="${esc(e.name)}" placeholder="Exercise name" aria-label="Exercise name" list="exercise-names" data-bind="ed-ex-name" data-day="${di}" data-x="${xi}">
        <input type="number" inputmode="numeric" min="1" value="${esc(e.sets)}" aria-label="Sets" data-bind="ed-ex-sets" data-day="${di}" data-x="${xi}">
        <input value="${esc(e.reps)}" placeholder="8-12" aria-label="Reps" data-bind="ed-ex-reps" data-day="${di}" data-x="${xi}">
        <button class="ghost danger" data-action="ed-remove-ex" data-day="${di}" data-x="${xi}" aria-label="Remove ${esc(e.name || 'exercise')}">✕</button></div>`).join('')}
      <button class="small" data-action="ed-add-ex" data-day="${di}">+ Exercise</button></section>`).join('');
  return `<div class="narrow"><button class="back" data-action="ed-cancel">‹ Back without saving</button><h2 class="page-title">Edit plan</h2>
    <label>Plan name<input value="${esc(p.name)}" data-bind="ed-plan-name"></label>
    ${days}${exerciseDatalist()}
    <button class="block" data-action="ed-add-day">+ Add day</button>
    <button class="primary block tall" data-action="ed-save">Save plan</button></div>`;
}

function viewProgress() {
  const tab = (id, label) => `<button class="${ui.progressTab === id ? 'on' : ''}" data-action="progress-tab" data-id="${id}" aria-pressed="${ui.progressTab === id}">${label}</button>`;
  const body = { history: viewHistory, strength: viewStrength, body: viewBody }[ui.progressTab]();
  return `<div class="narrow"><h2 class="page-title">Progress</h2><div class="segmented">${tab('history', 'Workouts')}${tab('strength', 'Strength')}${tab('body', 'Body')}</div>${body}</div>`;
}

function viewHistory() {
  if (!state.sessions.length) {
    return '<div class="empty"><p>No workouts yet. Your finished workouts will be listed here.</p><button class="primary" data-action="tab" data-tab="today">Go to training</button></div>';
  }
  return [...state.sessions].sort((a, b) => b.date - a.date).map((s) => {
    const open = ui.expanded.has(s.id);
    const unit = s.unit || state.unit;
    const mins = s.end ? Math.round((s.end - s.date) / 60000) : 0;
    const volume = sessionVolume(s);
    const cindy = s.cindyRounds !== null && s.cindyRounds !== undefined;
    const facts = [fmtDate(s.date), mins > 0 && mins < 600 ? `${mins} min` : '', cindy ? `${plural(num(s.cindyRounds), 'round')} + ${num(s.cindyExtraReps)} reps` : plural(sessionSets(s), 'set'), volume ? `${fmtNum(volume)} ${state.unit} lifted` : ''].filter(Boolean).join(' · ');
    const exercises = s.exercises.filter((e) => !(cindy && isCindyName(e.name)));
    return `<section class="card"><button class="list-button" data-action="toggle-session" data-id="${s.id}" aria-expanded="${open}"><span class="grow"><b>${esc(s.dayName)}</b><span class="muted small block-text">${facts}</span></span><span class="muted" aria-hidden="true">${open ? '▴' : '▾'}</span></button>
        ${open ? `<ul class="plain">${exercises.map((e) => `<li><span>${esc(e.name)}</span><span class="muted small right">${e.sets.map((set) => setText(set, unit) + (state.showRpe && set.rpe ? ` (effort ${set.rpe})` : '')).join(', ')}</span></li>`).join('')}</ul>${s.notes ? `<p class="muted small">“${esc(s.notes)}”</p>` : ''}<div class="row"><button class="small" data-action="edit-session" data-id="${s.id}">Edit</button><button class="small ghost danger" data-action="delete-session" data-id="${s.id}">Delete</button></div>` : ''}</section>`;
  }).join('');
}

function viewStrength() {
  const sessions = [...state.sessions].sort((a, b) => a.date - b.date);
  const counts = new Map();
  sessions.forEach((s) => s.exercises.forEach((e) => counts.set(e.name, (counts.get(e.name) || 0) + 1)));
  const names = [...counts.keys()].sort();
  if (!names.length) return '<div class="empty">Finish a workout to see how your strength changes.</div>';
  // Open on the exercise with the most data.
  if (!counts.has(ui.progressExercise)) ui.progressExercise = names.reduce((a, b) => (counts.get(b) > counts.get(a) ? b : a));
  const name = ui.progressExercise;
  const picker = `<label>Exercise<select data-bind="progress-ex">${names.map((n) => `<option value="${esc(n)}" ${n === name ? 'selected' : ''}>${isCindyName(n) ? 'Cindy' : esc(n)}</option>`).join('')}</select></label>`;
  const card = (label, points, best) => `<section class="card">${picker}<p class="big-number">${best} <small>best so far</small></p><p class="muted small">${label}</p>${chart(points)}</section>`;

  if (isCindyName(name)) {
    const attempts = sessions.filter((s) => isCindyName(s.dayName) && s.cindyRounds !== null && s.cindyRounds !== undefined);
    if (attempts.length) {
      const reps = (s) => num(s.cindyRounds) * 30 + num(s.cindyExtraReps);
      const best = attempts.reduce((a, b) => (reps(b) > reps(a) ? b : a));
      return card('Rounds in 20 minutes', attempts.map((s) => ({ date: s.date, value: reps(s) / 30 })), `${best.cindyRounds} + ${num(best.cindyExtraReps)}`);
    }
  }
  const logged = sessions.map((s) => ({ s, e: s.exercises.find((x) => x.name === name) })).filter((x) => x.e && x.e.sets.length);
  // Use one measure for the whole chart, so weighted and bodyweight days aren't mixed on one axis.
  const weighted = logged.some(({ e }) => e.sets.some((set) => num(set.weight) > 0));
  const score = (set, unit) => (weighted ? (num(set.weight) > 0 ? e1rm(convertWeight(set.weight, unit, state.unit), num(set.reps)) : 0) : num(set.reps));
  const points = [];
  let best = null;
  for (const { s, e } of logged) {
    const unit = s.unit || state.unit;
    const value = Math.max(...e.sets.map((set) => score(set, unit)));
    if (weighted && !value) continue;
    points.push({ date: s.date, value });
    for (const set of e.sets) {
      if (!best || score(set, unit) > best.score) best = { score: score(set, unit), text: num(set.weight) > 0 ? `${fmtMacro(convertWeight(set.weight, unit, state.unit))} ${state.unit} × ${set.reps}` : `${set.reps} ${/\bsec/i.test(name) ? 'seconds' : 'reps'}` };
    }
  }
  return card(weighted ? `Estimated most added weight you could move for one rep (${state.unit})` : 'Best set in each workout', points, best.text);
}

function viewBody() {
  const list = [...state.measurements].sort((a, b) => a.date - b.date);
  const first = list[0];
  const latest = list[list.length - 1];
  const change = list.length > 1 ? Number(latest.weight) - Number(first.weight) : null;
  const waist = [...list].reverse().find((m) => m.waist);
  return `<section class="card"><h3>Body weight</h3>${latest ? `<p class="big-number">${fmtMacro(latest.weight)} <small>kg${change === null ? '' : ` · ${change > 0 ? '+' : ''}${change.toFixed(1)} kg since ${fmtDate(first.date)}`}</small></p>${chart(list.map((m) => ({ date: m.date, value: Number(m.weight) })), 'Add your weight on another day to see a trend.')}` : ''}
      <form id="measurement-form" class="form-inline"><label>Weight today (kg)<input name="weight" type="number" inputmode="decimal" min="30" max="300" step="any" required placeholder="${latest ? latest.weight : ''}"></label><label>Waist (cm, optional)<input name="waist" type="number" inputmode="decimal" min="30" max="250" step="any" placeholder="${waist ? waist.waist : ''}"></label><button class="primary" type="submit">Save</button></form></section>
    ${currentUser ? `<section class="card"><h3>Progress photos</h3><p class="muted small">Only you can see these.</p><form id="photo-form" class="form-inline"><label>Photo (up to 10 MB)<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required></label><label>Note (optional)<input name="notes" maxlength="160" placeholder="e.g. front"></label><button class="primary" type="submit">Upload</button></form>
      <div class="photo-grid">${ui.photosBusy ? '<p class="muted small">Loading photos…</p>' : ui.photos.map((photo) => `<article class="photo-card"><img src="${esc(photo.url)}" loading="lazy" alt="${esc(photo.notes || 'Progress photo')}"><div class="row between"><span class="muted small">${fmtDate(`${photo.captured_at}T12:00:00`)}${photo.notes ? ` · ${esc(photo.notes)}` : ''}</span><button class="small ghost danger" data-action="delete-photo" data-id="${photo.id}" data-path="${esc(photo.storage_path)}">Delete</button></div></article>`).join('') || '<p class="muted small">No photos yet.</p>'}</div></section>` : ''}`;
}

function chart(points, emptyText = 'Do this in one more workout to see a trend line.') {
  if (points.length < 2) return `<p class="muted small">${emptyText}</p>`;
  const W = 320, H = 160, pad = { l: 34, r: 10, t: 10, b: 22 };
  const vals = points.map((p) => p.value);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (min === max) { min -= 1; max += 1; }
  const x = (i) => pad.l + (i * (W - pad.l - pad.r)) / (points.length - 1);
  const y = (v) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const ticks = [min, (min + max) / 2, max];
  const short = (ts) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Progress chart">
      ${ticks.map((t) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}"/>
        <text x="${pad.l - 4}" y="${y(t) + 3}" text-anchor="end">${max - min < 6 ? t.toFixed(1) : Math.round(t)}</text>`).join('')}
      <path class="line" d="${path}"/>
      ${points.map((p, i) => `<circle class="dot" cx="${x(i)}" cy="${y(p.value)}" r="3"><title>${short(p.date)}: ${fmtMacro(p.value)}</title></circle>`).join('')}
      <text x="${pad.l}" y="${H - 6}">${short(points[0].date)}</text>
      <text x="${W - pad.r}" y="${H - 6}" text-anchor="end">${short(points[points.length - 1].date)}</text>
    </svg>`;
}

async function loadProgressPhotos() {
  const userId = currentUser.id;
  ui.photosBusy = true;
  try {
    const { data, error } = await supabase.from('progress_photos')
      .select('id, storage_path, captured_at, notes')
      .eq('user_id', userId)
      .order('captured_at', { ascending: false });
    if (error) throw error;
    const photos = await Promise.all((data || []).map(async (photo) => {
      const { data: signed, error: signedError } = await supabase.storage
        .from('progress-photos')
        .createSignedUrl(photo.storage_path, 3600);
      if (signedError) throw signedError;
      return { ...photo, url: signed.signedUrl };
    }));
    if (!currentUser || currentUser.id !== userId) return;
    ui.photos = photos;
  } catch (error) {
    if (currentUser && currentUser.id === userId) toast(`Could not load progress photos: ${error.message}`);
  } finally {
    ui.photosBusy = false;
    ui.photosLoadedFor = userId;
    render();
  }
}

const VIEWS = {
  dashboard: viewDashboard, today: viewToday, plans: viewPlans,
  nutrition: viewNutrition, progress: viewProgress, settings: viewProfile,
};

// Redrawing replaces the buttons, so remember which one had focus (keyboard and screen readers).
function focusSelector() {
  const el = document.activeElement;
  if (!el || !$('#app').contains(el)) return null;
  if (el.id) return `#${el.id}`;
  const data = Object.entries(el.dataset).filter(([k]) => k !== 'path');
  if (!data.length) return null;
  return data.map(([k, v]) => `[data-${k}=${JSON.stringify(v)}]`).join('');
}

function render() {
  const app = $('#app');
  const nav = $('.tabs');
  const signedOut = backendConfigured && (!currentUser || authMode === 'update-password');
  const loading = backendConfigured && !signedOut && !cloudReady;
  nav.hidden = signedOut || loading || !state.profile;
  if (signedOut) {
    app.innerHTML = authBusy && !backendError && !ui.authEmail && authMode === 'login' ? '<div class="empty">Loading…</div>' : viewAuth();
    return;
  }
  if (loading) {
    app.innerHTML = ui.loadFailed ? viewLoadFailed() : '<div class="empty">Loading your data…</div>';
    return;
  }
  const focus = focusSelector();
  app.innerHTML = (backendError ? `<div class="notice" role="status">${esc(backendError)}</div>` : '') +
    (!state.profile ? viewOnboarding() : VIEWS[ui.tab]());
  if (focus) app.querySelector(focus)?.focus({ preventScroll: true });
  if (state.current && state.current.cindyEnd) startAmrapTimer();
  const section = ui.tab === 'plans' ? 'today' : ui.tab;
  nav.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', b.dataset.tab === section);
    if (b.dataset.tab === section) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  if (currentUser && ui.tab === 'progress' && ui.progressTab === 'body' && ui.photosLoadedFor !== currentUser.id && !ui.photosBusy) {
    loadProgressPhotos();
  }
}

/* ---------- Actions ---------- */
const cur = () => state.current;

function setCindyScore(rounds, extra) {
  const workout = cur();
  workout.cindyRounds = rounds;
  workout.cindyExtraReps = extra;
  let entry = workout.exercises.find((e) => isCindyName(e.name));
  if (!entry) {
    entry = { name: 'Cindy', target: '', sets: [{ weight: '', reps: '', rpe: '', restSeconds: 0, done: false }] };
    workout.exercises.push(entry);
  }
  entry.sets[0].reps = rounds;
  entry.sets[0].done = true;
  save();
}

const actions = {
  tab: (el) => {
    ui.tab = el.dataset.tab;
    ui.addMeal = null;
    ui.pick = null;
    if (ui.tab === 'today' && !state.current) ui.selectedDay = null;
    render();
    window.scrollTo(0, 0);
  },
  'progress-tab': (el) => { ui.progressTab = el.dataset.id; render(); },
  'retry-load': () => loadCloudState(),
  'auth-mode': (el) => { ui.authEmail = $('#auth-form [name="email"]')?.value || ui.authEmail; authMode = el.dataset.mode; backendError = ''; authNotice = ''; render(); },
  logout: async () => {
    if (!await ask({ title: 'Sign out?', ok: 'Sign out' })) return;
    if (saveTimer) await pushToCloud(); // don't lose the last change
    const { error } = await supabase.auth.signOut();
    if (error) { toast(`Could not sign out: ${error.message}`); return; }
    currentUser = null;
    cloudReady = false;
    ui.loadFailed = '';
    ui.tab = 'dashboard';
    backendError = '';
    stopRest();
    stopAmrapTimer();
    state = defaultState();
    ui.photos = [];
    ui.photosLoadedFor = null;
    render();
  },

  'pick-day': (el) => { ui.selectedDay = Number(el.dataset.i); render(); },
  'start-next': () => { ui.selectedDay = null; actions.start(); },
  start: () => {
    ui.tab = 'today';
    window.scrollTo(0, 0);
    if (state.current) { render(); return; }
    const plan = activePlan();
    if (!plan || !plan.days.length) { toast('Add a workout day before starting.'); return; }
    const idx = Math.min(ui.selectedDay ?? nextDayIndex(plan), plan.days.length - 1);
    if (!plan.days[idx].exercises.length) { toast('Add an exercise to this day first.'); render(); return; }
    startWorkout(plan, idx);
    render();
  },

  'toggle-set': (el) => {
    const set = cur().exercises[el.dataset.ex].sets[el.dataset.set];
    set.done = !set.done;
    const editing = Boolean(cur().editingSessionId);
    if (set.done && !editing) set.restSeconds = state.restSeconds;
    save();
    render();
    if (!set.done || editing) return;
    const allDone = cur().exercises.every((e) => e.sets.every((s) => s.done));
    if (allDone) { stopRest(); toast('All sets done. Tap Finish when you’re ready.'); } else if (state.restSeconds > 0) startRest(state.restSeconds);
  },
  'step-reps': (el) => {
    const set = cur().exercises[el.dataset.ex].sets[el.dataset.set];
    set.reps = Math.max(0, num(set.reps) + Number(el.dataset.by));
    save(); render();
  },
  effort: (el) => {
    cur().exercises[el.dataset.ex].sets.forEach((set) => { set.rpe = el.dataset.value; });
    save(); render();
  },
  'cindy-start': async () => {
    if (cur().cindyEnd && !await ask({ title: 'Restart the 20-minute clock?', ok: 'Restart' })) return;
    unlockAudio();
    amrapClock.warned = false;
    cur().cindyEnd = Date.now() + 20 * 60 * 1000;
    save(); render();
  },
  'cindy-round': (el) => {
    setCindyScore(Math.max(0, num(cur().cindyRounds) + Number(el.dataset.by)), cur().cindyExtraReps);
    render();
  },
  'add-set': (el) => {
    const sets = cur().exercises[el.dataset.ex].sets;
    const last = sets[sets.length - 1];
    sets.push({ weight: last ? last.weight : '', reps: last ? last.reps : '', rpe: '', restSeconds: state.restSeconds, done: false });
    save(); render();
  },
  'remove-set': (el) => {
    const sets = cur().exercises[el.dataset.ex].sets;
    if (sets.length > 1) sets.pop();
    save(); render();
  },
  'remove-exercise': async (el) => {
    const e = cur().exercises[el.dataset.ex];
    if (!await ask({ title: `Remove ${e.name}?`, text: 'Only from this workout. Your plan stays the same.', ok: 'Remove', danger: true })) return;
    cur().exercises.splice(el.dataset.ex, 1);
    save(); render();
  },
  'add-exercise': async () => {
    const name = await ask({ title: 'Add exercise', ok: 'Add', field: { label: 'Exercise name', placeholder: 'e.g. Pull-up', list: true } });
    if (!name || !cur()) return;
    const last = lastPerformance(name);
    cur().exercises.push({
      name, target: '',
      sets: [0, 1, 2].map(() => ({
        weight: last && num(last.weight) > 0 ? Number(convertWeight(last.weight, last.unit, cur().unit || state.unit).toFixed(2)) : '',
        reps: last ? last.reps : '',
        rpe: '',
        restSeconds: state.restSeconds,
        done: false,
      })),
    });
    save(); render();
  },
  discard: async () => {
    const editing = Boolean(cur().editingSessionId);
    if (!await ask(editing
      ? { title: 'Cancel editing?', text: 'The saved workout stays as it was.', ok: 'Cancel editing', cancel: 'Keep editing' }
      : { title: 'Discard this workout?', text: 'Nothing from it will be saved.', ok: 'Discard', cancel: 'Keep training', danger: true })) return;
    state.current = null;
    stopRest();
    stopAmrapTimer();
    save(); render();
  },
  finish: () => finishWorkout(),

  'rest-add': () => { rest.end += 15000; tickRest(); },
  'rest-skip': () => stopRest(),

  'use-plan': (el) => {
    state.activePlanId = el.dataset.id;
    ui.selectedDay = null;
    save(); render();
    toast('You’re now using this plan');
  },
  'edit-plan': (el) => {
    ui.editingPlan = clone(state.plans.find((p) => p.id === el.dataset.id));
    ui.planBefore = JSON.stringify(ui.editingPlan);
    render();
    window.scrollTo(0, 0);
  },
  'copy-plan': (el) => {
    const copy = clone(state.plans.find((p) => p.id === el.dataset.id));
    copy.id = uid();
    copy.name += ' (copy)';
    state.plans.push(copy);
    save(); render();
  },
  'delete-plan': async (el) => {
    const p = state.plans.find((x) => x.id === el.dataset.id);
    if (!await ask({ title: `Delete “${p.name}”?`, text: 'Your finished workouts are kept.', ok: 'Delete plan', danger: true })) return;
    state.plans = state.plans.filter((x) => x.id !== p.id);
    if (state.activePlanId === p.id) state.activePlanId = state.plans[0].id;
    ui.selectedDay = null;
    save(); render();
  },
  'new-plan': () => {
    ui.editingPlan = { id: uid(), name: 'My plan', days: [{ name: 'Day 1', exercises: [ex('', 3, 10)] }] };
    ui.planBefore = JSON.stringify(ui.editingPlan);
    render();
    window.scrollTo(0, 0);
  },

  'ed-add-day': () => {
    ui.editingPlan.days.push({ name: `Day ${ui.editingPlan.days.length + 1}`, exercises: [ex('', 3, 10)] });
    render();
  },
  'ed-remove-day': async (el) => {
    const day = ui.editingPlan.days[el.dataset.day];
    if (day.exercises.some((e) => e.name.trim()) && !await ask({ title: `Remove ${day.name || 'this day'}?`, ok: 'Remove day', danger: true })) return;
    ui.editingPlan.days.splice(el.dataset.day, 1);
    render();
  },
  'ed-add-ex': (el) => { ui.editingPlan.days[el.dataset.day].exercises.push(ex('', 3, 10)); render(); },
  'ed-remove-ex': (el) => { ui.editingPlan.days[el.dataset.day].exercises.splice(el.dataset.x, 1); render(); },
  'ed-cancel': async () => {
    if (JSON.stringify(ui.editingPlan) !== ui.planBefore && !await ask({ title: 'Leave without saving?', text: 'Your changes to this plan will be lost.', ok: 'Leave', cancel: 'Keep editing', danger: true })) return;
    ui.editingPlan = null;
    render();
  },
  'ed-save': () => {
    const p = ui.editingPlan;
    p.name = p.name.trim() || 'My plan';
    p.days = p.days
      .map((d, i) => ({
        name: d.name.trim() || `Day ${i + 1}`,
        exercises: d.exercises
          .filter((e) => e.name.trim())
          .map((e) => ({ name: e.name.trim(), sets: Math.max(1, parseInt(e.sets, 10) || 1), reps: String(e.reps).trim() || '10' })),
      }));
    if (!p.days.length) { toast('Add at least one day.'); return; }
    const i = state.plans.findIndex((x) => x.id === p.id);
    if (i >= 0) state.plans[i] = p; else state.plans.push(p);
    ui.editingPlan = null;
    ui.selectedDay = null;
    save(); render();
    toast('Plan saved');
  },

  'toggle-session': (el) => {
    const id = el.dataset.id;
    if (ui.expanded.has(id)) ui.expanded.delete(id); else ui.expanded.add(id);
    render();
  },
  'delete-session': async (el) => {
    if (!await ask({ title: 'Delete this workout?', text: 'This can’t be undone.', ok: 'Delete', danger: true })) return;
    state.sessions = state.sessions.filter((s) => s.id !== el.dataset.id);
    save(); render();
  },
  'edit-session': (el) => {
    const session = state.sessions.find((item) => item.id === el.dataset.id);
    if (!session) return;
    if (state.current) { toast('Finish or discard your current workout first.'); return; }
    state.current = {
      id: session.id, planId: session.planId, dayIdx: 0, dayName: session.dayName,
      start: Date.now(), date: session.date, end: session.end, unit: session.unit || state.unit,
      editingSessionId: session.id, notes: session.notes || '',
      cindyEnd: null,
      cindyRounds: session.cindyRounds ?? '',
      cindyExtraReps: session.cindyExtraReps ?? '',
      exercises: session.exercises.map((exercise) => ({
        name: exercise.name, target: '',
        sets: exercise.sets.map((set) => ({ ...set, restSeconds: set.restSeconds || 0, done: true })),
      })),
    };
    ui.tab = 'today';
    save(); render();
    window.scrollTo(0, 0);
  },

  'food-day': (el) => {
    const day = shiftDay(foodDate(), Number(el.dataset.by));
    ui.foodDate = day >= dayKey() ? null : day;
    render();
  },
  'add-food': (el) => {
    ui.tab = 'nutrition';
    ui.addMeal = el.dataset.meal || mealForNow();
    ui.pick = null;
    ui.foodResults = [];
    ui.foodSearch = '';
    ui.foodMessage = '';
    ui.foodBusy = false;
    foodRequest++;
    if (!el.dataset.meal) ui.foodDate = null;
    render();
    window.scrollTo(0, 0);
  },
  'food-back': () => {
    if (ui.pick && ui.addMeal) ui.pick = null; // back to the search results
    else { ui.pick = null; ui.addMeal = null; }
    render();
    window.scrollTo(0, 0);
  },
  'pick-food': (el) => {
    const food = ui.foodChoices[Number(el.dataset.i)];
    if (!food) return;
    ui.pick = food;
    ui.pickGrams = Math.round(food.grams || 100);
    render();
    window.scrollTo(0, 0);
  },
  'quick-grams': (el) => {
    ui.pickGrams = Number(el.dataset.g);
    $('#pick-grams').value = ui.pickGrams;
    $('#pick-summary').innerHTML = pickSummary();
  },
  'edit-food': (el) => {
    const entry = state.foodEntries.find((item) => item.id === el.dataset.id);
    if (!entry) return;
    const grams = num(entry.grams) || 100;
    ui.addMeal = null;
    ui.pick = {
      entryId: entry.id, name: entry.name, meal: entry.meal,
      ...Object.fromEntries(['calories', 'protein', 'carbs', 'fat'].map((k) => [k, num(entry[k]) / grams * 100])),
    };
    ui.pickGrams = grams;
    render();
    window.scrollTo(0, 0);
  },
  'delete-food': (el) => {
    state.foodEntries = state.foodEntries.filter((entry) => entry.id !== el.dataset.id);
    ui.pick = null;
    save(); render(); toast('Removed from your log');
  },
  'save-meal': async (el) => {
    const items = dayFoods(foodDate()).filter((entry) => entry.meal === el.dataset.meal);
    if (!items.length) return;
    const name = await ask({ title: 'Save as a meal', text: 'You can log all of these again in one tap.', ok: 'Save', field: { label: 'Meal name', placeholder: 'e.g. My usual breakfast' } });
    if (!name) return;
    state.savedMeals.push({
      id: uid(), name, meal: el.dataset.meal,
      items: items.map(({ name: foodName, grams, calories, protein, carbs, fat, source }) => ({ name: foodName, grams, calories, protein, carbs, fat, source })),
    });
    save(); render(); toast('Meal saved');
  },
  'use-saved-meal': (el) => {
    const meal = state.savedMeals.find((item) => item.id === el.dataset.id);
    if (!meal) return;
    state.foodEntries.push(...meal.items.map((item) => ({
      ...clone(item), id: uid(), date: foodDate(), meal: ui.addMeal || meal.meal || 'Snack',
    })));
    ui.addMeal = null;
    save(); render(); toast(`${meal.name} added`);
    window.scrollTo(0, 0);
  },
  'delete-saved-meal': async (el) => {
    if (!await ask({ title: 'Delete this saved meal?', text: 'Food you already logged stays in your log.', ok: 'Delete', danger: true })) return;
    state.savedMeals = state.savedMeals.filter((item) => item.id !== el.dataset.id);
    save(); render();
  },
  'delete-photo': async (el) => {
    if (!await ask({ title: 'Delete this photo?', text: 'This can’t be undone.', ok: 'Delete', danger: true })) return;
    const userId = currentUser.id;
    const { error: storageError } = await supabase.storage
      .from('progress-photos')
      .remove([el.dataset.path]);
    if (storageError) { toast(`Could not delete photo: ${storageError.message}`); return; }
    const { error } = await supabase.from('progress_photos')
      .delete()
      .eq('id', el.dataset.id)
      .eq('user_id', userId);
    if (error) { toast(`Photo file deleted, but its record could not be removed: ${error.message}`); return; }
    ui.photosLoadedFor = null;
    ui.photos = [];
    render(); toast('Progress photo deleted');
  },

  export: () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `workout-backup-${dayKey()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  },
  import: () => $('#import-file').click(),
  reset: async () => {
    if (!await ask({ title: 'Delete all your data?', text: 'This removes your workouts, food log, plans, measurements, photos and profile. It can’t be undone.', ok: 'Delete everything', danger: true })) return;
    if (currentUser) {
      const { data: photos, error: photoLoadError } = await supabase.from('progress_photos')
        .select('storage_path')
        .eq('user_id', currentUser.id);
      if (photoLoadError) { toast(`Could not reset photo data: ${photoLoadError.message}`); return; }
      if (photos.length) {
        const { error } = await supabase.storage.from('progress-photos')
          .remove(photos.map((photo) => photo.storage_path));
        if (error) { toast(`Could not delete progress photos: ${error.message}`); return; }
      }
      const { error: photosError } = await supabase.from('progress_photos')
        .delete()
        .eq('user_id', currentUser.id);
      if (photosError) { toast(`Could not remove photo records: ${photosError.message}`); return; }
      const { error: profileError } = await supabase.from('profiles')
        .delete()
        .eq('user_id', currentUser.id);
      if (profileError) { toast(`Could not remove profile: ${profileError.message}`); return; }
    }
    state = defaultState();
    stopRest();
    stopAmrapTimer();
    ui.photos = [];
    ui.photosLoadedFor = null;
    ui.tab = 'dashboard';
    save(); render();
    toast('All your data was deleted');
  },
};

const binds = {
  weight: (el) => { cur().exercises[el.dataset.ex].sets[el.dataset.set].weight = el.value; save(); },
  reps: (el) => { cur().exercises[el.dataset.ex].sets[el.dataset.set].reps = el.value; save(); },
  rpe: (el) => { cur().exercises[el.dataset.ex].sets[el.dataset.set].rpe = el.value; save(); },
  'session-notes': (el) => { cur().notes = el.value; save(); },
  'cindy-extra': (el) => setCindyScore(num(cur().cindyRounds), el.value),
  'pick-grams': (el) => { ui.pickGrams = el.value; $('#pick-summary').innerHTML = pickSummary(); },
  'ed-plan-name': (el) => { ui.editingPlan.name = el.value; },
  'ed-day-name': (el) => { ui.editingPlan.days[el.dataset.day].name = el.value; },
  'ed-ex-name': (el) => { ui.editingPlan.days[el.dataset.day].exercises[el.dataset.x].name = el.value; },
  'ed-ex-sets': (el) => { ui.editingPlan.days[el.dataset.day].exercises[el.dataset.x].sets = el.value; },
  'ed-ex-reps': (el) => { ui.editingPlan.days[el.dataset.day].exercises[el.dataset.x].reps = el.value; },
  'progress-ex': (el) => { ui.progressExercise = el.value; render(); },
  unit: (el) => { state.unit = el.value; save(); toast('Saved'); },
  'show-rpe': (el) => { state.showRpe = Boolean(el.value); save(); toast('Saved'); },
  rest: (el) => { state.restSeconds = Math.max(0, parseInt(el.value, 10) || 0); save(); toast('Saved'); },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (el && !el.disabled && actions[el.dataset.action]) actions[el.dataset.action](el);
});

document.addEventListener('submit', async (e) => {
  const form = e.target;
  if (form.id === 'auth-form') {
    e.preventDefault();
    const formData = new FormData(form);
    ui.authEmail = String(formData.get('email') || ui.authEmail || '');
    authBusy = true;
    backendError = '';
    authNotice = '';
    render();
    try {
      if (authMode === 'update-password') {
        const { error } = await supabase.auth.updateUser({ password: String(formData.get('password')) });
        if (error) throw error;
        const { error: signOutError } = await supabase.auth.signOut();
        if (signOutError) throw signOutError;
        currentUser = null;
        state = defaultState();
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
        authMode = 'login';
        cloudReady = false;
        authNotice = 'Your password has been updated. Sign in with your new password.';
      } else if (authMode === 'recovery') {
        const { error } = await supabase.auth.resetPasswordForEmail(String(formData.get('email')), {
          redirectTo: window.location.href,
        });
        if (error) throw error;
        authNotice = 'If that account exists, a password reset email has been sent.';
      } else if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: String(formData.get('email')),
          password: String(formData.get('password')),
          options: {
            emailRedirectTo: new URL(import.meta.env.BASE_URL, window.location.origin).toString(),
          },
        });
        if (error) throw error;
        if (data.session) {
          currentUser = data.user;
          state = defaultState();
          ui.photos = [];
          ui.photosLoadedFor = null;
        } else {
          authNotice = 'Account created. Check your email to confirm the account, then sign in.';
          authMode = 'login';
        }
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: String(formData.get('email')),
          password: String(formData.get('password')),
        });
        if (error) throw error;
        currentUser = data.user;
        ui.photos = [];
        ui.photosLoadedFor = null;
      }
    } catch (error) {
      backendError = error.message || 'Authentication failed. Please try again.';
    } finally {
      authBusy = false;
      render();
    }
    if (currentUser && authMode !== 'update-password' && !cloudReady) await loadCloudState();
    return;
  }
  if (form.id === 'profile-form') {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const age = num(values.age);
    const height = num(values.height);
    const weight = num(values.weight);
    if (age < 13 || age > 100 || height < 100 || height > 250 || weight < 30 || weight > 300) {
      toast('Check age, height, and weight values.');
      return;
    }
    const isNewProfile = !state.profile;
    const oldWeight = isNewProfile ? null : num(state.profile.weight);
    state.activityLevel = num(values.activity) || state.activityLevel;
    state.profile = {
      ...state.profile,
      name: String(values.name).trim(), age, gender: values.gender, height, weight,
      goal: values.goal, experience: values.experience, frequency: values.frequency,
      pullups: num(values.pullups), pushups: num(values.pushups), dips: num(values.dips),
      diet: String(values.diet || '').trim(), equipment: String(values.equipment || '').trim(),
    };
    if (isNewProfile ? !state.measurements.length : weight !== oldWeight) {
      state.measurements.push({ id: uid(), date: Date.now(), weight, waist: null });
    }
    if (isNewProfile) ui.tab = 'dashboard';
    ui.openDetails.delete('profile');
    save();
    render();
    window.scrollTo(0, 0);
    toast(isNewProfile ? 'You’re all set!' : 'Profile saved');
    return;
  }
  if (form.id === 'food-search-form') {
    e.preventDefault();
    await searchFoods(form.querySelector('[name="query"]').value.trim());
    return;
  }
  if (form.id === 'custom-food-form') {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const food = {
      id: uid(), name: String(values.name).trim(),
      calories: num(values.calories), protein: num(values.protein), carbs: num(values.carbs), fat: num(values.fat),
    };
    if (!food.name) { toast('Give the food a name.'); return; }
    state.customFoods.push(food);
    ui.openDetails.delete('custom-food');
    ui.pick = { ...food, source: 'Custom food estimate' };
    ui.pickGrams = 100;
    save(); render();
    window.scrollTo(0, 0);
    return;
  }
  if (form.id === 'pick-form') {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const grams = num(values.grams);
    if (grams <= 0 || grams > 5000) { toast('Enter an amount from 1 to 5000 grams.'); return; }
    const amounts = { grams, meal: values.meal, ...scaleFood(ui.pick, grams) };
    const existing = state.foodEntries.find((entry) => entry.id === ui.pick.entryId);
    if (existing) Object.assign(existing, amounts);
    else state.foodEntries.push({ id: uid(), date: foodDate(), name: ui.pick.name, source: ui.pick.source, ...amounts });
    ui.pick = null;
    ui.addMeal = null;
    save(); render();
    window.scrollTo(0, 0);
    toast(existing ? 'Changes saved' : `Added to ${values.meal.toLowerCase()}`);
    return;
  }
  if (form.id === 'meal-plan-form') {
    e.preventDefault();
    const formData = new FormData(form);
    state.mealPlan = Object.fromEntries(['Breakfast', 'Lunch', 'Dinner', 'Snack']
      .map((slot) => [slot, String(formData.get(slot) || '')]));
    save(); render(); toast('Meal plan updated');
    return;
  }
  if (form.id === 'measurement-form') {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const weight = num(values.weight);
    if (weight < 30 || weight > 300) { toast('Enter a body weight between 30 and 300 kg.'); return; }
    state.measurements.push({ id: uid(), date: Date.now(), weight, waist: num(values.waist) || null });
    state.profile.weight = weight;
    save(); render(); toast('Measurement saved');
    return;
  }
  if (form.id === 'photo-form') {
    e.preventDefault();
    const file = form.querySelector('input[name="photo"]').files[0];
    if (!currentUser || !file) { toast('Sign in and choose a photo to upload.'); return; }
    const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    const extension = extensions[file.type];
    if (!extension || file.size > 10 * 1024 * 1024) {
      toast('Choose a JPG, PNG, or WebP image smaller than 10 MB.');
      return;
    }
    const userId = currentUser.id;
    const path = `${userId}/${uid()}.${extension}`;
    const notes = String(new FormData(form).get('notes') || '').trim();
    const { error: uploadError } = await supabase.storage.from('progress-photos').upload(path, file, {
      contentType: file.type,
      upsert: false,
    });
    if (uploadError) { toast(`Photo upload failed: ${uploadError.message}`); return; }
    const { error: recordError } = await supabase.from('progress_photos').insert({
      user_id: userId,
      storage_path: path,
      captured_at: dayKey(),
      notes,
    });
    if (recordError) {
      const { error: cleanupError } = await supabase.storage.from('progress-photos').remove([path]);
      toast(cleanupError
        ? `Photo record failed: ${recordError.message}. Cleanup also failed: ${cleanupError.message}`
        : `Photo record failed: ${recordError.message}`);
      return;
    }
    ui.photosLoadedFor = null;
    ui.photos = [];
    render();
    toast('Photo saved');
  }
});

document.addEventListener('input', (e) => {
  const fn = binds[e.target.dataset.bind];
  if (fn && e.target.tagName !== 'SELECT') fn(e.target);
});
document.addEventListener('change', (e) => {
  const fn = binds[e.target.dataset.bind];
  if (fn && e.target.tagName === 'SELECT') fn(e.target);
  if (e.target.id === 'import-file' && e.target.files[0]) {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = JSON.parse(reader.result);
        if (!Array.isArray(data.plans) || !Array.isArray(data.sessions)) throw new Error('bad file');
        if (!await ask({ title: 'Restore this backup?', text: 'It replaces everything currently in the app.', ok: 'Restore', danger: true })) return;
        state = { ...defaultState(), ...data };
        save(); render();
        toast('Backup restored');
      } catch {
        toast('That file isn’t a FORMA backup.');
      }
    };
    reader.readAsText(e.target.files[0]);
    e.target.value = '';
  }
});

document.addEventListener('toggle', (e) => {
  const id = e.target.dataset?.details;
  if (!id) return;
  if (e.target.open) ui.openDetails.add(id); else ui.openDetails.delete(id);
}, true);

// Upload straight away if the app is closed or put in the background.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && saveTimer) pushToCloud();
});

let loadingFor = null;
async function loadCloudState() {
  if (!supabase || !currentUser || loadingFor === currentUser.id) return;
  const userId = currentUser.id;
  loadingFor = userId;
  cloudReady = false;
  ui.loadFailed = '';
  render();
  let data = null;
  let error = null;
  try {
    ({ data, error } = await supabase.from('user_app_data')
      .select('payload, updated_at')
      .eq('user_id', userId)
      .maybeSingle());
  } catch (caught) {
    error = caught;
  }
  if (loadingFor === userId) loadingFor = null;
  if (!currentUser || currentUser.id !== userId) return;
  if (error) {
    // Stop here: showing an empty app would let new entries overwrite the saved data.
    ui.loadFailed = error.message || 'Connection problem';
    render();
    return;
  }
  // Changes that never reached the cloud from this device win if they are newer.
  const pending = Number(localStorage.getItem(pendingKey(userId))) || 0;
  let unsynced = null;
  if (pending && (!data || pending > Date.parse(data.updated_at))) {
    try { unsynced = JSON.parse(localStorage.getItem(cacheKey(userId))); } catch { /* unreadable cache: use the cloud copy */ }
  }
  const saved = unsynced || (data && data.payload && typeof data.payload === 'object' ? data.payload : {});
  state = { ...defaultState(), ...saved };
  cloudReady = true;
  backendError = '';
  if (unsynced) save();
  else localStorage.setItem(cacheKey(userId), JSON.stringify(state));
  render();
}

async function initializeAuth() {
  if (!supabase) { render(); return; }
  authBusy = true;
  render();
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    backendError = error.message;
    authBusy = false;
    render();
    return;
  }
  currentUser = data.session ? data.session.user : null;
  ui.photos = [];
  ui.photosLoadedFor = null;
  authBusy = false;
  if (currentUser) await loadCloudState();
  else render();
  supabase.auth.onAuthStateChange((_event, session) => {
    const user = session ? session.user : null;
    if (user && (!currentUser || currentUser.id !== user.id)) {
      currentUser = user;
      ui.photos = [];
      ui.photosLoadedFor = null;
      cloudReady = false;
      setTimeout(loadCloudState, 0);
    } else if (!user && currentUser) {
      currentUser = null;
      cloudReady = false;
      state = defaultState();
      ui.photos = [];
      ui.photosLoadedFor = null;
      render();
    }
  });
}

initializeAuth();
