'use strict';
const STORE = 'focus.v1';
const DEFAULTS = { focus:25, short:5, long:15, goal:120, sound:true, notify:false, light:false };
const LIMITS = { focus:180, short:60, long:90, goal:1440 };
const NAMES = { focus:'Focus', short:'Short break', long:'Long break' };
const $ = id => document.getElementById(id);
const all = selector => document.querySelectorAll(selector);
const say = text => { $('message').textContent = text; };

/* ---------- Dates (the phone's local time) ---------- */
const dayKey = time => {
  const d = new Date(time);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
};
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return d; };

/* ---------- Saving and loading ---------- */
// Makes sure a setting is valid, otherwise uses the default
function clean(key, value) {
  if (typeof DEFAULTS[key] === 'boolean') return typeof value === 'boolean' ? value : DEFAULTS[key];
  const n = Math.round(Number(value));
  return n >= 1 ? Math.min(n, LIMITS[key]) : DEFAULTS[key];
}

function load() {
  const data = { settings:{ ...DEFAULTS }, tasks:[], sessions:[],
    timer:{ mode:'focus', endAt:null, left:null, total:null, count:0 } };
  let raw = null;
  try {
    raw = localStorage.getItem(STORE);
    const saved = JSON.parse(raw) || {};
    for (const key in DEFAULTS) data.settings[key] = clean(key, saved.settings?.[key]);
    if (Array.isArray(saved.tasks))
      data.tasks = saved.tasks.filter(t => t && typeof t.title === 'string' && typeof t.day === 'string');
    if (Array.isArray(saved.sessions))
      data.sessions = saved.sessions.filter(s => s && Number.isFinite(s.at) && Number.isFinite(s.min));
    const t = saved.timer;
    if (t && NAMES[t.mode]) {
      const num = v => Number.isFinite(v) && v > 0 ? v : null;
      data.timer = { mode:t.mode, endAt:num(t.endAt), left:num(t.left), total:num(t.total), count:num(t.count) || 0 };
    }
  } catch {
    // Keep a copy of damaged data before starting fresh
    try { if (raw) localStorage.setItem(STORE + '.bad', raw); } catch {}
    say('Saved data could not be read, so defaults are in use.');
  }
  return data;
}

function save() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); }
  catch { say('Could not save. Check your phone storage.'); }
}

let state = load();

/* ---------- Timer ---------- */
const duration = () => state.settings[state.timer.mode] * 60000;

// Time left is worked out from the END TIME, so it stays accurate in the background
function remaining() {
  const t = state.timer;
  return t.endAt ? Math.max(0, t.endAt - Date.now()) : t.left ?? duration();
}

function go(mode) { Object.assign(state.timer, { mode, endAt:null, left:null, total:null }); }

function toggle() {
  const t = state.timer;
  if (t.endAt) {
    if (remaining() <= 0) return tick();
    t.left = remaining();
    t.endAt = null;
  } else {
    if (t.left === null) t.total = duration();
    t.endAt = Date.now() + remaining();
    unlockSound();
  }
  say(''); save(); drawTimer();
}

function finish() {
  const t = state.timer, was = t.mode;
  if (was === 'focus') {
    state.sessions.push({ at:t.endAt, min:Math.round((t.total || duration()) / 60000) });
    t.count++;
    go(t.count % 4 === 0 ? 'long' : 'short'); // long break after every 4th session
  } else go('focus');
  save(); drawAll();
  alertDone(`${NAMES[was]} finished. Next: ${NAMES[t.mode]}.`);
}

function tick() {
  if (!state.timer.endAt) return;
  if (remaining() <= 0) finish(); else drawTimer();
}

/* ---------- Alerts ---------- */
let audio = null;
// Android only allows sound after a tap, so this runs when you press Start
function unlockSound() { try { audio ||= new AudioContext(); audio.resume(); } catch {} }

async function alertDone(text) {
  say(text);
  if (state.settings.sound) {
    navigator.vibrate?.(300);
    if (audio) {
      const tone = audio.createOscillator(), volume = audio.createGain();
      tone.connect(volume).connect(audio.destination);
      tone.frequency.value = 880; volume.gain.value = 0.2;
      tone.start(); tone.stop(audio.currentTime + 0.6);
    }
  }
  if (state.settings.notify && window.Notification?.permission === 'granted') {
    try {
      const worker = await navigator.serviceWorker.ready;
      await worker.showNotification('FOCUS', { body:text, icon:'icon-192.png', tag:'focus' });
    } catch {}
  }
}

/* ---------- Screen drawing ---------- */
function drawTimer() {
  const t = state.timer, left = remaining(), sec = Math.ceil(left / 1000);
  $('time').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  $('ring').style.setProperty('--p', Math.max(0, 100 - left / (t.total || duration()) * 100));
  $('mode').textContent = NAMES[t.mode];
  $('start').textContent = t.endAt ? 'Pause' : t.left !== null ? 'Resume' : 'Start';
  $('cycle').textContent = `${t.count % 4} of 4 sessions towards a long break`;
}

