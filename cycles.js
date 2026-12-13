/* ── Custom Cycles ──
   An alternative to Meditative Cleaning: 2–6 of your own activities that take
   turns (e.g. Drawing ⇄ Cleaning, or Exercise → Meditation → Tea), each with
   its own length and its own soundscape. Every step is saved to the activity
   log as that activity, so drawing time counts as drawing. */

const CYC_LAST_KEY = 'innerscape_custom_cycle_last';
const CYC_SAVED_KEY = 'innerscape_custom_cycles_saved';
const CYC_MODE_KEY = 'innerscape_meditate_mode';
const CYC_MAX_STEPS = 6;
const CYC_CIRC = 2 * Math.PI * 90;

const CYC_SOUNDS = [
  { id: 'brush', name: 'Soft brushing', emoji: '🧹' },
  { id: 'forest', name: 'Forest', emoji: '🌿' },
  { id: 'rain', name: 'Rain', emoji: '🌧' },
  { id: 'ocean', name: 'Ocean waves', emoji: '🌊' },
  { id: 'fire', name: 'Fireplace', emoji: '🔥' },
  { id: 'night', name: 'Night crickets', emoji: '🌙' },
  { id: 'bowls', name: 'Singing bowls', emoji: '🪷' },
  { id: 'chimes', name: 'Wind chimes', emoji: '🎐' },
  { id: 'silence', name: 'Silence', emoji: '🤫' },
];

let cycSetup = { steps: [], rounds: 0 };
let cycState = null;
let cycPreview = null;

/* ── Small helpers ── */
function cycEsc(text) {
  return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function cycLoadJson(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
function cycSaveJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}
function cycActivities() {
  const archived = typeof isArchivedActivity === 'function' ? isArchivedActivity : a => a.archived || a.hidden;
  return loadActivities()
    .filter(a => a && a.id && !archived(a) && a.id !== 'meditation-cleaning')
    .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0) || String(a.name).localeCompare(String(b.name)));
}
function cycActivity(id) {
  return loadActivities().find(a => a.id === id) || { id, name: 'Activity', emoji: '⏱', color: '#a78bfa' };
}
function cycSound(id) {
  return CYC_SOUNDS.find(s => s.id === id) || CYC_SOUNDS[CYC_SOUNDS.length - 1];
}
function cycGuessSound(activity, index) {
  const n = String(activity?.name || '').toLowerCase();
  if (/meditat|breath|yoga|feel/.test(n)) return 'bowls';
  if (/clean|chore|tidy|wash|dish/.test(n)) return 'brush';
  if (/draw|paint|art|sketch|writ|read/.test(n)) return 'rain';
  if (/walk|exercis|physical|run|stretch|dance/.test(n)) return 'forest';
  if (/sleep|rest|nap/.test(n)) return 'night';
  return ['rain', 'bowls', 'ocean', 'chimes', 'fire', 'forest'][index % 6];
}
function cycClampMinutes(v) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(180, Math.max(1, n)) : 10;
}
function cycCycleName(steps) {
  const names = steps.map(s => cycActivity(s.activityId).name);
  return names.length === 2 ? names.join(' ⇄ ') : names.join(' → ');
}
function cycFmt(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/* ── Soundscapes (made live with Web Audio, no files) ── */
function cycNoiseBuffer(ctx, seconds, kind = 'white') {
  const len = ctx.sampleRate * seconds;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    else d[i] = w;
  }
  return buf;
}

