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
const save = () => {
  const cacheKey = currentUser ? `${STORAGE_KEY}:${currentUser.id}` : STORAGE_KEY;
  localStorage.setItem(cacheKey, JSON.stringify(state));
  if (!supabase || !currentUser) return;
  const userId = currentUser.id;
  const payload = clone(state);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const { error: dataError } = await supabase.from('user_app_data').upsert({
      user_id: userId,
      payload,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' });
    let profileError = null;
    if (!dataError && payload.profile) {
      const { error } = await supabase.from('profiles').upsert({
        user_id: userId,
        display_name: payload.profile.name,
        age: payload.profile.age,
        gender: payload.profile.gender,
        height_cm: payload.profile.height,
        weight_kg: payload.profile.weight,
        goal: payload.profile.goal,
        profile_data: payload.profile,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
      profileError = error;
    }
    const error = dataError || profileError;
    if (error) {
      if (currentUser && currentUser.id === userId) {
        backendError = error.message;
        render();
        toast('Cloud save failed. Your changes remain in this device cache.');
      }
    } else {
      backendError = '';
    }
  }, 450);
};

// UI-only state (not persisted)
const ui = {
  tab: 'dashboard',
  selectedDay: null,
  editingPlan: null,
  progressExercise: null,
  expanded: new Set(),
  authView: 'login',
  foodResults: [],
  foodSearch: '',
  foodBusy: false,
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
      const best = e.sets.reduce((currentBest, set) => (num(set.weight) > num(currentBest.weight) ? set : currentBest), e.sets[0]);
      return { ...best, unit: state.sessions[i].unit || state.unit };
    }
  }
  return null;
}

function startWorkout(plan, dayIdx) {
  const day = plan.days[dayIdx];
  state.current = {
    id: uid(),
    planId: plan.id,
    dayIdx,
    dayName: day.name,
    start: Date.now(),
    exercises: day.exercises.map((e) => {
      const last = lastPerformance(e.name);
      const reps = parseInt(e.reps, 10) || '';
      return {
        name: e.name,
        target: `${e.sets} × ${e.reps}`,
        sets: Array.from({ length: Math.max(1, e.sets) }, () => ({
          weight: last && num(last.weight) > 0 ? Number(convertWeight(last.weight, last.unit, state.unit).toFixed(2)) : '',
          reps,
          rpe: '',
          restSeconds: state.restSeconds,
          done: false,
        })),
      };
    }),
    notes: '',
    cindyRounds: '',
    cindyExtraReps: '',
    unit: state.unit,
    cindyEnd: /cindy/i.test(day.name) ? Date.now() + 20 * 60 * 1000 : null,
  };
  save();
}

function finishWorkout() {
  const cur = state.current;
  if (/cindy/i.test(cur.dayName)) {
    const rounds = Number(cur.cindyRounds);
    const extra = Number(cur.cindyExtraReps);
    if (cur.cindyRounds === '' || cur.cindyExtraReps === '' ||
        !Number.isInteger(rounds) || rounds < 0 || !Number.isInteger(extra) || extra < 0 || extra > 29) {
      toast('Enter completed Cindy rounds and 0–29 additional reps before finishing.');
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
    toast('Check completed sets: weight and reps must be non-negative and RPE must be 1–10.');
    return;
  }
  const exercises = cur.exercises
    .map((e) => ({ name: e.name, sets: e.sets.filter((s) => s.done).map(({ weight, reps, rpe, restSeconds }) => ({ weight: num(weight), reps: num(reps), rpe: num(rpe), restSeconds: num(restSeconds) })) }))
    .filter((e) => e.sets.length);

  if (!exercises.length) {
    if (!confirm('No sets are ticked as done. Discard this workout?')) return;
    state.current = null;
    stopAmrapTimer();
    save();
    render();
    return;
  }

  const savedSession = {
    id: cur.id,
    date: cur.date || cur.start,
    end: Date.now(),
    planId: cur.planId,
    dayName: cur.dayName,
    unit: cur.unit || state.unit,
    exercises,
    notes: cur.notes || '',
    cindyRounds: cur.cindyRounds === '' ? null : num(cur.cindyRounds),
    cindyExtraReps: cur.cindyExtraReps === '' ? null : num(cur.cindyExtraReps),
  };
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
  toast('Workout saved 💪');
  ui.tab = 'history';
  render();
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
      toast('Cindy time is up. Save your score.');
    }
  }
}

function startAmrapTimer() {
  if (!state.current || !state.current.cindyEnd) return;
  amrapClock.warned = false;
  clearInterval(amrapClock.interval);
  amrapClock.interval = setInterval(updateAmrapTimer, 1000);
  updateAmrapTimer();
}

function stopAmrapTimer() {
  clearInterval(amrapClock.interval);
  amrapClock.interval = null;
}

