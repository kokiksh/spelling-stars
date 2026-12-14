// Spelling Stars — listen & spell
(() => {
  const SESSION = 8;
  const INTERVALS = [0, 1, 2, 4, 8, 16]; // days until next review, by box
  const MASTER = 3; // box >= 3 counts as "got it"
  const STAMPS = ['🦄','🌈','⭐','🍓','🐱','🐰','🦋','🌸','🍩','🐶','🐼','🦊','🍭','🎀','🐬','🌙','🍒','🐣','🧁','🌻','🐨','🦘','🍉','🐝'];
  const KEY = 'spelling-stars-v1';

  // ---------- state ----------
  const S = Object.assign({ words: {}, card: [], album: [], ext: false, total: 0 }, JSON.parse(localStorage.getItem(KEY) || '{}'));
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));
  const today = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000);
  const ws = id => S.words[id] || (S.words[id] = { box: 0, due: 0, seen: 0, ok: 0 });

  // ---------- data ----------
  const ITEMS = []; // flat list with week/group info
  DATA.weeks.forEach(wk => wk.groups.forEach(g => g.items.forEach(it =>
    ITEMS.push(Object.assign({}, it, { week: wk.week, type: g.type, pats: g.pats })))));
  const usable = it => S.ext || it.type !== 'extension';
  const weekItems = w => ITEMS.filter(it => it.week === w && usable(it));
  const uniq = arr => { const seen = new Set(); return arr.filter(it => !seen.has(it.id) && seen.add(it.id)); };
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const isDue = it => { const s = S.words[it.id]; return s && s.seen && s.due <= today(); };
  const mastered = it => (S.words[it.id] || {}).box >= MASTER;
  const mistakes = () => uniq(ITEMS.filter(it => { const s = S.words[it.id]; return s && s.seen && s.box === 0; }));

  function pick(list) {
    const fresh = shuffle(list.filter(it => !S.words[it.id] || !S.words[it.id].seen));
    const due = shuffle(list.filter(isDue));
    const weak = shuffle(list.filter(it => !mastered(it) && !isDue(it) && S.words[it.id] && S.words[it.id].seen));
    const rest = shuffle(list.filter(it => mastered(it) && !isDue(it)));
    return uniq([...due, ...weak, ...fresh, ...rest]).slice(0, SESSION);
  }
  function todaySet() {
    const all = uniq(ITEMS.filter(usable));
    const due = shuffle(all.filter(isDue)).slice(0, 4);
    const weeks = DATA.weeks.map(w => w.week).sort((a, b) => b - a);
    let out = due;
    for (const w of weeks) {
      if (out.length >= SESSION) break;
      const cand = shuffle(weekItems(w).filter(it => !mastered(it) && !out.some(o => o.id === it.id)));
      out = out.concat(cand.slice(0, SESSION - out.length));
    }
    if (out.length < SESSION) out = uniq(out.concat(shuffle(all))).slice(0, SESSION);
    return out;
  }

  // ---------- audio ----------
  // Web Audio: decode the mp3 ourselves and play the buffer.
  // (iPad's <audio> element + service worker could start a clip, stop and restart it,
  //  and an <audio> error could also fire the backup voice on top: "Bir… Birds can fly".)
  const AC = window.AudioContext || window.webkitAudioContext;
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {} // play even in silent mode
  // iPad: an audio engine made before the first tap can stay mute for its first clip,
  // so the engine is only made inside the first tap (see unlock below).
  let ctx = null;
  function getCtx() { if (!ctx && AC) ctx = new AC(); return ctx; }
  const raw = new Map();     // src -> Promise<ArrayBuffer>  (download only, no engine needed)
  const buffers = new Map(); // src -> Promise<AudioBuffer>
  let current = null; // the clip playing now
  let playToken = 0;
  function fetchRaw(src, retry = 1) {
    if (!raw.has(src)) {
      raw.set(src, fetch(src).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .catch(e => { raw.delete(src); if (retry > 0) return fetchRaw(src, retry - 1); throw e; }));
    }
    return raw.get(src);
  }
  function load(src) {
    if (!buffers.has(src)) {
      buffers.set(src, fetchRaw(src)
        .then(ab => new Promise((ok, ng) => getCtx().decodeAudioData(ab.slice(0), ok, ng)))
        .catch(e => { buffers.delete(src); throw e; }));
    }
    return buffers.get(src);
  }
  function prefetch(items) { items.forEach(x => x && [`audio/w_${x.id}.mp3`, `audio/s_${x.id}.mp3`].forEach(u => fetchRaw(u).catch(() => {}))); }
  function stopAudio() {
    if (current) { try { current.onended = null; current.stop(); } catch (e) {} current = null; }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }
  function running() {
    if (ctx.state === 'running') return Promise.resolve();
    return Promise.race([ctx.resume().catch(() => {}), wait(400)]);
  }
  function playFile(src, fallback) {
    stopAudio();
    if (!getCtx()) return speak(fallback);
    const t = playToken;
    return load(src).then(buf => running().then(() => new Promise(res => {
      if (t !== playToken) return res();
      const node = ctx.createBufferSource();
      node.buffer = buf;
      node.connect(ctx.destination);
      node.onended = () => { if (current === node) current = null; res(); };
      current = node;
      node.start(0);
    })), () => (t === playToken ? speak(fallback) : null));
  }
  function speak(text) {
    return new Promise(res => {
      if (!('speechSynthesis' in window)) return res();
      setTimeout(res, 1500 + text.length * 90); // iOS sometimes never fires onend
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-AU'; u.rate = 0.85; u.onend = res; u.onerror = res;
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    });
  }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // iPad lets the speaker doze between clips and clips the start of the next one when it wakes,
  // so a short word ("lunch") could vanish. While practising, hum an inaudible tone to keep it awake.
  let keepAlive = null;
  function wakeOn() {
    if (!getCtx() || keepAlive) return;
    const len = ctx.sampleRate, b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() - 0.5) * 2e-5; // far below hearing
    keepAlive = ctx.createBufferSource(); keepAlive.buffer = b; keepAlive.loop = true;
    keepAlive.connect(ctx.destination); keepAlive.start(0);
  }
  function wakeOff() { if (keepAlive) { try { keepAlive.stop(); } catch (e) {} keepAlive = null; } }
  // iPad/iPhone: sound is only allowed if it first starts inside a tap.
  // On every touch (cheap), make sure the audio engine is running; the first time also play a silent blip.
  let unlocked = false;
  function unlock() {
    getCtx();
    if (ctx && ctx.state !== 'running') ctx.resume();
    if (unlocked) return;
    unlocked = true;
    try {
      if (ctx) { const b = ctx.createBuffer(1, 1, 22050), n = ctx.createBufferSource(); n.buffer = b; n.connect(ctx.destination); n.start(0); }
    } catch (e) {}
    try { if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch (e) {}
  }
  ['pointerdown', 'touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, unlock, true));
  async function say(it, mode = 'full') {
    const t = ++playToken;
    $('#btn-say').classList.add('playing');
    const w = () => playFile(`audio/w_${it.id}.mp3`, it.w);
    const s = () => playFile(`audio/s_${it.id}.mp3`, it.ex);
    if (mode === 'word') await w();
    else if (mode === 'sent') await s();
    else { await w(); if (t !== playToken) return; await wait(150); if (t !== playToken) return; await s(); if (t !== playToken) return; await wait(500); if (t !== playToken) return; await w(); }
    if (t === playToken) $('#btn-say').classList.remove('playing');
  }

  // ---------- helpers ----------
  const $ = q => document.querySelector(q);
  function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); window.scrollTo(0, 0); }

  // which letter indices belong to the spelling pattern
  function patMask(word, pats) {
    const w = word.toLowerCase(), mask = new Array(w.length).fill(false);
    for (const p of pats) {
      if (p.includes('_')) { // magic e: a_e
        const re = new RegExp(p[0] + '[^aeiou]' + p[2] + '$', 'g'); let m;
        while ((m = re.exec(w))) { if (!mask[m.index]) { mask[m.index] = mask[m.index + 2] = true; } re.lastIndex = m.index + 1; }
      } else if (p.startsWith('-')) {
        const s = p.slice(1);
        if (w.endsWith(s) && !mask.slice(w.length - s.length).some(Boolean)) for (let i = w.length - s.length; i < w.length; i++) mask[i] = true;
      } else {
        let i = w.indexOf(p);
        while (i >= 0) { if (!mask.slice(i, i + p.length).some(Boolean)) for (let k = i; k < i + p.length; k++) mask[k] = true; i = w.indexOf(p, i + 1); }
      }
    }
    if (!mask.some(Boolean)) mask[0] = true; // tricky words: first letter
    return mask;
  }

  // ---------- home ----------
  function renderStampGrid(el, stamps, size = 10, fresh = -1) {
    el.innerHTML = '';
    for (let i = 0; i < size; i++) {
      const d = document.createElement('div');
      d.className = 'slot' + (stamps[i] ? ' on' : '') + (i >= fresh && fresh >= 0 && stamps[i] ? ' new' : '');
      d.textContent = stamps[i] || '';
      el.appendChild(d);
    }
  }
  let nextToday = null;
  function renderHome(fresh = -1) {
    nextToday = todaySet(); prefetch(nextToday); // download today's sounds now, so the first word plays the moment it is tapped
    renderStampGrid($('#stamp-grid'), S.card, 10, fresh);
    $('#album-n').textContent = S.album.length;
    const mk = mistakes().filter(usable);
    $('#mistake-n').textContent = mk.length;
    $('#btn-mistakes').disabled = mk.length === 0;
    $('#opt-ext').checked = S.ext;
    const list = $('#week-list'); list.innerHTML = '';
    DATA.weeks.slice().sort((a, b) => b.week - a.week).forEach(wk => {
      const items = uniq(weekItems(wk.week));
      const n = items.filter(mastered).length;
      const b = document.createElement('button');
      b.className = 'week';
      b.innerHTML = `<div class="wn">WEEK ${wk.week}</div><div class="wt"></div>
        <div class="bar"><i style="width:${Math.round(n / items.length * 100)}%"></i></div>
        <div class="wp">${n === items.length ? '🏆 All done!' : `★ ${n} / ${items.length}`}</div>`;
      b.querySelector('.wt').textContent = wk.title;
      b.onclick = () => start(pick(uniq(weekItems(wk.week))), { week: wk.week });
      list.appendChild(b);
    });
  }

  // ---------- play ----------
  let G = null; // game state
  function start(items, src) {
    if (!items.length) { show('home'); renderHome(); return false; }
    G = { items, src, i: 0, results: [] };
    show('play');
    wakeOn();
    nextWord(true);
    return true;
  }
  function nextWord(fromTap) {
    const it = G.items[G.i];
    G.typed = []; G.tries = 0; G.hint = null; G.locked = false;
    $('#cue').textContent = it.cue ? `= ${it.cue}` : '';
    $('#look').classList.add('hidden');
    $('#msg').textContent = ''; $('#msg').className = 'msg';
    renderDots(); renderBoxes();
    // fetch this word and the next one ahead so playback starts instantly
    [it, G.items[G.i + 1]].forEach(x => x && ctx && [`audio/w_${x.id}.mp3`, `audio/s_${x.id}.mp3`].forEach(u => load(u).catch(() => {})));
    prefetch(G.items);
    if (fromTap) say(it); // start right inside the tap (iPad rule)
    else setTimeout(() => say(it), 250);
  }
  function renderDots() {
    const el = $('#dots'); el.innerHTML = '';
    G.items.forEach((_, k) => {
      const d = document.createElement('div');
      const r = G.results[k];
      d.className = 'dot' + (k === G.i ? ' cur' : r === true ? ' ok' : r === false ? ' ng' : '');
      el.appendChild(d);
    });
  }
  function renderBoxes(marks) {
    const it = G.items[G.i], el = $('#boxes'); el.innerHTML = '';
    for (let k = 0; k < it.w.length; k++) {
      const d = document.createElement('div');
      d.className = 'box';
      if (G.hint && G.hint[k]) d.classList.add('pat');
      if (marks) d.classList.add(marks[k] ? 'ok' : 'ng');
      else if (k === G.typed.length) d.classList.add('cur');
      if (G.typed[k] !== undefined) d.textContent = G.typed[k];
      else if (G.hint && G.hint[k]) d.innerHTML = `<span class="hint">${it.w[k].toLowerCase()}</span>`;
      el.appendChild(d);
    }
  }
  function type(ch) {
    if (!G || G.locked) return;
    const it = G.items[G.i];
    if (ch === 'back') G.typed.pop();
    else if (ch === 'check') return check();
    else if (G.typed.length < it.w.length) G.typed.push(ch);
    renderBoxes();
  }
  async function check() {
    const it = G.items[G.i];
    if (G.typed.length < it.w.length) { flashMsg('Fill all the boxes', 'try'); return; }
    const target = it.w.toLowerCase();
    const marks = G.typed.map((c, k) => c === target[k]);
    const ok = marks.every(Boolean);
    G.tries++;
    G.locked = true;
    renderBoxes(marks);
    if (ok) {
      const first = G.tries === 1;
      G.results[G.i] = first;
      grade(it, first);
      // show proper spelling (capitals etc.)
      document.querySelectorAll('#boxes .box').forEach((b, k) => b.textContent = it.w[k]);
      flashMsg(first ? ['Great!', 'Super!', 'Yes!', 'Awesome!', 'Perfect!'][Math.random() * 5 | 0] + ' 🎉' : 'You got it! 👍', 'good');
      await wait(1300);
      G.i++;
      if (G.i >= G.items.length) return finish();
      return nextWord();
    }
    if (G.tries === 1) {
      flashMsg('Almost! Here’s a clue 💡', 'try');
      await wait(1200);
      G.hint = patMask(it.w, it.pats);
      G.typed = []; G.locked = false; renderBoxes();
      say(it, 'word');
    } else if (G.tries === 2) {
      // Look, Say, Cover, Write, Check
      flashMsg('Look and say it 👀', 'try');
      await wait(800);
      const mask = patMask(it.w, it.pats);
      const look = $('#look');
      look.innerHTML = [...it.w].map((c, k) => mask[k] ? `<span class="p">${c}</span>` : c).join('');
      look.classList.remove('hidden');
      $('#boxes').classList.add('hidden');
      await say(it, 'word');
      await wait(2200);
      look.classList.add('hidden');
      $('#boxes').classList.remove('hidden');
      flashMsg('Now cover it and write ✏️', 'try');
      G.hint = null; G.typed = []; G.locked = false; renderBoxes();
    } else {
      G.results[G.i] = false;
      grade(it, false);
      document.querySelectorAll('#boxes .box').forEach((b, k) => { b.textContent = it.w[k]; b.className = 'box pat'; });
      flashMsg('Good try! We’ll practise this one again 💪', 'try');
      await wait(2200);
      G.i++;
      if (G.i >= G.items.length) return finish();
      nextWord();
    }
  }
  function flashMsg(t, cls) { const m = $('#msg'); m.textContent = t; m.className = 'msg ' + cls; }
  function grade(it, first) {
    const s = ws(it.id);
    s.seen++;
    if (first) { s.ok++; s.box = Math.min(s.box + 1, 5); }
    else s.box = 0;
    s.due = today() + Math.max(1, INTERVALS[s.box]);
    S.total++;
    save();
  }

  // ---------- finish / stamps ----------
  function finish() {
    wakeOff();
    const good = G.results.filter(Boolean).length, n = G.items.length;
    const perfect = good === n;
    const earned = [STAMPS[Math.random() * STAMPS.length | 0]];
    if (perfect) earned.push('🌟');
    const before = S.card.length;
    let completed = false;
    earned.forEach(st => {
      S.card.push(st);
      if (S.card.length >= 10) { S.album.push({ stamps: S.card.slice(0, 10), date: new Date().toISOString().slice(0, 10) }); S.card = S.card.slice(10); completed = true; }
    });
    save();
    $('#res-title').textContent = perfect ? 'Perfect! 🌟' : good >= n / 2 ? 'Well done!' : 'Nice work!';
    $('#res-stamps').innerHTML = earned.map(e => `<span>${e}</span>`).join('');
    $('#res-score').textContent = `${good} / ${n} on the first try` + (perfect ? ' · bonus stamp!' : '') + (completed ? ' · Stamp card full! 🎊' : '');
    const list = $('#res-list'); list.innerHTML = '';
    G.items.forEach((it, k) => {
      const b = document.createElement('button');
      b.className = 'res-word' + (G.results[k] ? '' : ' ng');
      b.textContent = (G.results[k] ? '✓ ' : '↻ ') + it.w;
      b.onclick = () => playFile(`audio/w_${it.id}.mp3`, it.w);
      list.appendChild(b);
    });
    show('result');
    confetti(completed ? 60 : 24);
    G.fresh = completed ? -1 : before;
  }
  function confetti(n) {
    const el = $('#confetti');
    for (let i = 0; i < n; i++) {
      const c = document.createElement('i');
      c.textContent = ['🎉', '⭐', '✨', '💖', '🌈'][i % 5];
      c.style.left = Math.random() * 100 + 'vw';
      c.style.animationDelay = Math.random() * .8 + 's';
      el.appendChild(c);
      setTimeout(() => c.remove(), 3200);
    }
  }
  function renderAlbum() {
    const el = $('#album-list'); el.innerHTML = '';
    if (!S.album.length) { el.innerHTML = '<div class="empty">Fill your stamp card to keep it here! 📒</div>'; return; }
    S.album.slice().reverse().forEach((c, k) => {
      const d = document.createElement('div');
      d.className = 'album-card';
      d.innerHTML = `<div class="ad">Card ${S.album.length - k} · ${c.date}</div><div class="stamp-grid"></div>`;
      renderStampGrid(d.querySelector('.stamp-grid'), c.stamps, 10);
      el.appendChild(d);
    });
  }

  // ---------- keyboard ----------
  function buildKbd() {
    const rows = ['qwertyuiop', 'asdfghjkl\'', 'zxcvbnm'];
    const el = $('#kbd');
    rows.forEach((r, i) => {
      const row = document.createElement('div'); row.className = 'krow';
      [...r].forEach(ch => row.appendChild(mkKey(ch, ch)));
      if (i === 2) { row.appendChild(mkKey('⌫', 'back', 'wide back')); row.appendChild(mkKey('Check ✓', 'check', 'wide check')); }
      el.appendChild(row);
    });
  }
  function mkKey(label, val, cls = '') {
    const b = document.createElement('button');
    b.className = 'key ' + cls; b.textContent = label;
    b.addEventListener('pointerdown', e => { e.preventDefault(); type(val); });
    return b;
  }
  document.addEventListener('keydown', e => {
    if (!$('#play').classList.contains('active')) return;
    if (/^[a-zA-Z']$/.test(e.key)) type(e.key.toLowerCase());
    else if (e.key === 'Backspace') type('back');
    else if (e.key === 'Enter') type('check');
    else if (e.key === ' ') { e.preventDefault(); say(G.items[G.i]); }
  });

  // ---------- wiring ----------
  $('#btn-today').onclick = () => { const set = nextToday || todaySet(); nextToday = null; start(set, { today: true }); };
  $('#btn-mistakes').onclick = () => start(shuffle(mistakes().filter(usable)).slice(0, SESSION), { mistakes: true });
  $('#opt-ext').onchange = e => { S.ext = e.target.checked; save(); renderHome(); };
  $('#btn-say').onclick = () => G && say(G.items[G.i]);
  $('#btn-word').onclick = () => G && say(G.items[G.i], 'word');
  $('#btn-sent').onclick = () => G && say(G.items[G.i], 'sent');
  $('#btn-quit').onclick = () => { playToken++; stopAudio(); wakeOff(); show('home'); renderHome(); };
  $('#btn-home').onclick = () => { show('home'); renderHome(G.fresh); };
  $('#btn-again').onclick = () => {
    const src = G.src;
    if (src.week) start(pick(uniq(weekItems(src.week))), src);
    else if (src.mistakes) start(shuffle(mistakes().filter(usable)).slice(0, SESSION), src);
    else start(todaySet(), src);
  };
  $('#btn-album').onclick = () => { renderAlbum(); show('album'); };
  $('#btn-album-back').onclick = () => show('home');

  // ---------- download every sound once, so the app never waits on the network (China -> GitHub is slow) ----------
  const AUDIO_CACHE = 'spelling-audio-v1'; // keep in step with sw.js
  async function downloadAll() {
    if (!('caches' in window)) return;
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
    caches.keys().then(ks => ks.filter(k => k.startsWith('spelling-audio-') && k !== AUDIO_CACHE).forEach(k => caches.delete(k)));
    const cache = await caches.open(AUDIO_CACHE);
    const want = [...new Set(ITEMS.map(it => it.id))].flatMap(id => [`audio/w_${id}.mp3`, `audio/s_${id}.mp3`]);
    const have = new Set((await cache.keys()).map(r => new URL(r.url).pathname.split('/audio/')[1]));
    const todo = want.filter(u => !have.has(u.slice(6)));
    const total = want.length; let done = total - todo.length, failed = 0;
    const box = $('#dl'), txt = $('#dl-text'), bar = $('#dl-bar');
    const paint = () => {
      bar.style.width = Math.round(done / total * 100) + '%';
      if (done >= total) { box.classList.add('done'); txt.textContent = '✅ All sounds saved on this iPad'; }
      else txt.textContent = `🎧 Saving sounds… ${done} / ${total}`;
    };
    if (!todo.length) return; // all saved: stay quiet
    box.classList.remove('hidden'); paint();
    const worker = async () => {
      while (todo.length) {
        const u = todo.shift();
        try {
          const res = await fetch(u, { cache: 'no-store' });
          if (!res.ok) throw new Error(res.status);
          await cache.put(u, res);
          done++;
        } catch (e) { failed++; }
        paint();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (failed) txt.textContent = `🎧 Saved ${done} / ${total} — the rest next time`;
    else setTimeout(() => box.classList.add('hidden'), 4000);
  }

  buildKbd();
  renderHome();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  setTimeout(() => downloadAll().catch(() => {}), 1500); // let the home screen and today's words go first
})();