// Each builder connects to `out` and returns stop(). `api` collects timers and
// sources so everything stops cleanly.
function cycBuildSoundscape(id, ctx, out) {
  const timers = [];
  const sources = [];
  let alive = true;
  const white = cycNoiseBuffer(ctx, 4, 'white');
  const brown = cycNoiseBuffer(ctx, 6, 'brown');

  const noise = (buf, gain, ...filters) => {
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    let node = src;
    filters.forEach(([type, freq, q]) => {
      const f = ctx.createBiquadFilter();
      f.type = type; f.frequency.value = freq; if (q != null) f.Q.value = q;
      node.connect(f); node = f;
    });
    const g = ctx.createGain(); g.gain.value = gain;
    node.connect(g); g.connect(out);
    src.start(); sources.push(src);
    return g;
  };
  const lfo = (target, rate, depth) => {
    const o = ctx.createOscillator(); o.frequency.value = rate;
    const g = ctx.createGain(); g.gain.value = depth;
    o.connect(g); g.connect(target); o.start(); sources.push(o);
  };
  const tone = (freq, peak, attack, decay, type = 'sine', at = ctx.currentTime) => {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + attack + decay + 0.1);
    return o;
  };
  const burst = (freq, q, peak, dur) => {
    const src = ctx.createBufferSource(); src.buffer = white;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); const t = ctx.currentTime;
    g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(out);
    src.start(t, Math.random() * 3); src.stop(t + dur + 0.02);
  };
  const every = (minS, maxS, fn) => {
    const go = () => {
      if (!alive) return;
      fn();
      timers.push(setTimeout(go, (minS + Math.random() * (maxS - minS)) * 1000));
    };
    timers.push(setTimeout(go, (minS + Math.random() * (maxS - minS)) * 1000));
  };

  if (id === 'brush') {
    const g1 = noise(brown, 0.5, ['lowpass', 400, 0.5], ['bandpass', 450, 0.6]);
    lfo(g1.gain, 0.18, 0.25);
    const g2 = noise(white, 0.025, ['bandpass', 1800, 0.8]);
    lfo(g2.gain, 0.25, 0.012);
  } else if (id === 'forest') {
    noise(white, 0.05, ['lowpass', 600, 0.3]);
    const chirp = (f0, f1, dur) => {
      const t = ctx.currentTime;
      const o = ctx.createOscillator(); o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.05, t + 0.008); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + dur);
    };
    [[2000, 2800, 3200, 4200, 2, 5], [1600, 2200, 2600, 3400, 3, 6], [1200, 1600, 1800, 2400, 4, 7]].forEach(([a, b, c, d, mn, mx]) =>
      every(mn, mx, () => {
        const f0 = a + Math.random() * (b - a), f1 = c + Math.random() * (d - c), dur = 0.06 + Math.random() * 0.08;
        chirp(f0, f1, dur);
        if (Math.random() < 0.4) timers.push(setTimeout(() => alive && chirp(f0 * 1.05, f1 * 0.95, dur * 0.8), dur * 1000 + 80));
      }));
    every(3, 8, () => tone(400 + Math.random() * 400, 0.04, 0.01, 0.4));
  } else if (id === 'rain') {
    noise(white, 0.11, ['highpass', 500], ['lowpass', 5000]);
    const g = noise(brown, 0.25, ['lowpass', 900]);
    lfo(g.gain, 0.07, 0.08);
    every(0.03, 0.16, () => burst(2500 + Math.random() * 3500, 3, 0.05 + Math.random() * 0.08, 0.025));
  } else if (id === 'ocean') {
    const swell = noise(brown, 0.0, ['lowpass', 700, 0.4]);
    swell.gain.value = 0.24; lfo(swell.gain, 0.085, 0.22);
    const foam = noise(white, 0.0, ['bandpass', 1400, 0.5]);
    foam.gain.value = 0.035; lfo(foam.gain, 0.085, 0.032);
  } else if (id === 'fire') {
    const rumble = noise(brown, 0.45, ['lowpass', 260]);
    lfo(rumble.gain, 0.3, 0.12);
    noise(white, 0.012, ['bandpass', 900, 0.6]);
    every(0.05, 0.45, () => burst(1800 + Math.random() * 4000, 1.5, 0.08 + Math.random() * 0.22, 0.006 + Math.random() * 0.02));
    every(2, 7, () => { for (let i = 0; i < 4; i++) timers.push(setTimeout(() => alive && burst(1200 + Math.random() * 2500, 2, 0.12, 0.012), i * (30 + Math.random() * 60))); });
  } else if (id === 'night') {
    const wind = noise(brown, 0.18, ['lowpass', 380]);
    lfo(wind.gain, 0.05, 0.08);
    const cricket = (freq) => {
      const pulses = 3 + Math.floor(Math.random() * 2);
      for (let i = 0; i < pulses; i++) tone(freq, 0.022, 0.006, 0.03, 'sine', ctx.currentTime + i * 0.055);
    };
    every(0.9, 1.6, () => cricket(4300 + Math.random() * 100));
    every(1.3, 2.4, () => cricket(3800 + Math.random() * 100));
    every(6, 14, () => tone(620 + Math.random() * 60, 0.012, 0.3, 1.2));
  } else if (id === 'bowls') {
    [110, 165.4, 220.7].forEach((f, i) => {
      const o = ctx.createOscillator(); o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = 0.05 / (i + 1);
      o.connect(g); g.connect(out); o.start(); sources.push(o);
      lfo(g.gain, 0.05 + i * 0.03, 0.02 / (i + 1));
    });
    const strike = () => {
      const base = [196, 220, 261.6][Math.floor(Math.random() * 3)];
      [[1, 0.09, 9], [2.71, 0.035, 6], [5.12, 0.015, 3.5], [1.006, 0.05, 8]].forEach(([m, p, d]) => tone(base * m, p, 0.02, d));
    };
    timers.push(setTimeout(() => alive && strike(), 1500));
    every(18, 35, strike);
  } else if (id === 'chimes') {
    const air = noise(white, 0.02, ['bandpass', 800, 0.5]);
    lfo(air.gain, 0.06, 0.015);
    const notes = [1046.5, 1174.7, 1318.5, 1568, 1760, 2093];
    every(1.2, 4.5, () => {
      const n = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        const f = notes[Math.floor(Math.random() * notes.length)];
        const at = ctx.currentTime + i * (0.12 + Math.random() * 0.25);
        tone(f, 0.035, 0.004, 2.5 + Math.random() * 1.5, 'sine', at);
        tone(f * 2.76, 0.008, 0.004, 1.2, 'sine', at);
      }
    });
  }

  return {
    stop() {
      alive = false;
      timers.forEach(clearTimeout);
      sources.forEach(s => { try { s.stop(); } catch {} });
    },
  };
}