function startRest(seconds) {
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
    toast('Rest over — next set!');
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
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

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

function dayFoods(date = new Date().toISOString().slice(0, 10)) {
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
  return `<div class="macro-row"><div class="row between"><span>${label}</span><span>${fmtNum(amount)} / ${fmtNum(target)} ${unit}</span></div><div class="progress-track"><span style="width:${pct}%"></span></div></div>`;
}

function viewAuth() {
  const isRecovery = authMode === 'recovery';
  const isPasswordUpdate = authMode === 'update-password';
  return `<section class="auth-shell"><form class="auth-card" id="auth-form">
    <div class="eyebrow">CALISTHENICS · NUTRITION · PROGRESS</div><h1>${isRecovery ? 'Reset password' : isPasswordUpdate ? 'Choose a new password' : authMode === 'signup' ? 'Create account' : 'Welcome back'}</h1>
    <p class="muted">${isRecovery ? 'We’ll email you a secure password reset link.' : isPasswordUpdate ? 'Use at least 8 characters for your new password.' : 'Your training data is private to your account.'}</p>
    ${!isPasswordUpdate ? '<label>Email<input name="email" type="email" autocomplete="email" required></label>' : ''}
    ${!isRecovery ? `<label>${isPasswordUpdate ? 'New password' : 'Password'}<input name="password" type="password" autocomplete="${isPasswordUpdate ? 'new-password' : 'current-password'}" minlength="8" required></label>` : ''}
    ${backendError ? `<p class="error">${esc(backendError)}</p>` : ''}
    <button class="primary block" type="submit" ${authBusy ? 'disabled' : ''}>${authBusy ? 'Please wait…' : isRecovery ? 'Send reset link' : isPasswordUpdate ? 'Update password' : authMode === 'signup' ? 'Create account' : 'Sign in'}</button>
    <div class="auth-links">${isRecovery || isPasswordUpdate ? '<button type="button" class="link-button" data-action="auth-mode" data-mode="login">Back to sign in</button>' : authMode === 'signup' ? '<button type="button" class="link-button" data-action="auth-mode" data-mode="login">Already have an account? Sign in</button>' : '<button type="button" class="link-button" data-action="auth-mode" data-mode="signup">Create an account</button><button type="button" class="link-button" data-action="auth-mode" data-mode="recovery">Forgot password?</button>'}</div>
  </form></section>`;
}

function profileForm(profile = {}) {
  return `<div class="form-grid">
    <label>Name<input name="name" value="${esc(profile.name || '')}" required maxlength="80"></label>
    <label>Age<input name="age" type="number" min="13" max="100" value="${esc(profile.age || '')}" required></label>
    <label>Gender for BMR estimate<select name="gender" required><option value="">Select</option><option value="female" ${profile.gender === 'female' ? 'selected' : ''}>Female</option><option value="male" ${profile.gender === 'male' ? 'selected' : ''}>Male</option><option value="other" ${profile.gender === 'other' ? 'selected' : ''}>Other / prefer not to say</option></select></label>
    <label>Height (cm)<input name="height" type="number" min="100" max="250" value="${esc(profile.height || '')}" required></label>
    <label>Weight (kg)<input name="weight" type="number" min="30" max="300" step="0.1" value="${esc(profile.weight || '')}" required></label>
    <label>Goal<select name="goal"><option value="fat_loss" ${profile.goal === 'fat_loss' ? 'selected' : ''}>Fat loss</option><option value="muscle_gain" ${profile.goal === 'muscle_gain' ? 'selected' : ''}>Muscle gain</option><option value="maintenance" ${!profile.goal || profile.goal === 'maintenance' ? 'selected' : ''}>Maintenance</option><option value="performance" ${profile.goal === 'performance' ? 'selected' : ''}>Athletic performance</option></select></label>
    <label>Training experience<select name="experience"><option value="beginner" ${profile.experience === 'beginner' ? 'selected' : ''}>Beginner</option><option value="intermediate" ${profile.experience === 'intermediate' ? 'selected' : ''}>Intermediate</option><option value="advanced" ${profile.experience === 'advanced' ? 'selected' : ''}>Advanced</option></select></label>
    <label>Weekly training frequency<select name="frequency"><option value="1-2" ${profile.frequency === '1-2' ? 'selected' : ''}>1–2 days</option><option value="3-4" ${!profile.frequency || profile.frequency === '3-4' ? 'selected' : ''}>3–4 days</option><option value="5-6" ${profile.frequency === '5-6' ? 'selected' : ''}>5–6 days</option><option value="7" ${profile.frequency === '7' ? 'selected' : ''}>7 days</option></select></label>
    <label>Pull-ups (current max)<input name="pullups" type="number" min="0" max="200" value="${esc(profile.pullups ?? '')}"></label>
    <label>Push-ups (current max)<input name="pushups" type="number" min="0" max="300" value="${esc(profile.pushups ?? '')}"></label>
    <label>Dips (current max)<input name="dips" type="number" min="0" max="200" value="${esc(profile.dips ?? '')}"></label>
    <label>Diet preferences / restrictions<input name="diet" value="${esc(profile.diet || '')}" placeholder="e.g. vegetarian, lactose-free"></label>
    <label>Equipment<input name="equipment" value="${esc(profile.equipment || 'Pull-up bar, dip bars, parallettes, rings, resistance bands, adjustable dumbbells')}"></label>
  </div>`;
}

function viewOnboarding() {
  return `<div class="onboarding"><div class="eyebrow">STEP 1 · PERSONALIZE YOUR PLAN</div><h2>Start with your baseline.</h2><p class="muted">Your profile powers calorie estimates and training recommendations. You can update it any time.</p><form id="profile-form" class="card">${profileForm()}<button class="primary block" type="submit">Save profile & continue</button></form></div>`;
}

function recommendation(name) {
  if (/cindy/i.test(name)) {
    const attempts = state.sessions.filter((session) => /cindy/i.test(session.dayName));
    if (!attempts.length) return 'Log a 20-minute Cindy score to set your baseline.';
    const latest = attempts[attempts.length - 1];
    const score = num(latest.cindyRounds) * 30 + num(latest.cindyExtraReps);
    if (attempts.length > 1) {
      const previous = attempts[attempts.length - 2];
      const previousScore = num(previous.cindyRounds) * 30 + num(previous.cindyExtraReps);
      if (score < previousScore) return 'Your last Cindy score dipped. Repeat the same pace next attempt and prioritize recovery.';
    }
    return `Most recent result: ${latest.cindyRounds} rounds + ${latest.cindyExtraReps || 0} reps. Aim for a small, controlled improvement next time.`;
  }
  const history = [];
  for (const session of state.sessions) {
    const exercise = session.exercises.find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (exercise && exercise.sets.length) history.push({ session, exercise });
  }
  if (!history.length) return 'Log a baseline workout to receive a data-based target.';
  const latest = history[history.length - 1];
  const sets = latest.exercise.sets;
  const avgReps = sets.reduce((sum, set) => sum + num(set.reps), 0) / sets.length;
  const avgRpe = sets.reduce((sum, set) => sum + num(set.rpe || 7), 0) / sets.length;
  const score = (entry) => Math.max(...entry.exercise.sets.map((set) => (
    num(set.weight) > 0 ? e1rm(convertWeight(set.weight, entry.session.unit || state.unit, state.unit), num(set.reps)) : num(set.reps)
  )));
  if (history.length > 1 && score(latest) < score(history[history.length - 2]) * 0.9) {
    return 'Performance dipped more than 10% from your previous session. Repeat an easier target or reduce one set and prioritize recovery.';
  }
  if (avgRpe >= 9.5) return `Keep the same target next time; recent effort averaged RPE ${avgRpe.toFixed(1)}.`;
  if (sets.some((set) => num(set.weight) > 0) && avgRpe <= 7 && sets.length >= 3) {
    const topWeight = Math.max(...sets.map((set) => num(set.weight)));
    const increment = Math.max(0.5, Math.round(topWeight * 0.025 * 2) / 2);
    return `Keep reps steady and consider adding only ${increment} ${state.unit} next time; the logged sets averaged RPE ${avgRpe.toFixed(1)}.`;
  }
  if (avgRpe <= 8 && sets.length >= 3) return `Try +1 rep per set (about ${Math.round(avgReps) + 1} reps); recent sets averaged RPE ${avgRpe.toFixed(1)}.`;
  return `Repeat about ${Math.round(avgReps)} reps per set and aim for a slightly easier effort.`;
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
  return records.slice(-limit).reverse();
}

function viewDashboard() {
  const name = state.profile.name.split(' ')[0];
  const targets = macroTargets();
  const totals = nutritionTotals(dayFoods());
  const week = state.sessions.filter((session) => session.date >= Date.now() - 7 * 864e5).length;
  const weeklyGoal = state.profile.frequency === '7' ? 7
    : state.profile.frequency === '5-6' ? 5
      : state.profile.frequency === '1-2' ? 2 : 4;
  const plan = activePlan();
  const dayIndex = plan.days.length ? (state.nextDay[plan.id] || 0) % plan.days.length : 0;
  const nextDay = plan.days[dayIndex] || { name: 'No workout scheduled', exercises: [] };
  const latestWeight = state.measurements.length ? state.measurements[state.measurements.length - 1].weight : state.profile.weight;
  const cindy = state.sessions.filter((session) => /cindy/i.test(session.dayName));
  const cindyBest = cindy.reduce((best, session) => {
    const rounds = num(session.cindyRounds ?? session.exercises[0]?.sets[0]?.reps);
    const extra = num(session.cindyExtraReps);
    return rounds + extra / 30 > best.rounds + best.extra / 30
      ? { rounds, extra }
      : best;
  }, { rounds: 0, extra: 0 });
  const recent = [...state.sessions].reverse().slice(0, 3);
  const records = recentPersonalRecords();
  const suggestion = plan.days[dayIndex]?.exercises[0] || { name: 'Your next exercise' };
  return `<div class="dashboard-head"><div><div class="eyebrow">YOUR TRAINING SYSTEM</div><h2>Good to see you, ${esc(name)}.</h2><p class="muted">Small, consistent progress compounds.</p></div><button class="primary" data-action="start">${state.current ? 'Resume session' : 'Start session'}</button></div>
    <div class="dashboard-grid">
      <div class="feature-card"><div class="eyebrow">UP NEXT</div><h3>${esc(nextDay.name)}</h3><p class="muted">${nextDay.exercises.length} movements · Your next planned session</p><button class="small" data-action="tab" data-tab="today">View workout →</button></div>
      <div class="stat"><b>${esc(String(latestWeight))}<small> kg</small></b><span>Current body weight</span></div>
      <div class="stat"><b>${week}<small> / ${weeklyGoal}</small></b><span>Sessions · last 7 days</span></div>
      <div class="stat"><b>${fmtNum(totals.calories)}<small> kcal</small></b><span>Calories today · ${targets.calories} target</span></div>
    </div>
    <div class="dashboard-grid dashboard-lower">
      <section class="card"><div class="row between"><h3>Today's nutrition</h3><button class="small" data-action="tab" data-tab="nutrition">Log food</button></div>
        ${macroBar('Protein', totals.protein, targets.protein, 'g')}${macroBar('Carbohydrates', totals.carbs, targets.carbs, 'g')}${macroBar('Fat', totals.fat, targets.fat, 'g')}
      </section>
      <section class="card"><div class="row between"><h3>Next target</h3><span class="badge">Based on your logs</span></div><p><b>${esc(suggestion.name)}</b></p><p class="muted small">${esc(recommendation(suggestion.name))}</p><p class="muted small">Cindy best: ${cindyBest.rounds ? `${cindyBest.rounds} rounds + ${cindyBest.extra} reps` : 'Not logged yet'}</p></section>
      <section class="card"><h3>Recent personal records</h3>${records.length ? `<ul class="plain">${records.map((record) => `<li><span>${esc(record.name)}</span><span class="muted small">${record.weight ? `${record.weight} ${state.unit} × ` : ''}${record.reps} reps</span></li>`).join('')}</ul>` : '<p class="muted small">Personal records will appear as you log new bests.</p>'}</section>
      <section class="card"><h3>Recent sessions</h3>${recent.length ? `<ul class="plain">${recent.map((session) => `<li><span>${esc(session.dayName)}</span><span class="muted small">${fmtDate(session.date)}</span></li>`).join('')}</ul>` : '<p class="muted small">Your completed sessions will show up here.</p>'}</section>
    </div>`;
}

async function searchFoods(query) {
  ui.foodBusy = true;
  ui.foodSearch = query;
  render();
  try {
    const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=8&fields=product_name,nutriments`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Food database request failed (${response.status}).`);
    const data = await response.json();
    ui.foodResults = (data.products || []).filter((item) => item.product_name && item.nutriments && Number.isFinite(Number(item.nutriments['energy-kcal_100g'] ?? item.nutriments['energy-kcal_value'])));
    if (!ui.foodResults.length) toast('No foods with complete nutrition data found.');
  } catch (error) {
    toast(error.message || 'Could not search the food database.');
  } finally {
    ui.foodBusy = false;
    render();
  }
}

