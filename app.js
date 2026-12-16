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

/* ---------- Built-in plans ---------- */
const ex = (name, sets, reps) => ({ name, sets, reps: String(reps) });

const BUILTIN_PLANS = [
  {
    id: 'fullbody',
    name: 'Beginner Full Body (3x/week)',
    days: [
      { name: 'Full Body A', exercises: [
        ex('Back Squat', 3, 5), ex('Bench Press', 3, 5), ex('Barbell Row', 3, 5), ex('Plank (sec)', 3, 45),
      ] },
      { name: 'Full Body B', exercises: [
        ex('Deadlift', 1, 5), ex('Overhead Press', 3, 5), ex('Pull-up', 3, 8), ex('Walking Lunge', 3, 10),
      ] },
    ],
  },
  {
    id: 'ppl',
    name: 'Push / Pull / Legs',
    days: [
      { name: 'Push', exercises: [
        ex('Bench Press', 4, '6-8'), ex('Overhead Press', 3, '8-10'), ex('Incline Dumbbell Press', 3, 10),
        ex('Lateral Raise', 3, '12-15'), ex('Triceps Pushdown', 3, 12),
      ] },
      { name: 'Pull', exercises: [
        ex('Deadlift', 3, 5), ex('Pull-up', 3, 8), ex('Seated Cable Row', 3, 10),
        ex('Face Pull', 3, 15), ex('Biceps Curl', 3, 12),
      ] },
      { name: 'Legs', exercises: [
        ex('Back Squat', 4, '6-8'), ex('Romanian Deadlift', 3, '8-10'), ex('Leg Press', 3, 12),
        ex('Leg Curl', 3, 12), ex('Calf Raise', 4, 15),
      ] },
    ],
  },
  {
    id: 'upperlower',
    name: 'Upper / Lower (4x/week)',
    days: [
      { name: 'Upper', exercises: [
        ex('Bench Press', 4, 6), ex('Barbell Row', 4, 8), ex('Overhead Press', 3, 8),
        ex('Lat Pulldown', 3, 10), ex('Biceps Curl', 2, 12), ex('Overhead Triceps Extension', 2, 12),
      ] },
      { name: 'Lower', exercises: [
        ex('Back Squat', 4, 6), ex('Romanian Deadlift', 3, 8), ex('Bulgarian Split Squat', 3, 10),
        ex('Leg Curl', 3, 12), ex('Calf Raise', 3, 15),
      ] },
    ],
  },
  {
    id: 'bodyweight',
    name: 'Home Bodyweight',
    days: [
      { name: 'Bodyweight Circuit', exercises: [
        ex('Push-up', 3, 15), ex('Bodyweight Squat', 3, 20), ex('Inverted Row', 3, 10),
        ex('Glute Bridge', 3, 15), ex('Plank (sec)', 3, 45),
      ] },
    ],
  },
];

/* ---------- State ---------- */
const STORAGE_KEY = 'workout-program-v1';

function defaultState() {
  return {
    plans: clone(BUILTIN_PLANS),
    activePlanId: 'fullbody',
    nextDay: {},
    sessions: [],
    current: null,
    unit: 'kg',
    restSeconds: 90,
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
const save = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(state));

// UI-only state (not persisted)
const ui = {
  tab: 'today',
  selectedDay: null,
  editingPlan: null,
  progressExercise: null,
  expanded: new Set(),
};

const activePlan = () => state.plans.find((p) => p.id === state.activePlanId) || state.plans[0];

/* ---------- Workout logic ---------- */
function lastPerformance(name) {
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    const e = state.sessions[i].exercises.find((x) => x.name === name);
    if (e && e.sets.length) {
      return e.sets.reduce((best, s) => (num(s.weight) > num(best.weight) ? s : best), e.sets[0]);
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
          weight: last ? last.weight : '',
          reps,
          done: false,
        })),
      };
    }),
  };
  save();
}