function cycNewAudioContext() {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  if (ctx.state === 'suspended') ctx.resume();
  const unlock = ctx.createBufferSource();
  unlock.buffer = ctx.createBuffer(1, 1, 22050);
  unlock.connect(ctx.destination); unlock.start(0);
  return ctx;
}

function cycChime(ctx, volume) {
  const t = ctx.currentTime;
  const vol = Math.min(volume * 0.4, 0.2);
  [[528, 1, 3.5], [530, 0.3, 3], [1580, 0.15, 2], [2640, 0.06, 1.2]].forEach(([f, p, d]) => {
    const o = ctx.createOscillator(); o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol * p, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
    o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + d + 0.1);
  });
}

/* ── Sound preview on the setup screen ── */
function cycStopPreview() {
  if (!cycPreview) return;
  const p = cycPreview; cycPreview = null;
  clearTimeout(p.timer);
  try {
    p.gain.gain.linearRampToValueAtTime(0, p.ctx.currentTime + 0.4);
    setTimeout(() => { p.scape.stop(); p.ctx.close(); }, 450);
  } catch {}
  document.querySelectorAll('.cyc-preview-btn.playing').forEach(b => { b.classList.remove('playing'); b.textContent = '▶'; });
}

function cycTogglePreview(soundId, button) {
  const same = cycPreview && cycPreview.soundId === soundId && cycPreview.button === button;
  cycStopPreview();
  if (same || soundId === 'silence') return;
  try {
    const ctx = cycNewAudioContext();
    const gain = ctx.createGain(); gain.gain.value = 0;
    gain.connect(ctx.destination);
    gain.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 0.6);
    const scape = cycBuildSoundscape(soundId, ctx, gain);
    cycPreview = { ctx, gain, scape, soundId, button, timer: setTimeout(cycStopPreview, 8000) };
    button.classList.add('playing'); button.textContent = '■';
  } catch (e) { console.warn('Preview failed', e); }
}