function viewNutrition() {
  const date = $('#nutrition-date')?.value || new Date().toISOString().slice(0, 10);
  const entries = dayFoods(date);
  const totals = nutritionTotals(entries);
  const targets = macroTargets();
  const results = ui.foodResults.map((item, index) => {
    const n = item.nutriments;
    const food = {
      name: item.product_name,
      calories: Number(n['energy-kcal_100g'] ?? n['energy-kcal_value']) || 0,
      protein: Number(n.proteins_100g) || 0,
      carbs: Number(n.carbohydrates_100g) || 0,
      fat: Number(n.fat_100g) || 0,
      source: 'Open Food Facts',
    };
    return `<div class="food-result"><div><b>${esc(food.name)}</b><div class="muted small">Per 100 g · ${fmtMacro(food.calories)} kcal · P ${fmtMacro(food.protein)} g · C ${fmtMacro(food.carbs)} g · F ${fmtMacro(food.fat)} g · Open Food Facts</div></div><button class="small primary" data-action="log-food" data-result="${index}">Add</button></div>`;
  }).join('');
  const meals = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
  const mealCards = meals.map((meal) => {
    const foodItems = entries.filter((entry) => entry.meal === meal);
    return `<div class="card"><div class="row between"><h3>${meal}</h3>${foodItems.length ? `<button class="small" data-action="save-meal" data-meal="${meal}">Save meal</button>` : ''}</div>${foodItems.length ? `<ul class="plain">${foodItems.map((item) => `<li><span>${esc(item.name)} <span class="muted small">${item.grams} g · ${Math.round(item.calories)} kcal</span></span><span class="row"><button class="small" data-action="edit-food" data-id="${item.id}" aria-label="Edit ${esc(item.name)}">Edit</button><button class="small ghost danger" data-action="delete-food" data-id="${item.id}" aria-label="Remove ${esc(item.name)}">Remove</button></span></li>`).join('')}</ul>` : '<p class="muted small">Nothing logged here yet.</p>'}</div>`;
  }).join('');
  const savedMealsMarkup = state.savedMeals.length
    ? `<div class="card"><h3>Saved meals</h3>${state.savedMeals.map((meal) => `<div class="food-result"><span><b>${esc(meal.name)}</b><span class="muted small"> · ${meal.items.length} foods</span></span><span class="row"><button class="small primary" data-action="use-saved-meal" data-id="${meal.id}">Log meal</button><button class="small ghost danger" data-action="delete-saved-meal" data-id="${meal.id}">Delete</button></span></div>`).join('')}</div>`
    : '';
  const planSlots = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
  const plannedMeals = state.mealPlan
    ? planSlots.flatMap((slot) => {
      const saved = state.savedMeals.find((meal) => meal.id === state.mealPlan[slot]);
      return saved ? saved.items : [];
    })
    : [];
  const plannedTotals = nutritionTotals(plannedMeals);
  const mealPlanMarkup = `<div class="card"><h3>Meal plan builder</h3><p class="muted small">Compose a plan from saved meals. Values come from their logged food data; custom entries remain estimates. Replace a selection to make a substitution.</p><form id="meal-plan-form" class="form-grid">${planSlots.map((slot) => `<label>${slot}<select name="${slot}"><option value="">No meal selected</option>${state.savedMeals.map((meal) => `<option value="${meal.id}" ${state.mealPlan && state.mealPlan[slot] === meal.id ? 'selected' : ''}>${esc(meal.name)}</option>`).join('')}</select></label>`).join('')}<button class="primary" type="submit" ${state.savedMeals.length ? '' : 'disabled'}>Build / update plan</button></form>${state.mealPlan ? `<div class="meal-plan-summary"><p><b>${fmtNum(plannedTotals.calories)} kcal</b> · ${fmtNum(plannedTotals.protein)} g protein · ${fmtNum(plannedTotals.carbs)} g carbs · ${fmtNum(plannedTotals.fat)} g fat</p>${macroBar('Calories', plannedTotals.calories, targets.calories, 'kcal')}${macroBar('Protein', plannedTotals.protein, targets.protein, 'g')}</div>` : '<p class="muted small">Save one or more logged meals first to build a plan.</p>'}</div>`;
  const weekStart = new Date();
  weekStart.setDate(weekStart.getDate() - 6);
  const weekKey = weekStart.toISOString().slice(0, 10);
  const todayKey = new Date().toISOString().slice(0, 10);
  const weekEntries = state.foodEntries.filter((entry) => entry.date >= weekKey && entry.date <= todayKey);
  const weeklyTotals = nutritionTotals(weekEntries);
  const loggedDays = new Set(weekEntries.map((entry) => entry.date)).size;
  return `<h2>Nutrition</h2><p class="muted">BMR uses Mifflin–St Jeor (male +5, female −161; the other/prefer-not-to-say option uses their midpoint). TDEE applies your selected activity multiplier. Protein target is 1.8 g/kg, fat 0.8 g/kg, and carbs use remaining calories; fat-loss and muscle-gain goals adjust calories by −350/+200 kcal. Estimates only—not medical advice.</p>
    <div class="stats"><div class="stat"><b>${targets.calories}</b><span>Daily kcal target</span></div><div class="stat"><b>${targets.bmr}</b><span>Estimated BMR</span></div><div class="stat"><b>${targets.tdee}</b><span>Estimated TDEE</span></div></div>
    <div class="card"><label>Log date<input id="nutrition-date" type="date" value="${esc(date)}" data-bind="nutrition-date"></label>
      ${macroBar('Calories', totals.calories, targets.calories, 'kcal')}${macroBar('Protein', totals.protein, targets.protein, 'g')}${macroBar('Carbs', totals.carbs, targets.carbs, 'g')}${macroBar('Fat', totals.fat, targets.fat, 'g')}
      <p class="muted small">Remaining today: ${Math.max(0, targets.calories - Math.round(totals.calories))} kcal · ${Math.max(0, targets.protein - Math.round(totals.protein))} g protein</p>
    </div>
    <div class="card"><h3>Last 7 days</h3><p class="muted small">Logged ${loggedDays} of 7 days · daily average across logged entries: ${loggedDays ? `${fmtNum(weeklyTotals.calories / loggedDays)} kcal, ${fmtNum(weeklyTotals.protein / loggedDays)} g protein` : 'No food entries yet'}.</p></div>
    <div class="card"><h3>Find a food</h3><form id="food-search-form" class="row"><input class="grow" name="query" placeholder="Search Open Food Facts" value="${esc(ui.foodSearch)}" required><button class="primary" type="submit" ${ui.foodBusy ? 'disabled' : ''}>${ui.foodBusy ? 'Searching…' : 'Search'}</button></form>
      <div class="form-inline"><label>Amount (g)<input id="food-grams" type="number" value="100" min="1" max="5000"></label><label>Meal<select id="food-meal">${meals.map((meal) => `<option>${meal}</option>`).join('')}</select></label></div>
      ${results || '<p class="muted small" style="margin-top:10px">Nutrition values from the food database are shown per 100 g; logging scales from that verified label data.</p>'}
    </div>
    <div class="card"><h3>Add custom food</h3><form id="custom-food-form" class="form-grid">
      <label>Food name<input name="name" required></label><label>Calories / 100 g<input name="calories" type="number" min="0" step="0.1" required></label>
      <label>Protein / 100 g<input name="protein" type="number" min="0" step="0.1" required></label><label>Carbs / 100 g<input name="carbs" type="number" min="0" step="0.1" required></label>
      <label>Fat / 100 g<input name="fat" type="number" min="0" step="0.1" required></label><label>Amount (g)<input name="grams" type="number" min="1" value="100" required></label>
      <label>Meal<select name="meal">${meals.map((meal) => `<option>${meal}</option>`).join('')}</select></label><button class="primary" type="submit">Save & log custom food</button>
    </form></div>
    ${mealCards}${savedMealsMarkup}${mealPlanMarkup}`;
}

