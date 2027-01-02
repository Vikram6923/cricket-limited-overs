'use strict';
/* The player names editor of the app and the site without a server: search a player, type another name. The worker keeps
   the names on this device and gives them to the engine (worker.js). scripts/build_web.py adds this script; the Python
   server never sends it. */
(() => {
  const MOST = 40, old = (r, q) => [r.name, r.full, r.was].some(s => s && s.toLowerCase().includes(q));
  let people = null, names = {};

  async function load() {
    names = (await api('/api/names')).names;
    if (people) return;
    for (const f of ['t20', 'odi', 'test']) if (!PLAYERS[f]) PLAYERS[f] = await api('/api/players?fmt=' + f);
    const all = new Map();
    for (const f of ['t20', 'odi', 'test']) for (const p of PLAYERS[f]) {
      const had = all.get(p.id), n = p.bat_balls + p.bowl_balls;
      if (had) { had.balls += n; if (p.first && (!had.first || p.first < had.first)) had.first = p.first; if (p.last > had.last) had.last = p.last; }
      else all.set(p.id, {id: p.id, name: p.name, full: p.full, team: (p.team || '').split(':').pop(), role: p.role, first: p.first, last: p.last, balls: n});
    }
    people = [...all.values()].sort((a, b) => b.balls - a.balls);
  }
  function show() {
    const q = $('nm-q').value.trim().toLowerCase(), changed = p => names[p.id] && names[p.id].name !== names[p.id].was;
    const hits = people.filter(p => q ? old({...p, was: names[p.id] && names[p.id].was}, q) : changed(p));
    $('nm-list').innerHTML = hits.slice(0, MOST).map(p => `<div class="teamrow"><div>${esc(p.name)} <span>${esc([p.full !== p.name && p.full, p.team, p.role,
      p.first && (p.first === p.last ? p.first : `${p.first}–${p.last}`), changed(p) && `was ${names[p.id].was}`].filter(Boolean).join(' · '))}</span></div>
      <div class="acts"><button class="chip-btn" data-name="${esc(p.id)}" aria-label="Rename ${esc(p.name)}">Rename</button>${changed(p) ?
      `<button class="chip-btn" data-reset="${esc(p.id)}" aria-label="Give ${esc(p.name)} the first name back">Undo</button>` : ''}</div></div>`).join('') ||
      `<p class="muted">${q ? 'No player has that in their name.' : 'You have not renamed anyone yet.'}</p>`;
    if (hits.length > MOST) $('nm-list').insertAdjacentHTML('beforeend', `<p class="muted small">${hits.length - MOST} more: type more of the name.</p>`);
  }
  async function rename(id, name) {
    const p = people.find(x => x.id === id);
    try { names = (await api('/api/names', {id, name, was: names[id] ? names[id].was : p.name})).names; }
    catch (e) { toast(e.message, true); return; }
    const now = names[id].name;
    for (const r of [p, ...Object.values(PLAYERS).flat(), ...((META && META.teams) || []).flatMap(t => t.players), ...BSEL]) if (r.id === id) {
      if ('full' in r) r.full = now === names[id].was ? r.was_full || r.full : (r.was_full = r.was_full || r.full, now);
      r.name = now;
    }
    toast(`${now} is the name from now on.`);
    show();
  }
  async function open() {
    openSheet(`<h2>Player names</h2><p>Call any player what you like. The names are kept on this device only. Scorecards you already have keep the name they were played with.</p>
      <input type="text" id="nm-q" placeholder="Search a player" aria-label="Search a player" autocomplete="off" spellcheck="false">
      <div id="nm-list" aria-live="polite"><div class="md-wait" role="status">Loading players…</div></div>`);
    $('bsheet').classList.add('about');
    try { await load(); } catch (e) { if ($('nm-list')) $('nm-list').innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
    if (!$('nm-q')) return;                      // closed meanwhile
    $('nm-q').oninput = show;
    $('nm-list').onclick = async e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.reset) { rename(b.dataset.reset, ''); return; }
      const p = people.find(x => x.id === b.dataset.name);
      const name = await ask('Rename ' + p.name, {value: p.name, ok: 'Save', max: 30});
      if (name !== null && name.trim() && name.trim() !== p.name) rename(p.id, name);
    };
    show();
  }
  $('about-open').insertAdjacentHTML('beforebegin', '<button class="lnk small about-open" id="names-open">Player names</button>');
  $('names-open').onclick = open;
})();