function finishWorkout() {
  const cur = state.current;
  const exercises = cur.exercises
    .map((e) => ({ name: e.name, sets: e.sets.filter((s) => s.done).map(({ weight, reps }) => ({ weight: num(weight), reps: num(reps) })) }))
    .filter((e) => e.sets.length);

  if (!exercises.length) {
    if (!confirm('No sets are ticked as done. Discard this workout?')) return;
    state.current = null;
    save();
    render();
    return;
  }

  state.sessions.push({
    id: cur.id,
    date: cur.start,
    end: Date.now(),
    planId: cur.planId,
    dayName: cur.dayName,
    exercises,
  });
  const plan = state.plans.find((p) => p.id === cur.planId);
  if (plan) state.nextDay[plan.id] = (cur.dayIdx + 1) % plan.days.length;
  state.current = null;
  ui.selectedDay = null;
  save();
  stopRest();
  toast('Workout saved 💪');
  ui.tab = 'history';
  render();
}

const sessionVolume = (s) => s.exercises.reduce(
  (t, e) => t + e.sets.reduce((a, set) => a + num(set.weight) * num(set.reps), 0), 0,
);
const sessionSets = (s) => s.exercises.reduce((t, e) => t + e.sets.length, 0);
const e1rm = (w, r) => (r <= 1 ? w : w * (1 + r / 30)); // Epley

/* ---------- Rest timer ---------- */
const rest = { end: 0, interval: null };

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
    const lastTxt = last ? `last: ${last.weight || 'BW'}${last.weight ? ' ' + state.unit : ''} × ${last.reps}` : '';
    return `<li><span>${esc(e.name)} <span class="muted small">${lastTxt}</span></span><span class="muted">${e.sets} × ${esc(e.reps)}</span></li>`;
  }).join('');

  return `
    <p class="muted small">Plan: ${esc(plan.name)}</p>
    <div class="chips">${chips}</div>
    <div class="card">
      <h2>${esc(day.name)}</h2>
      <ul class="plain">${list || '<li class="muted">No exercises in this day.</li>'}</ul>
    </div>
    <button class="primary block" data-action="start" ${day.exercises.length ? '' : 'disabled'}>Start workout</button>
  `;
}