function viewProfile() {
  const targets = macroTargets();
  const latest = state.measurements[state.measurements.length - 1];
  return `<h2>Profile & settings</h2><div class="card"><h3>Personal details</h3><form id="profile-form">${profileForm(state.profile)}<button class="primary" type="submit">Save profile</button></form></div>
    <div class="card"><h3>Calorie estimate settings</h3><p class="muted small">BMR: ${targets.bmr} kcal · TDEE: ${targets.tdee} kcal. Daily goal adjustment: ${state.profile.goal === 'fat_loss' ? '−350 kcal' : state.profile.goal === 'muscle_gain' ? '+200 kcal' : 'maintenance'}.</p><label>Activity multiplier<select data-bind="activity-level"><option value="1.2" ${state.activityLevel === 1.2 ? 'selected' : ''}>Mostly sedentary · 1.20</option><option value="1.375" ${state.activityLevel === 1.375 ? 'selected' : ''}>Light activity · 1.375</option><option value="1.45" ${state.activityLevel === 1.45 ? 'selected' : ''}>Moderate activity · 1.45</option><option value="1.55" ${state.activityLevel === 1.55 ? 'selected' : ''}>Active · 1.55</option><option value="1.725" ${state.activityLevel === 1.725 ? 'selected' : ''}>Very active · 1.725</option></select></label></div>
    <div class="card"><h3>Body measurements</h3><form id="measurement-form" class="form-inline"><label>Weight (kg)<input name="weight" type="number" min="30" max="300" step="0.1" required value="${latest ? latest.weight : ''}"></label><label>Waist (cm)<input name="waist" type="number" min="30" max="250" step="0.1"></label><button class="primary" type="submit">Save measurement</button></form><p class="muted small">Current logged weight: ${latest ? `${latest.weight} kg · ${fmtDate(latest.date)}` : 'No measurements logged yet.'}</p></div>
    ${currentUser ? `<div class="card"><h3>Private progress photos</h3><form id="photo-form" class="form-inline"><label>Photo (image, up to 10 MB)<input name="photo" type="file" accept="image/*" required></label><label>Note (optional)<input name="notes" maxlength="160" placeholder="e.g. relaxed front pose"></label><button class="primary" type="submit">Upload photo</button></form><div class="photo-grid">${ui.photosBusy ? '<p class="muted small">Loading private photos…</p>' : ui.photos.length ? ui.photos.map((photo) => `<article class="photo-card"><img src="${esc(photo.url)}" alt="${esc(photo.notes || 'Progress photo')}"><div class="row between"><span class="muted small">${fmtDate(new Date(`${photo.captured_at}T12:00:00`).getTime())}${photo.notes ? ` · ${esc(photo.notes)}` : ''}</span><button class="small danger" data-action="delete-photo" data-id="${photo.id}" data-path="${esc(photo.storage_path)}">Delete</button></div></article>`).join('') : '<p class="muted small">No progress photos yet. Photos are kept in a private Supabase bucket.</p>'}</div></div>` : ''}
    <div class="card"><h3>Training preferences</h3><div class="form-inline"><label>Weight unit<select data-bind="unit"><option value="kg" ${state.unit === 'kg' ? 'selected' : ''}>kg</option><option value="lb" ${state.unit === 'lb' ? 'selected' : ''}>lb</option></select></label><label>Rest timer (seconds)<input type="number" min="0" step="15" value="${state.restSeconds}" data-bind="rest"></label></div></div>
    <div class="card"><h3>Account & data</h3><p class="muted small">${currentUser ? `Signed in as ${esc(currentUser.email)}. Your data syncs to your private Supabase account.` : 'Local-only mode: data stays in this browser.'}</p><div class="row wrap"><button data-action="export">Export backup</button><button data-action="import">Import backup</button>${currentUser ? '<button class="danger" data-action="logout">Sign out</button>' : ''}<button class="danger" data-action="reset">Reset all app data</button></div><input type="file" id="import-file" accept="application/json" hidden></div>`;
}

function viewToday() {
  if (state.current) return viewSession();
  const plan = activePlan();
  if (!plan || !plan.days.length) {
    return `<div class="empty">No plan with workout days yet. Create one in <b>Plans</b>.</div>`;
  }
  const next = (state.nextDay[plan.id] || 0) % plan.days.length;
  const idx = ui.selectedDay ?? next;
  const day = plan.days[idx];

  const chips = plan.days.map((d, i) => `
    <button class="chip ${i === idx ? 'on' : ''}" data-action="pick-day" data-i="${i}">
      ${esc(d.name)}${i === next ? ' · next' : ''}
    </button>`).join('');

  const list = day.exercises.map((e) => {
    const last = lastPerformance(e.name);
    const lastTxt = last ? `last: ${last.weight || 'BW'}${last.weight ? ' ' + last.unit : ''} × ${last.reps}` : '';
    return `<li><span>${esc(e.name)} <span class="muted small">${lastTxt}</span></span><span class="muted">${e.sets} × ${esc(e.reps)}</span></li>`;
  }).join('');

  return `
    <p class="muted small">Plan: ${esc(plan.name)}</p>
    <div class="chips">${chips}</div>
    <div class="row wrap" style="margin-bottom:10px"><button class="small" data-action="tab" data-tab="plans">Customize training plan</button></div>
    <div class="card">
      <h2>${esc(day.name)}</h2>
      <ul class="plain">${list || '<li class="muted">No exercises in this day.</li>'}</ul>
      ${day.exercises.length ? `<p class="muted small">${esc(recommendation(day.exercises[0].name))}</p>` : ''}
    </div>
    <button class="primary block" data-action="start" ${day.exercises.length ? '' : 'disabled'}>Start workout</button>
  `;
}