/* ── Setup screen ── */
function initCycles() {
  const view = document.getElementById('view-meditate');
  if (!view || !document.getElementById('cyc-setup')) return;

  const last = cycLoadJson(CYC_LAST_KEY, null);
  if (last && Array.isArray(last.steps) && last.steps.length >= 2) {
    cycSetup = { steps: last.steps.map(s => ({ ...s, minutes: cycClampMinutes(s.minutes) })), rounds: last.rounds || 0 };
  } else {
    const acts = cycActivities();
    cycSetup = {
      steps: acts.slice(0, 2).map((a, i) => ({ activityId: a.id, minutes: 15, sound: cycGuessSound(a, i) })),
      rounds: 0,
    };
  }

  document.querySelectorAll('[data-med-mode]').forEach(btn =>
    btn.addEventListener('click', () => cycSetMode(btn.dataset.medMode)));
  cycSetMode(localStorage.getItem(CYC_MODE_KEY) === 'cycle' ? 'cycle' : 'classic');

  $('#cyc-add-step').addEventListener('click', () => {
    if (cycSetup.steps.length >= CYC_MAX_STEPS) return;
    const acts = cycActivities();
    const used = new Set(cycSetup.steps.map(s => s.activityId));
    const next = acts.find(a => !used.has(a.id)) || acts[0];
    if (!next) return;
    cycSetup.steps.push({ activityId: next.id, minutes: 10, sound: cycGuessSound(next, cycSetup.steps.length) });
    cycRenderSetup();
  });
  $('#cyc-rounds').addEventListener('change', e => { cycSetup.rounds = parseInt(e.target.value, 10) || 0; cycRemember(); });
  $('#cyc-save-preset').addEventListener('click', cycSavePreset);
  $('#cyc-begin-btn').addEventListener('click', cycStart);
  $('#cyc-skip-btn').addEventListener('click', cycSkipStep);
  $('#cyc-end-btn').addEventListener('click', () => cycFinish(Date.now()));
  $('#cyc-save-btn').addEventListener('click', cycSaveSession);
  $('#cyc-discard-btn').addEventListener('click', cycDiscardSession);
  $('#cyc-vol-slider').addEventListener('input', e => {
    if (!cycState) return;
    cycState.volume = parseInt(e.target.value, 10) / 100;
    cycApplyVolume();
  });
  $('#cyc-mute-btn').addEventListener('click', () => {
    if (!cycState) return;
    cycState.muted = !cycState.muted;
    $('#cyc-mute-btn').textContent = cycState.muted ? '🔇' : '🔊';
    cycApplyVolume();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && cycState?.running) { cycTick(); cycRequestWakeLock(); }
  });

  cycRenderSetup();
}