function taskRow(task) {
  // textContent is used so typed text can never run as code
  const [li, box, text, tag, del] = ['li', 'input', 'span', 'small', 'button'].map(n => document.createElement(n));
  li.className = `p${task.pri}${task.done ? ' done' : ''}`;
  box.type = 'checkbox'; box.checked = !!task.done; box.ariaLabel = 'Completed';
  text.textContent = task.title;
  tag.textContent = ['High', 'Medium', 'Low'][task.pri - 1] || '';
  del.textContent = '✕'; del.ariaLabel = 'Delete task';
  box.onchange = () => { task.done = box.checked ? Date.now() : null; save(); drawAll(); };
  del.onclick = () => { state.tasks = state.tasks.filter(t => t !== task); save(); drawAll(); };
  li.append(box, text, tag, del);
  return li;
}

function drawTasks() {
  const tasks = state.tasks.filter(t => t.day === $('day').value)
    .sort((a, b) => !!a.done - !!b.done || a.pri - b.pri);
  const done = tasks.filter(t => t.done).length;
  $('counts').textContent = tasks.length
    ? `${done} completed, ${tasks.length - done} pending` : 'No tasks for this day. Add one above.';
  $('list').replaceChildren(...tasks.map(taskRow));
}

const minutesOn = key => state.sessions.filter(s => dayKey(s.at) === key).reduce((sum, s) => sum + s.min, 0);

// Days in a row with a focus session (today may still be empty)
function streak() {
  const days = new Set(state.sessions.map(s => dayKey(s.at)));
  let i = days.has(dayKey(Date.now())) ? 0 : 1, count = 0;
  while (days.has(dayKey(daysAgo(i++)))) count++;
  return count;
}

function drawStats() {
  const now = dayKey(Date.now()), minutes = minutesOn(now);
  const tiles = [
    ['Focus minutes today', minutes],
    ['Sessions today', state.sessions.filter(s => dayKey(s.at) === now).length],
    ['Tasks done today', state.tasks.filter(t => t.done && dayKey(t.done) === now).length],
    ['Daily goal reached', Math.min(100, Math.round(minutes / state.settings.goal * 100)) + '%'],
    ['Day streak', streak()]
  ];
  $('tiles').innerHTML = tiles.map(([label, value]) => `<div><b>${value}</b>${label}</div>`).join('');

  const week = [6, 5, 4, 3, 2, 1, 0].map(n => {
    const d = daysAgo(n);
    return { name:d.toLocaleDateString('en', { weekday:'short' }), min:minutesOn(dayKey(d)) };
  });
  const max = Math.max(1, ...week.map(d => d.min));
  $('chart').innerHTML = week.map(d =>
    `<div class="bar">${d.min}<i style="height:${d.min / max * 70}%"></i>${d.name}</div>`).join('');
}

function drawSettings() {
  for (const input of all('[data-key]')) {
    const value = state.settings[input.dataset.key];
    if (input.type === 'checkbox') input.checked = value; else input.value = value;
  }
  document.body.classList.toggle('light', state.settings.light);
}

function drawAll() { drawTimer(); drawTasks(); drawStats(); drawSettings(); }

/* ---------- Buttons and events (each attached once) ---------- */
$('start').onclick = toggle;
$('reset').onclick = () => { go(state.timer.mode); say(''); save(); drawTimer(); };
$('skip').onclick = () => { go(state.timer.mode === 'focus' ? 'short' : 'focus'); say(''); save(); drawTimer(); };

$('taskForm').onsubmit = event => {
  event.preventDefault();
  const title = $('title').value.trim();
  if (!title) return say('Type a task name first.');
  state.tasks.push({ title, pri:Number($('priority').value), day:$('day').value, done:null });
  $('title').value = '';
  say(''); save(); drawAll();
};

let today = dayKey(Date.now());
$('day').value = today;
$('day').onchange = () => { $('day').value ||= today; drawTasks(); };

for (const input of all('[data-key]')) input.onchange = async () => {
  const key = input.dataset.key;
  state.settings[key] = clean(key, input.type === 'checkbox' ? input.checked : input.value);
  if (key === 'notify' && input.checked) {
    const answer = window.Notification ? await Notification.requestPermission() : 'denied';
    if (answer !== 'granted') { state.settings.notify = false; say('Notifications are blocked or not supported here.'); }
  }
  save(); drawAll();
};

$('wipe').onclick = () => {
  if (!confirm('Delete all tasks, history and settings?')) return;
  localStorage.removeItem(STORE);
  localStorage.removeItem(STORE + '.bad');
  location.reload();
};

for (const button of all('nav button')) button.onclick = () => {
  for (const page of all('section')) page.hidden = page.id !== button.dataset.view;
  for (const other of all('nav button')) other.classList.toggle('on', other === button);
  say(''); drawAll();
};

// Catch up when you come back to the app
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const now = dayKey(Date.now());
  if (now !== today) { today = now; $('day').value = now; }
  tick(); drawAll();
});
window.addEventListener('storage', () => { state = load(); drawAll(); }); // another tab saved

drawAll();
tick();                  // records a session that ended while the app was closed
setInterval(tick, 250);  // the only interval in the app

if ('serviceWorker' in navigator) navigator.serviceWorker.register('service-worker.js').catch(() => {});