function viewSession() {
  const cur = state.current;
  const mins = Math.floor((Date.now() - cur.start) / 60000);
  const isCindy = /cindy/i.test(cur.dayName);
  const cards = cur.exercises.map((e, ei) => {
    const previous = lastPerformance(e.name);
    const previousText = previous
      ? `Previous best set: ${previous.weight ? `${Number(convertWeight(previous.weight, previous.unit, cur.unit || state.unit).toFixed(1))} ${cur.unit || state.unit}` : 'bodyweight'} × ${previous.reps}. ${recommendation(e.name)}`
      : 'No previous performance recorded yet.';
    const rows = e.sets.map((s, si) => `
      <span class="num">${si + 1}</span>
      <input class="${s.done ? 'set-done' : ''}" type="number" inputmode="decimal" min="0" step="0.5"
        placeholder="${cur.unit || state.unit}" value="${esc(s.weight)}" data-bind="weight" data-ex="${ei}" data-set="${si}" aria-label="Weight">
      <input class="${s.done ? 'set-done' : ''}" type="number" inputmode="numeric" min="0"
        placeholder="reps" value="${esc(s.reps)}" data-bind="reps" data-ex="${ei}" data-set="${si}" aria-label="Reps">
      <input type="number" inputmode="decimal" min="1" max="10" step="0.5"
        placeholder="RPE" value="${esc(s.rpe || '')}" data-bind="rpe" data-ex="${ei}" data-set="${si}" aria-label="RPE">
      <button class="check ${s.done ? 'done' : ''}" data-action="toggle-set" data-ex="${ei}" data-set="${si}" aria-label="Mark set done">✓</button>
    `).join('');
    return `
      <div class="card">
        <div class="row between">
          <h3 class="grow">${esc(e.name)}</h3>
          <span class="muted small">${esc(e.target || '')}</span>
        </div>
        <p class="muted small">${esc(previousText)}</p>
        <div class="sets">
          <span class="head">Set</span><span class="head">${cur.unit || state.unit}</span><span class="head">Reps</span><span class="head">RPE</span><span></span>
          ${rows}
        </div>
        <div class="row" style="margin-top:8px">
          <button class="small" data-action="add-set" data-ex="${ei}">+ Set</button>
          <button class="small ghost" data-action="remove-set" data-ex="${ei}" ${e.sets.length > 1 ? '' : 'disabled'}>− Set</button>
          <span class="grow"></span>
          <button class="small ghost danger" data-action="remove-exercise" data-ex="${ei}">Remove</button>
        </div>
      </div>`;
  }).join('');

  return `
    <div class="row between">
      <h2>${esc(cur.dayName)}</h2>
      <span class="muted small">started ${mins} min ago</span>
    </div>
    ${isCindy ? `<div class="card cindy-score"><div class="eyebrow">20 MINUTE AMRAP · <strong id="amrap-time">${cur.cindyEnd ? fmtTime(Math.max(0, Math.ceil((cur.cindyEnd - Date.now()) / 1000))) : '20:00'}</strong></div><div class="form-inline"><label>Full rounds<input type="number" min="0" step="1" value="${esc(cur.cindyRounds ?? '')}" data-bind="cindy-rounds"></label><label>Additional reps<input type="number" min="0" max="29" step="1" value="${esc(cur.cindyExtraReps ?? '')}" data-bind="cindy-extra"></label></div><p class="muted small">Score = completed rounds of 5 pull-ups, 10 push-ups and 15 air squats, plus additional reps into the next round.</p></div>` : ''}
    ${cards}
    <button class="block" data-action="add-exercise">+ Add exercise</button>
    <label class="session-notes">Session notes<textarea data-bind="session-notes" rows="3" placeholder="How did the session feel?">${esc(cur.notes || '')}</textarea></label>
    <div class="row" style="margin-top:12px">
      <button class="danger grow" data-action="discard">Discard</button>
      <button class="primary grow" data-action="finish">Finish workout</button>
    </div>
  `;
}

function viewPlans() {
  if (ui.editingPlan) return viewPlanEditor();
  const cards = state.plans.map((p) => {
    const active = p.id === state.activePlanId;
    const days = p.days.map((d) => esc(d.name)).join(' · ');
    return `
      <div class="card">
        <div class="row between">
          <h3 class="grow">${esc(p.name)}</h3>
          ${active ? '<span class="badge">Active</span>' : ''}
        </div>
        <p class="muted small">${p.days.length} day${p.days.length === 1 ? '' : 's'}: ${days || '—'}</p>
        <div class="row wrap">
          ${active ? '' : `<button class="small primary" data-action="use-plan" data-id="${p.id}">Use this plan</button>`}
          <button class="small" data-action="edit-plan" data-id="${p.id}">Edit</button>
          <button class="small" data-action="copy-plan" data-id="${p.id}">Duplicate</button>
          ${state.plans.length > 1 ? `<button class="small ghost danger" data-action="delete-plan" data-id="${p.id}">Delete</button>` : ''}
        </div>
      </div>`;
  }).join('');
  return `
    <h2>Training plans</h2>
    ${cards}
    <button class="block" data-action="new-plan">+ New plan</button>
  `;
}

function viewPlanEditor() {
  const p = ui.editingPlan;
  const days = p.days.map((d, di) => {
    const exs = d.exercises.map((e, xi) => `
      <div class="ex-edit">
        <input value="${esc(e.name)}" placeholder="Exercise" data-bind="ed-ex-name" data-day="${di}" data-x="${xi}">
        <input type="number" min="1" value="${esc(e.sets)}" title="Sets" data-bind="ed-ex-sets" data-day="${di}" data-x="${xi}">
        <input value="${esc(e.reps)}" placeholder="reps" title="Reps" data-bind="ed-ex-reps" data-day="${di}" data-x="${xi}">
        <button class="ghost danger" data-action="ed-remove-ex" data-day="${di}" data-x="${xi}" aria-label="Remove exercise">✕</button>
      </div>`).join('');
    return `
      <div class="card">
        <div class="row" style="margin-bottom:10px">
          <input class="grow" value="${esc(d.name)}" placeholder="Day name" data-bind="ed-day-name" data-day="${di}">
          <button class="ghost danger small" data-action="ed-remove-day" data-day="${di}">Remove day</button>
        </div>
        <div class="ex-edit muted small"><span>Exercise</span><span>Sets</span><span>Reps</span><span></span></div>
        ${exs}
        <button class="small" data-action="ed-add-ex" data-day="${di}">+ Exercise</button>
      </div>`;
  }).join('');

  return `
    <h2>Edit plan</h2>
    <div class="card">
      <label class="muted small">Plan name</label>
      <input value="${esc(p.name)}" data-bind="ed-plan-name">
    </div>
    ${days}
    <button class="block" data-action="ed-add-day">+ Add day</button>
    <div class="row" style="margin-top:12px">
      <button class="grow" data-action="ed-cancel">Cancel</button>
      <button class="primary grow" data-action="ed-save">Save plan</button>
    </div>
  `;
}