function cycSetMode(mode) {
  try { localStorage.setItem(CYC_MODE_KEY, mode); } catch {}
  const isCycle = mode === 'cycle';
  document.querySelectorAll('[data-med-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.medMode === mode)));
  const classicRunning = typeof medState !== 'undefined' && medState.running;
  if (classicRunning || cycState) return;
  $('#med-setup').classList.toggle('hidden', isCycle);
  $('#med-history').classList.toggle('hidden', isCycle);
  $('#med-empty').classList.toggle('cyc-hide', isCycle);
  $('#cyc-setup').classList.toggle('hidden', !isCycle);
  $('#med-view-title').textContent = isCycle ? 'Custom Cycle' : 'Meditative Cleaning';
  $('#med-view-subtitle').textContent = isCycle ? 'Your activities, taking turns' : 'Clean body, clear mind';
  if (isCycle && $('#cyc-steps')) cycRenderSetup();
  if (!isCycle) cycStopPreview();
}

function cycRemember() {
  if (cycSetup.steps.length >= 2) cycSaveJson(CYC_LAST_KEY, cycSetup);
}

function cycRenderSetup() {
  const acts = cycActivities();
  // Activities may arrive after start-up (first sync), or one may have been archived.
  const known = new Set(acts.map(a => a.id));
  if (acts.length) cycSetup.steps = cycSetup.steps.filter(s => known.has(s.activityId));
  acts.filter(a => !cycSetup.steps.some(s => s.activityId === a.id))
    .slice(0, Math.max(0, 2 - cycSetup.steps.length))
    .forEach(a => cycSetup.steps.push({ activityId: a.id, minutes: 15, sound: cycGuessSound(a, cycSetup.steps.length) }));
  const list = $('#cyc-steps');
  list.innerHTML = cycSetup.steps.map((step, i) => {
    const act = cycActivity(step.activityId);
    const options = acts.map(a => `<option value="${cycEsc(a.id)}"${a.id === step.activityId ? ' selected' : ''}>${cycEsc(`${a.emoji || ''} ${a.name}`)}</option>`).join('');
    const sounds = CYC_SOUNDS.map(s => `<option value="${s.id}"${s.id === step.sound ? ' selected' : ''}>${s.emoji} ${cycEsc(s.name)}</option>`).join('');
    return `<div class="cyc-step" style="--cyc-color:${cycEsc(act.color || '#a78bfa')}" data-index="${i}">
      <div class="cyc-step-head">
        <span class="cyc-step-num">${i + 1}</span>
        <select class="cyc-select cyc-activity" aria-label="Activity ${i + 1}">${options}</select>
        ${cycSetup.steps.length > 2 ? `<button type="button" class="cyc-remove" aria-label="Remove activity ${i + 1}">✕</button>` : ''}
      </div>
      <div class="cyc-step-row">
        <div class="med-duration-control cyc-duration">
          <button class="med-dur-btn" type="button" data-change="-5" aria-label="5 minutes less">−</button>
          <label class="med-duration-input-wrap">
            <input type="number" class="cyc-minutes" min="1" max="180" inputmode="numeric" value="${step.minutes}" aria-label="Minutes for activity ${i + 1}">
            <span>min</span>
          </label>
          <button class="med-dur-btn" type="button" data-change="5" aria-label="5 minutes more">+</button>
        </div>
        <div class="cyc-sound-pick">
          <select class="cyc-select cyc-sound" aria-label="Sound for activity ${i + 1}">${sounds}</select>
          <button type="button" class="cyc-preview-btn" aria-label="Listen to this sound">▶</button>
        </div>
      </div>
    </div>`;
  }).join('');

  list.querySelectorAll('.cyc-step').forEach(row => {
    const i = Number(row.dataset.index);
    const step = cycSetup.steps[i];
    row.querySelector('.cyc-activity').addEventListener('change', e => { step.activityId = e.target.value; cycRemember(); cycRenderSetup(); });
    row.querySelector('.cyc-sound').addEventListener('change', e => { step.sound = e.target.value; cycStopPreview(); cycRemember(); });
    row.querySelector('.cyc-minutes').addEventListener('change', e => { step.minutes = cycClampMinutes(e.target.value); e.target.value = step.minutes; cycRemember(); });
    row.querySelectorAll('[data-change]').forEach(b => b.addEventListener('click', () => {
      const delta = parseInt(b.dataset.change, 10);
      step.minutes = cycClampMinutes(step.minutes + (step.minutes + delta < 5 && delta < 0 ? -1 : delta));
      row.querySelector('.cyc-minutes').value = step.minutes; cycRemember();
    }));
    row.querySelector('.cyc-preview-btn').addEventListener('click', e => cycTogglePreview(step.sound, e.currentTarget));
    const remove = row.querySelector('.cyc-remove');
    if (remove) remove.addEventListener('click', () => { cycSetup.steps.splice(i, 1); cycRemember(); cycRenderSetup(); });
  });

  $('#cyc-add-step').classList.toggle('hidden', cycSetup.steps.length >= CYC_MAX_STEPS || acts.length === 0);
  $('#cyc-rounds').value = String(cycSetup.rounds || 0);
  const total = cycSetup.steps.reduce((s, x) => s + x.minutes, 0);
  $('#cyc-round-length').textContent = `One round = ${total} min`;
  cycRenderPresets();
  cycRemember();
}

function cycRenderPresets() {
  const saved = cycLoadJson(CYC_SAVED_KEY, []);
  const wrap = $('#cyc-presets');
  if (!saved.length) { wrap.innerHTML = ''; wrap.classList.add('hidden'); return; }
  wrap.classList.remove('hidden');
  wrap.innerHTML = `<div class="cyc-presets-label">Your saved cycles</div>` + saved.map(p =>
    `<span class="cyc-chip"><button type="button" class="cyc-chip-load" data-id="${cycEsc(p.id)}">${cycEsc(p.name)}</button><button type="button" class="cyc-chip-del" data-id="${cycEsc(p.id)}" aria-label="Delete ${cycEsc(p.name)}">✕</button></span>`).join('');
  wrap.querySelectorAll('.cyc-chip-load').forEach(b => b.addEventListener('click', () => {
    const p = saved.find(x => x.id === b.dataset.id);
    if (!p) return;
    cycSetup = { steps: p.steps.map(s => ({ ...s })), rounds: p.rounds || 0 };
    cycRenderSetup();
    showToast(`Loaded ${p.name}`);
  }));
  wrap.querySelectorAll('.cyc-chip-del').forEach(b => b.addEventListener('click', () => {
    const p = saved.find(x => x.id === b.dataset.id);
    if (!p || !confirm(`Delete the saved cycle "${p.name}"?`)) return;
    cycSaveJson(CYC_SAVED_KEY, saved.filter(x => x.id !== p.id));
    cycRenderPresets();
  }));
}

function cycSavePreset() {
  const name = prompt('Name this cycle', cycCycleName(cycSetup.steps));
  if (!name || !name.trim()) return;
  const saved = cycLoadJson(CYC_SAVED_KEY, []);
  saved.unshift({ id: Date.now().toString(36), name: name.trim().slice(0, 60), steps: cycSetup.steps.map(s => ({ ...s })), rounds: cycSetup.rounds || 0 });
  cycSaveJson(CYC_SAVED_KEY, saved.slice(0, 12));
  cycRenderPresets();
  showToast('Cycle saved ✦');
}

/* ── Running a cycle ── */
async function cycRequestWakeLock() {
  try {
    if ('wakeLock' in navigator && cycState?.running && !cycState.wakeLock) {
      cycState.wakeLock = await navigator.wakeLock.request('screen');
      cycState.wakeLock.addEventListener('release', () => { if (cycState) cycState.wakeLock = null; });
    }
  } catch {}
}

function cycStart() {
  if (cycSetup.steps.length < 2) { showToast('Add at least two activities'); return; }
  cycStopPreview();
  const now = Date.now();
  cycState = {
    steps: cycSetup.steps.map(s => ({ ...s })),
    rounds: cycSetup.rounds || 0,
    name: cycCycleName(cycSetup.steps),
    sessionId: 'cyc' + now.toString(36),
    running: true,
    index: 0, round: 1,
    stepStart: now,
    stepEnd: now + cycSetup.steps[0].minutes * 60000,
    sessionStart: now,
    segments: [],
    muted: false, volume: parseInt($('#cyc-vol-slider').value, 10) / 100 || 0.5,
    ctx: null, master: null, scapes: {}, tickId: null, wakeLock: null,
  };

  try {
    const ctx = cycNewAudioContext();
    const master = ctx.createGain(); master.gain.value = cycState.volume; master.connect(ctx.destination);
    cycState.ctx = ctx; cycState.master = master;
    [...new Set(cycState.steps.map(s => s.sound))].filter(id => id !== 'silence').forEach(id => {
      const gain = ctx.createGain(); gain.gain.value = 0; gain.connect(master);
      cycState.scapes[id] = { gain, scape: cycBuildSoundscape(id, ctx, gain) };
    });
  } catch (e) { console.warn('Cycle audio failed', e); }

  $('#cyc-setup').classList.add('hidden');
  $('#cyc-active').classList.remove('hidden');
  $('#cyc-complete').classList.add('hidden');
  document.querySelector('.med-mode-switch')?.classList.add('hidden');
  $('#cyc-mute-btn').textContent = '🔊';
  cycShowStep();
  cycRequestWakeLock();
  cycState.tickId = setInterval(cycTick, 500);
}

function cycApplyVolume() {
  if (!cycState?.master) return;
  cycState.master.gain.linearRampToValueAtTime(cycState.muted ? 0 : cycState.volume, cycState.ctx.currentTime + 0.1);
}

function cycCrossfade() {
  if (!cycState?.ctx) return;
  const current = cycState.steps[cycState.index].sound;
  const t = cycState.ctx.currentTime;
  Object.entries(cycState.scapes).forEach(([id, s]) => {
    s.gain.gain.cancelScheduledValues(t);
    s.gain.gain.setValueAtTime(s.gain.gain.value, t);
    s.gain.gain.linearRampToValueAtTime(id === current ? 1 : 0, t + 2.5);
  });
}

function cycShowStep() {
  const step = cycState.steps[cycState.index];
  const act = cycActivity(step.activityId);
  const next = cycState.steps[(cycState.index + 1) % cycState.steps.length];
  const sound = cycSound(step.sound);
  const box = $('#cyc-active');
  box.style.setProperty('--cyc-color', act.color || '#a78bfa');
  box.classList.add('cyc-step-change');
  setTimeout(() => box.classList.remove('cyc-step-change'), 800);
  $('#cyc-step-icon').textContent = act.emoji || '⏱';
  $('#cyc-step-name').textContent = act.name;
  $('#cyc-step-meta').textContent = `Step ${cycState.index + 1} of ${cycState.steps.length} · Round ${cycState.round}${cycState.rounds ? ` of ${cycState.rounds}` : ''}`;
  $('#cyc-next').textContent = `Next: ${cycActivity(next.activityId).emoji || ''} ${cycActivity(next.activityId).name}`;
  $('#cyc-sound-name').textContent = `${sound.emoji} ${sound.name}`;
  cycCrossfade();
  cycUpdateClock();
}

function cycUpdateClock() {
  const step = cycState.steps[cycState.index];
  const left = cycState.stepEnd - Date.now();
  $('#cyc-timer-text').textContent = cycFmt(left);
  const progress = Math.max(0, Math.min(1, left / (step.minutes * 60000)));
  $('#cyc-timer-ring').style.strokeDashoffset = CYC_CIRC * (1 - progress);
}

// Ends the current step at `at` and moves on. Returns false when the cycle is done.
function cycAdvance(at) {
  const step = cycState.steps[cycState.index];
  cycState.segments.push({ activityId: step.activityId, start: cycState.stepStart, end: at, round: cycState.round, step: cycState.index + 1 });
  cycState.index++;
  if (cycState.index >= cycState.steps.length) {
    cycState.index = 0;
    if (cycState.rounds && cycState.round >= cycState.rounds) return false;
    cycState.round++;
  }
  cycState.stepStart = at;
  cycState.stepEnd = at + cycState.steps[cycState.index].minutes * 60000;
  return true;
}

function cycTick() {
  if (!cycState?.running) return;
  const now = Date.now();
  let moved = false;
  // Uses real clock time, so a locked phone catches up correctly.
  while (cycState.running && now >= cycState.stepEnd) {
    const end = cycState.stepEnd;
    if (!cycAdvance(end)) { cycFinish(end, true); return; }
    moved = true;
  }
  if (moved) {
    if (cycState.ctx && !cycState.muted) cycChime(cycState.ctx, cycState.volume);
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    cycShowStep();
  } else {
    cycUpdateClock();
  }
}

function cycSkipStep() {
  if (!cycState?.running) return;
  if (!cycAdvance(Date.now())) { cycFinish(Date.now(), true); return; }
  if (cycState.ctx && !cycState.muted) cycChime(cycState.ctx, cycState.volume);
  cycShowStep();
}

function cycStopAudio() {
  if (!cycState) return;
  clearInterval(cycState.tickId);
  try { cycState.wakeLock?.release(); } catch {}
  const { ctx, master, scapes } = cycState;
  if (!ctx) return;
  try {
    master.gain.linearRampToValueAtTime(0, ctx.currentTime + 1);
    setTimeout(() => { Object.values(scapes).forEach(s => s.scape.stop()); ctx.close(); }, 1100);
  } catch {}
}

function cycFinish(at, alreadyAdvanced = false) {
  if (!cycState?.running) return;
  cycState.running = false;
  // Keep the step that was in progress if it lasted at least a minute.
  if (!alreadyAdvanced && at - cycState.stepStart >= 60000) {
    const step = cycState.steps[cycState.index];
    cycState.segments.push({ activityId: step.activityId, start: cycState.stepStart, end: at, round: cycState.round, step: cycState.index + 1 });
  }
  if (alreadyAdvanced && cycState.ctx && !cycState.muted) cycChime(cycState.ctx, cycState.volume);
  cycStopAudio();

  const totals = {};
  cycState.segments.forEach(s => { totals[s.activityId] = (totals[s.activityId] || 0) + (s.end - s.start); });
  const totalMin = Math.round(Object.values(totals).reduce((a, b) => a + b, 0) / 60000);
  $('#cyc-stat-time').textContent = totalMin || '<1';
  $('#cyc-stat-rounds').textContent = cycState.segments.length ? Math.max(...cycState.segments.map(s => s.round)) : 0;
  $('#cyc-breakdown').innerHTML = Object.entries(totals).map(([id, ms]) => {
    const a = cycActivity(id);
    return `<div class="cyc-breakdown-row"><span>${cycEsc(`${a.emoji || ''} ${a.name}`)}</span><b>${Math.round(ms / 60000)} min</b></div>`;
  }).join('') || '<p class="cyc-muted">Nothing long enough to log.</p>';
  $('#cyc-save-btn').disabled = !cycState.segments.length;
  $('#cyc-active').classList.add('hidden');
  $('#cyc-complete').classList.remove('hidden');
}

function cycSaveSession() {
  if (!cycState) return;
  const segments = cycState.segments.filter(s => s.end - s.start >= 30000);
  const entries = loadTimeEntries();
  const ids = new Set(entries.map(e => e.id));
  segments.forEach(s => {
    const id = `cyc-${s.start}-${s.activityId}`;
    if (ids.has(id)) return;
    entries.push({
      id,
      activityId: s.activityId,
      startTime: s.start,
      endTime: s.end,
      tracking_mode: 'primary',
      cycle: { session: cycState.sessionId, name: cycState.name, round: s.round, step: s.step },
    });
  });
  saveTimeEntries(entries);

  const acts = loadActivities();
  segments.forEach(s => {
    const a = acts.find(x => x.id === s.activityId);
    if (a) { a.usageCount = (a.usageCount || 0) + 1; a.lastUsed = s.end; }
  });
  saveActivities(acts);

  cycState = null;
  cycBackToSetup();
  if (typeof renderTimerStats === 'function') try { renderTimerStats(); } catch {}
  showToast(`Saved ${segments.length} ${segments.length === 1 ? 'activity' : 'activities'} to your log ✦`);
}

function cycDiscardSession() {
  if (!confirm('Discard this session? Nothing will be logged.')) return;
  cycState = null;
  cycBackToSetup();
}

function cycBackToSetup() {
  $('#cyc-complete').classList.add('hidden');
  $('#cyc-active').classList.add('hidden');
  document.querySelector('.med-mode-switch')?.classList.remove('hidden');
  cycSetMode('cycle');
  cycRenderSetup();
}

window.initCycles = initCycles;