function viewSession() {
  const cur = state.current;
  const mins = Math.floor((Date.now() - cur.start) / 60000);
  const cards = cur.exercises.map((e, ei) => {
    const rows = e.sets.map((s, si) => `
      <span class="num">${si + 1}</span>
      <input class="${s.done ? 'set-done' : ''}" type="number" inputmode="decimal" min="0" step="0.5"
        placeholder="${state.unit}" value="${esc(s.weight)}" data-bind="weight" data-ex="${ei}" data-set="${si}" aria-label="Weight">
      <input class="${s.done ? 'set-done' : ''}" type="number" inputmode="numeric" min="0"
        placeholder="reps" value="${esc(s.reps)}" data-bind="reps" data-ex="${ei}" data-set="${si}" aria-label="Reps">
      <button class="check ${s.done ? 'done' : ''}" data-action="toggle-set" data-ex="${ei}" data-set="${si}" aria-label="Mark set done">✓</button>
    `).join('');
    return `
      <div class="card">
        <div class="row between">
          <h3 class="grow">${esc(e.name)}</h3>
          <span class="muted small">${esc(e.target || '')}</span>
        </div>
        <div class="sets">
          <span class="head">Set</span><span class="head">${state.unit}</span><span class="head">Reps</span><span></span>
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
    ${cards}
    <button class="block" data-action="add-exercise">+ Add exercise</button>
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
      <ul class="plain" style="margin-top:10px">
        ${s.exercises.map((e) => `<li><span>${esc(e.name)}</span><span class="muted small">${
          e.sets.map((set) => `${set.weight || 'BW'}×${set.reps}`).join(', ')
        }</span></li>`).join('')}
      </ul>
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
      <div class="stat"><b>${fmtNum(totalVolume)}</b><span>Total ${state.unit} lifted</span></div>
    </div>`;

  const names = [...new Set(sessions.flatMap((s) => s.exercises.map((e) => e.name)))].sort();
  if (!names.length) {
    return `<h2>Progress</h2>${stats}<div class="empty">Log a workout to see progress charts.</div>`;
  }
  if (!names.includes(ui.progressExercise)) ui.progressExercise = names[0];
  const name = ui.progressExercise;

  const points = [];
  let bestSet = null;
  for (const s of sessions) {
    const e = s.exercises.find((x) => x.name === name);
    if (!e) continue;
    const weighted = e.sets.some((set) => set.weight > 0);
    const value = Math.max(...e.sets.map((set) => (weighted ? e1rm(set.weight, set.reps) : set.reps)));
    points.push({ date: s.date, value, weighted });
    for (const set of e.sets) {
      if (!bestSet || set.weight > bestSet.weight || (set.weight === bestSet.weight && set.reps > bestSet.reps)) bestSet = set;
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
        Best set: <b>${bestSet.weight ? `${bestSet.weight} ${state.unit}` : 'BW'} × ${bestSet.reps}</b>
        · Logged in ${points.length} workout${points.length === 1 ? '' : 's'}
      </p>
    </div>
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

const VIEWS = {
  today: viewToday, plans: viewPlans, history: viewHistory, progress: viewProgress, settings: viewSettings,
};

function render() {
  $('#app').innerHTML = VIEWS[ui.tab]();
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === ui.tab));
}

/* ---------- Actions ---------- */
const cur = () => state.current;

const actions = {
  tab: (el) => { ui.tab = el.dataset.tab; render(); window.scrollTo(0, 0); },

  'pick-day': (el) => { ui.selectedDay = Number(el.dataset.i); render(); },
  start: () => {
    const plan = activePlan();
    const idx = ui.selectedDay ?? (state.nextDay[plan.id] || 0) % plan.days.length;
    startWorkout(plan, idx);
    render();
  },

  'toggle-set': (el) => {
    const set = cur().exercises[el.dataset.ex].sets[el.dataset.set];
    set.done = !set.done;
    save();
    render();
    if (set.done && state.restSeconds > 0) startRest(state.restSeconds);
  },
  'add-set': (el) => {
    const sets = cur().exercises[el.dataset.ex].sets;
    const last = sets[sets.length - 1];
    sets.push({ weight: last ? last.weight : '', reps: last ? last.reps : '', done: false });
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
      sets: [0, 1, 2].map(() => ({ weight: last ? last.weight : '', reps: last ? last.reps : '', done: false })),
    });
    save(); render();
  },
  discard: () => {
    if (!confirm('Discard this workout? Nothing will be saved.')) return;
    state.current = null;
    stopRest();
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

  export: () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `workout-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  },
  import: () => $('#import-file').click(),
  reset: () => {
    if (!confirm('Delete ALL plans and workout history? This cannot be undone.')) return;
    state = defaultState();
    stopRest();
    save(); render();
    toast('Everything reset');
  },
};

const binds = {
  weight: (el) => { cur().exercises[el.dataset.ex].sets[el.dataset.set].weight = el.value; save(); },
  reps: (el) => { cur().exercises[el.dataset.ex].sets[el.dataset.set].reps = el.value; save(); },
  'ed-plan-name': (el) => { ui.editingPlan.name = el.value; },
  'ed-day-name': (el) => { ui.editingPlan.days[el.dataset.day].name = el.value; },
  'ed-ex-name': (el) => { ui.editingPlan.days[el.dataset.day].exercises[el.dataset.x].name = el.value; },
  'ed-ex-sets': (el) => { ui.editingPlan.days[el.dataset.day].exercises[el.dataset.x].sets = el.value; },
  'ed-ex-reps': (el) => { ui.editingPlan.days[el.dataset.day].exercises[el.dataset.x].reps = el.value; },
  'progress-ex': (el) => { ui.progressExercise = el.value; render(); },
  unit: (el) => { state.unit = el.value; save(); },
  rest: (el) => { state.restSeconds = Math.max(0, parseInt(el.value, 10) || 0); save(); },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (el && !el.disabled && actions[el.dataset.action]) actions[el.dataset.action](el);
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

render();