function viewHistory() {
  if (!state.sessions.length) {
    return `<h2>History</h2><div class="empty">No workouts logged yet. Finish your first one from <b>Today</b>.</div>`;
  }
  const cards = [...state.sessions].reverse().map((s) => {
    const open = ui.expanded.has(s.id);
    const mins = s.end ? Math.max(1, Math.round((s.end - s.date) / 60000)) : null;
    const detail = open ? `
      ${/cindy/i.test(s.dayName) ? '' : `<ul class="plain" style="margin-top:10px">
        ${s.exercises.map((e) => `<li><span>${esc(e.name)}</span><span class="muted small">${
          e.sets.map((set) => `${set.weight || 'BW'}${set.weight ? ` ${s.unit || state.unit}` : ''}×${set.reps}${set.rpe ? ` · RPE ${set.rpe}` : ''}${set.restSeconds ? ` · rest ${set.restSeconds}s` : ''}`).join(', ')
        }</span></li>`).join('')}
      </ul>`}
      ${s.cindyRounds !== null && s.cindyRounds !== undefined ? `<p class="small">Cindy score: <b>${s.cindyRounds} rounds + ${s.cindyExtraReps || 0} reps</b></p>` : ''}
      ${s.notes ? `<p class="muted small">${esc(s.notes)}</p>` : ''}
      <button class="small" data-action="edit-session" data-id="${s.id}">Edit workout</button>
      <button class="small ghost danger" style="margin-top:8px" data-action="delete-session" data-id="${s.id}">Delete workout</button>
    ` : '';
    return `
      <div class="card">
        <div class="row between" data-action="toggle-session" data-id="${s.id}" style="cursor:pointer">
          <div>
            <h3>${esc(s.dayName)}</h3>
            <span class="muted small">${fmtDate(s.date)}${mins ? ` · ${mins} min` : ''} · ${sessionSets(s)} sets · ${fmtNum(sessionVolume(s))} ${state.unit}</span>
          </div>
          <span class="muted">${open ? '▴' : '▾'}</span>
        </div>
        ${detail}
      </div>`;
  }).join('');
  return `<h2>History</h2>${cards}`;
}

function viewProgress() {
  const sessions = state.sessions;
  const weekAgo = Date.now() - 7 * 864e5;
  const thisWeek = sessions.filter((s) => s.date >= weekAgo).length;
  const totalVolume = sessions.reduce((t, s) => t + sessionVolume(s), 0);

  const stats = `
    <div class="stats">
      <div class="stat"><b>${sessions.length}</b><span>Workouts</span></div>
      <div class="stat"><b>${thisWeek}</b><span>Last 7 days</span></div>
      <div class="stat"><b>${fmtNum(totalVolume)}</b><span>External-load volume · ${state.unit}×reps</span></div>
    </div>`;
  const measurements = [...state.measurements].sort((a, b) => a.date - b.date);
  const firstMeasurement = measurements[0];
  const currentMeasurement = measurements[measurements.length - 1];
  const weightChange = firstMeasurement && currentMeasurement
    ? Number(currentMeasurement.weight) - Number(firstMeasurement.weight)
    : null;
  const measurementSummary = measurements.length
    ? `<div class="card"><h3>Body weight trend</h3><p class="muted small">First: ${firstMeasurement.weight} kg · Current: ${currentMeasurement.weight} kg${weightChange === null ? '' : ` · Change: ${weightChange > 0 ? '+' : ''}${weightChange.toFixed(1)} kg`}</p>${chart(measurements.map((item) => ({ date: item.date, value: Number(item.weight) })))}</div>`
    : '<div class="card"><h3>Body weight trend</h3><p class="muted small">Add a measurement in Profile to start tracking your trend.</p></div>';

  const names = [...new Set(sessions.flatMap((s) => s.exercises.map((e) => e.name)))].sort();
  if (!names.length) {
    return `<h2>Progress</h2>${stats}${measurementSummary}<div class="empty">Log a workout to see strength progress charts.</div>`;
  }
  if (!names.includes(ui.progressExercise)) ui.progressExercise = names[0];
  const name = ui.progressExercise;

  if (/cindy/i.test(name)) {
    const attempts = sessions.filter((session) => /cindy/i.test(session.dayName) && session.cindyRounds !== null && session.cindyRounds !== undefined);
    if (attempts.length) {
      const points = attempts.map((session) => ({
        date: session.date,
        value: num(session.cindyRounds) + num(session.cindyExtraReps) / 30,
      }));
      const best = attempts.reduce((record, session) => (
        num(session.cindyRounds) * 30 + num(session.cindyExtraReps) >
          num(record.cindyRounds) * 30 + num(record.cindyExtraReps)
          ? session
          : record
      ), attempts[0]);
      return `<h2>Progress</h2>${stats}<div class="card"><select data-bind="progress-ex" aria-label="Exercise">${names.map((exerciseName) => `<option ${exerciseName === name ? 'selected' : ''}>${esc(exerciseName)}</option>`).join('')}</select><p class="muted small">Cindy performance · completed rounds with remaining reps shown as a fraction of the next 30-rep round.</p>${chart(points)}<p class="small">Best: <b>${best.cindyRounds} rounds + ${best.cindyExtraReps || 0} reps</b> · ${attempts.length} attempt${attempts.length === 1 ? '' : 's'}</p></div>${measurementSummary}`;
    }
  }

  const points = [];
  let bestSet = null;
  let bestSetUnit = state.unit;
  let bestScore = -Infinity;
  for (const s of sessions) {
    const e = s.exercises.find((x) => x.name === name);
    if (!e) continue;
    const weighted = e.sets.some((set) => set.weight > 0);
    const value = Math.max(...e.sets.map((set) => (
      weighted ? e1rm(convertWeight(set.weight, s.unit || state.unit, state.unit), set.reps) : set.reps
    )));
    points.push({ date: s.date, value, weighted });
    for (const set of e.sets) {
      const score = num(set.weight) > 0
        ? e1rm(convertWeight(set.weight, s.unit || state.unit, state.unit), set.reps)
        : num(set.reps);
      if (score > bestScore) {
        bestScore = score;
        bestSet = set;
        bestSetUnit = s.unit || state.unit;
      }
    }
  }
  const weighted = points.some((p) => p.weighted);
  const label = weighted ? `Estimated 1-rep max (${state.unit})` : 'Best reps';

  const options = names.map((n) => `<option ${n === name ? 'selected' : ''}>${esc(n)}</option>`).join('');

  return `
    <h2>Progress</h2>
    ${stats}
    <div class="card">
      <select data-bind="progress-ex" aria-label="Exercise">${options}</select>
      <p class="muted small" style="margin-top:10px">${label}</p>
      ${chart(points)}
      <p class="small" style="margin-top:8px">
        Best set: <b>${bestSet.weight ? `${Number(convertWeight(bestSet.weight, bestSetUnit, state.unit).toFixed(1))} ${state.unit}` : 'BW'} × ${bestSet.reps}</b>
        · Logged in ${points.length} workout${points.length === 1 ? '' : 's'}
      </p>
    </div>
    ${measurementSummary}
  `;
}

function chart(points) {
  if (points.length < 2) return '<p class="muted small">Log this exercise in at least two workouts to see a trend line.</p>';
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
        <text x="${pad.l - 4}" y="${y(t) + 3}" text-anchor="end">${Math.round(t)}</text>`).join('')}
      <path class="line" d="${path}"/>
      ${points.map((p, i) => `<circle class="dot" cx="${x(i)}" cy="${y(p.value)}" r="3"><title>${short(p.date)}: ${Math.round(p.value)}</title></circle>`).join('')}
      <text x="${pad.l}" y="${H - 6}">${short(points[0].date)}</text>
      <text x="${W - pad.r}" y="${H - 6}" text-anchor="end">${short(points[points.length - 1].date)}</text>
    </svg>`;
}

function viewSettings() {
  return `
    <h2>Settings</h2>
    <div class="card">
      <div class="row between" style="margin-bottom:10px">
        <span>Weight unit</span>
        <select data-bind="unit" style="width:auto">
          <option value="kg" ${state.unit === 'kg' ? 'selected' : ''}>kg</option>
          <option value="lb" ${state.unit === 'lb' ? 'selected' : ''}>lb</option>
        </select>
      </div>
      <div class="row between">
        <span>Rest timer (seconds)</span>
        <input type="number" min="0" step="15" style="width:90px" value="${state.restSeconds}" data-bind="rest">
      </div>
      <p class="muted small" style="margin-top:8px">The rest timer starts when you tick a set. Set it to 0 to turn it off.</p>
    </div>
    <div class="card">
      <h3>Your data</h3>
      <p class="muted small">Everything is saved in this browser only. Export a backup to move it to another device.</p>
      <div class="row wrap">
        <button data-action="export">Export backup</button>
        <button data-action="import">Import backup</button>
        <button class="danger" data-action="reset">Reset everything</button>
      </div>
      <input type="file" id="import-file" accept="application/json" hidden>
    </div>
  `;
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
  dashboard: viewDashboard, today: viewToday, plans: viewPlans, history: viewHistory,
  nutrition: viewNutrition, progress: viewProgress, settings: viewProfile,
};

function render() {
  if (backendConfigured && (!currentUser || authMode === 'update-password')) {
    $('#app').innerHTML = authBusy && !backendError
      ? '<div class="empty">Connecting securely…</div>'
      : viewAuth();
    document.querySelectorAll('.tabs').forEach((nav) => { nav.hidden = true; });
    return;
  }
  document.querySelectorAll('.tabs').forEach((nav) => { nav.hidden = false; });
  const localNotice = !backendConfigured
    ? '<div class="notice">Local-only mode: data stays in this browser. Add your Supabase URL and publishable key to <b>.env</b>, then run the SQL migration to enable accounts and cloud sync.</div>'
    : '';
  $('#app').innerHTML = localNotice + (!state.profile ? viewOnboarding() : VIEWS[ui.tab]());
  if (state.current && /cindy/i.test(state.current.dayName)) startAmrapTimer();
  if (backendError && currentUser) {
    $('#app').insertAdjacentHTML('afterbegin', `<div class="notice error">${esc(backendError)}</div>`);
  }
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === ui.tab));
  if (currentUser && ui.tab === 'settings' && ui.photosLoadedFor !== currentUser.id && !ui.photosBusy) {
    loadProgressPhotos();
  }
}

/* ---------- Actions ---------- */
const cur = () => state.current;

const actions = {
  tab: (el) => { ui.tab = el.dataset.tab; render(); window.scrollTo(0, 0); },
  'auth-mode': (el) => { authMode = el.dataset.mode; backendError = ''; render(); },
  logout: async () => {
    if (!confirm('Sign out of FORMA?')) return;
    clearTimeout(saveTimer);
    const { error } = await supabase.auth.signOut();
    if (error) { backendError = error.message; render(); return; }
    currentUser = null;
    state = defaultState();
    ui.photos = [];
    ui.photosLoadedFor = null;
    render();
  },

  'pick-day': (el) => { ui.selectedDay = Number(el.dataset.i); render(); },
  start: () => {
    if (state.current) { ui.tab = 'today'; render(); return; }
    const plan = activePlan();
    if (!plan || !plan.days.length) { toast('Add a workout day before starting.'); return; }
    const idx = ui.selectedDay ?? (state.nextDay[plan.id] || 0) % plan.days.length;
    startWorkout(plan, idx);
    render();
  },

  'toggle-set': (el) => {
    const set = cur().exercises[el.dataset.ex].sets[el.dataset.set];
    set.done = !set.done;
    if (set.done) set.restSeconds = state.restSeconds;
    save();
    render();
    if (set.done && state.restSeconds > 0) startRest(state.restSeconds);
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
  'remove-exercise': (el) => {
    const e = cur().exercises[el.dataset.ex];
    if (!confirm(`Remove ${e.name} from this workout?`)) return;
    cur().exercises.splice(el.dataset.ex, 1);
    save(); render();
  },
  'add-exercise': () => {
    const name = (prompt('Exercise name') || '').trim();
    if (!name) return;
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
  discard: () => {
    if (!confirm('Discard this workout? Nothing will be saved.')) return;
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
    toast('Plan activated');
  },
  'edit-plan': (el) => {
    ui.editingPlan = clone(state.plans.find((p) => p.id === el.dataset.id));
    render();
  },
  'copy-plan': (el) => {
    const copy = clone(state.plans.find((p) => p.id === el.dataset.id));
    copy.id = uid();
    copy.name += ' (copy)';
    state.plans.push(copy);
    save(); render();
  },
  'delete-plan': (el) => {
    const p = state.plans.find((x) => x.id === el.dataset.id);
    if (!confirm(`Delete the plan "${p.name}"? Your logged workouts are kept.`)) return;
    state.plans = state.plans.filter((x) => x.id !== p.id);
    if (state.activePlanId === p.id) state.activePlanId = state.plans[0].id;
    ui.selectedDay = null;
    save(); render();
  },
  'new-plan': () => {
    ui.editingPlan = { id: uid(), name: 'My plan', days: [{ name: 'Day 1', exercises: [ex('', 3, 10)] }] };
    render();
  },

  'ed-add-day': () => {
    ui.editingPlan.days.push({ name: `Day ${ui.editingPlan.days.length + 1}`, exercises: [ex('', 3, 10)] });
    render();
  },
  'ed-remove-day': (el) => { ui.editingPlan.days.splice(el.dataset.day, 1); render(); },
  'ed-add-ex': (el) => { ui.editingPlan.days[el.dataset.day].exercises.push(ex('', 3, 10)); render(); },
  'ed-remove-ex': (el) => { ui.editingPlan.days[el.dataset.day].exercises.splice(el.dataset.x, 1); render(); },
  'ed-cancel': () => { ui.editingPlan = null; render(); },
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
    if (!p.days.length) { alert('Add at least one day.'); return; }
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
  'delete-session': (el) => {
    if (!confirm('Delete this workout from your history?')) return;
    state.sessions = state.sessions.filter((s) => s.id !== el.dataset.id);
    save(); render();
  },
  'edit-session': (el) => {
    const session = state.sessions.find((item) => item.id === el.dataset.id);
    if (!session) return;
    state.current = {
      id: session.id, planId: session.planId, dayIdx: 0, dayName: session.dayName,
      start: Date.now(), date: session.date, unit: session.unit || state.unit,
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
  },

  'search-food': (form) => searchFoods(form.querySelector('[name="query"]').value.trim()),
  'log-food': (el) => {
    const product = ui.foodResults[Number(el.dataset.result)];
    if (!product) return;
    const n = product.nutriments;
    const grams = Math.max(1, num($('#food-grams').value) || 100);
    const factor = grams / 100;
    const calories = Number(n['energy-kcal_100g'] ?? n['energy-kcal_value']) || 0;
    state.foodEntries.push({
      id: uid(), date: $('#nutrition-date').value, meal: $('#food-meal').value,
      name: product.product_name, grams: Math.round(grams),
      calories: calories * factor, protein: (Number(n.proteins_100g) || 0) * factor,
      carbs: (Number(n.carbohydrates_100g) || 0) * factor, fat: (Number(n.fat_100g) || 0) * factor,
      source: 'Open Food Facts',
    });
    save(); render(); toast('Food added');
  },
  'delete-food': (el) => {
    if (!confirm('Remove this food entry from your log?')) return;
    state.foodEntries = state.foodEntries.filter((entry) => entry.id !== el.dataset.id);
    save(); render();
  },
  'edit-food': (el) => {
    const entry = state.foodEntries.find((item) => item.id === el.dataset.id);
    if (!entry) return;
    const answer = prompt(`Update quantity in grams for ${entry.name}:`, String(entry.grams));
    if (answer === null) return;
    const grams = Number(answer);
    if (!Number.isFinite(grams) || grams <= 0 || grams > 5000) {
      toast('Enter a quantity from 1 to 5000 grams.');
      return;
    }
    const scale = grams / entry.grams;
    ['calories', 'protein', 'carbs', 'fat'].forEach((key) => { entry[key] *= scale; });
    entry.grams = grams;
    save(); render(); toast('Food entry updated');
  },
  'save-meal': (el) => {
    const items = dayFoods($('#nutrition-date').value).filter((entry) => entry.meal === el.dataset.meal);
    if (!items.length) return;
    const name = prompt('Name this saved meal:', el.dataset.meal);
    if (!name || !name.trim()) return;
    state.savedMeals.push({
      id: uid(), name: name.trim(), meal: el.dataset.meal,
      items: items.map(({ name: foodName, grams, calories, protein, carbs, fat, source }) => ({ name: foodName, grams, calories, protein, carbs, fat, source })),
    });
    save(); render(); toast('Meal saved');
  },
  'use-saved-meal': (el) => {
    const meal = state.savedMeals.find((item) => item.id === el.dataset.id);
    if (!meal) return;
    const date = $('#nutrition-date').value;
    state.foodEntries.push(...meal.items.map((item) => ({
      ...clone(item), id: uid(), date, meal: meal.meal || 'Snack',
    })));
    save(); render(); toast('Saved meal added to your log');
  },
  'delete-saved-meal': (el) => {
    if (!confirm('Delete this saved meal?')) return;
    state.savedMeals = state.savedMeals.filter((item) => item.id !== el.dataset.id);
    save(); render();
  },
  'delete-photo': async (el) => {
    if (!confirm('Permanently delete this progress photo?')) return;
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
    a.download = `workout-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  },
  import: () => $('#import-file').click(),
  reset: async () => {
    if (!confirm('Delete all workout, nutrition, profile, measurement, and progress-photo data? This cannot be undone.')) return;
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
    save(); render();
    toast('All app data reset');
  },
};

const binds = {
  weight: (el) => { cur().exercises[el.dataset.ex].sets[el.dataset.set].weight = el.value; save(); },
  reps: (el) => { cur().exercises[el.dataset.ex].sets[el.dataset.set].reps = el.value; save(); },
  rpe: (el) => { cur().exercises[el.dataset.ex].sets[el.dataset.set].rpe = el.value; save(); },
  'session-notes': (el) => { cur().notes = el.value; save(); },
  'cindy-rounds': (el) => {
    cur().cindyRounds = el.value;
    const scoreSet = cur().exercises.find((exercise) => /cindy/i.test(exercise.name))?.sets[0];
    if (scoreSet) { scoreSet.reps = el.value; scoreSet.done = el.value !== ''; }
    save();
  },
  'cindy-extra': (el) => {
    cur().cindyExtraReps = el.value;
    const scoreSet = cur().exercises.find((exercise) => /cindy/i.test(exercise.name))?.sets[0];
    if (scoreSet) scoreSet.done = cur().cindyRounds !== '' && el.value !== '';
    save();
  },
  'ed-plan-name': (el) => { ui.editingPlan.name = el.value; },
  'ed-day-name': (el) => { ui.editingPlan.days[el.dataset.day].name = el.value; },
  'ed-ex-name': (el) => { ui.editingPlan.days[el.dataset.day].exercises[el.dataset.x].name = el.value; },
  'ed-ex-sets': (el) => { ui.editingPlan.days[el.dataset.day].exercises[el.dataset.x].sets = el.value; },
  'ed-ex-reps': (el) => { ui.editingPlan.days[el.dataset.day].exercises[el.dataset.x].reps = el.value; },
  'progress-ex': (el) => { ui.progressExercise = el.value; render(); },
  unit: (el) => { state.unit = el.value; save(); },
  rest: (el) => { state.restSeconds = Math.max(0, parseInt(el.value, 10) || 0); save(); },
  'activity-level': (el) => { state.activityLevel = num(el.value); save(); render(); },
  'nutrition-date': () => render(),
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
    authBusy = true;
    backendError = '';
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
        backendError = 'Your password has been updated. Sign in with your new password.';
      } else if (authMode === 'recovery') {
        const { error } = await supabase.auth.resetPasswordForEmail(String(formData.get('email')), {
          redirectTo: window.location.href,
        });
        if (error) throw error;
        backendError = 'If that account exists, a password reset email has been sent.';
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
          backendError = 'Account created. Check your email to confirm the account, then sign in.';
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
    if (currentUser) await loadCloudState();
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
    state.profile = {
      name: String(values.name).trim(), age, gender: values.gender, height, weight,
      goal: values.goal, experience: values.experience, frequency: values.frequency,
      pullups: num(values.pullups), pushups: num(values.pushups), dips: num(values.dips),
      diet: String(values.diet || '').trim(), equipment: String(values.equipment || '').trim(),
    };
    if (isNewProfile && !state.measurements.length) {
      state.measurements.push({ id: uid(), date: Date.now(), weight, waist: null });
    }
    save();
    ui.tab = 'dashboard';
    render();
    toast('Profile saved');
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
    const grams = Math.max(1, num(values.grams));
    const factor = grams / 100;
    const food = {
      id: uid(), name: String(values.name).trim(),
      calories: num(values.calories), protein: num(values.protein), carbs: num(values.carbs), fat: num(values.fat),
    };
    state.customFoods.push(food);
    state.foodEntries.push({
      id: uid(), date: $('#nutrition-date').value, meal: values.meal, name: food.name, grams,
      calories: food.calories * factor, protein: food.protein * factor, carbs: food.carbs * factor, fat: food.fat * factor,
      source: 'Custom food estimate',
    });
    save(); render(); toast('Custom food saved and logged');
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
      captured_at: new Date().toISOString().slice(0, 10),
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
    toast('Private progress photo uploaded');
  }
});

document.addEventListener('input', (e) => {
  const fn = binds[e.target.dataset.bind];
  if (fn && e.target.tagName !== 'SELECT') fn(e.target);
});
document.addEventListener('change', (e) => {
  const fn = binds[e.target.dataset.bind];
  if (fn && e.target.tagName === 'SELECT') fn(e.target);
  if (e.target.dataset.bind === 'nutrition-date') render();

  if (e.target.id === 'import-file' && e.target.files[0]) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!Array.isArray(data.plans) || !Array.isArray(data.sessions)) throw new Error('bad file');
        if (!confirm('Replace your current data with this backup?')) return;
        state = { ...defaultState(), ...data };
        save(); render();
        toast('Backup imported');
      } catch {
        alert('That file is not a valid Workout Program backup.');
      }
    };
    reader.readAsText(e.target.files[0]);
  }
});

async function loadCloudState() {
  if (!supabase || !currentUser) return;
  authBusy = true;
  render();
  const { data, error } = await supabase.from('user_app_data')
    .select('payload')
    .eq('user_id', currentUser.id)
    .maybeSingle();
  if (error) {
    backendError = `Could not load your cloud data: ${error.message}`;
  } else if (data && data.payload && typeof data.payload === 'object') {
    state = { ...defaultState(), ...data.payload };
    localStorage.setItem(`${STORAGE_KEY}:${currentUser.id}`, JSON.stringify(state));
    backendError = '';
  } else {
    state = defaultState();
  }
  authBusy = false;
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
  if (currentUser) await loadCloudState();
  else { authBusy = false; render(); }
  supabase.auth.onAuthStateChange((_event, session) => {
    const user = session ? session.user : null;
    if (user && (!currentUser || currentUser.id !== user.id)) {
      currentUser = user;
      ui.photos = [];
      ui.photosLoadedFor = null;
      loadCloudState();
    } else if (!user && currentUser) {
      currentUser = null;
      state = defaultState();
      ui.photos = [];
      ui.photosLoadedFor = null;
      render();
    }
  });
}

initializeAuth();
