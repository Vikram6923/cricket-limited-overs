'use strict';
/* Make a player (engine/growth.py): his name, what he is, his hands, one strength, points over his skills, and his
   look (creator.js). The form is used twice: for a player of one's own to use in any match (this file's screen,
   Teams > Your own players) and for the start of a career as one player (playercareer.js). */

const MK = {opts: null, form: null, list: [], id: null};

const mkOpts = async () => MK.opts || (MK.opts = await api('/api/mine/options'));
const mkKind = k => ({off_spin: 'Off-spin', leg_spin: 'Leg-spin', left_arm_orthodox: 'Left-arm spin', left_arm_wrist: 'Left-arm wrist spin',
  fast: 'Fast', fast_medium: 'Fast-medium', medium: 'Medium pace'})[k] || k;
const mkLevel = v => { const l = MK.opts.levels; let w = l[0][1]; for (const [at, t] of l) if (v >= at - 8) w = t; return w; };

/* The form in `el`. d: what it starts with. career: no level to choose (he starts at 16 in a district side).
   Returns {value(), look}. */
function makerForm(el, d, {career = false} = {}) {
  const o = MK.opts, pts = {...(d.points || {})};
  const f = {type: d.type || 'middle', look: d.look || null, points: pts, face: d.face || 1 + Math.floor(Math.random() * 1e6)};
  const type = () => o.types.find(t => t.id === f.type);
  const left = () => o.points - Object.values(pts).reduce((a, b) => a + b, 0);
  const uid = 'mk' + (career ? 'c' : 'm');
  el.innerHTML = `
    <div class="mk-top">
      <div class="fg"><label for="${uid}-name">Name</label><input type="text" id="${uid}-name" maxlength="30" value="${esc(d.name || '')}" placeholder="His name" autocomplete="off"></div>
      <div class="fg"><label for="${uid}-hand">Bats</label><select id="${uid}-hand"><option value="right">Right-handed</option><option value="left">Left-handed</option></select></div>
      <div class="fg" data-k="arm"><label for="${uid}-arm">Bowls with</label><select id="${uid}-arm"><option value="right">Right arm</option><option value="left">Left arm</option></select></div>
      <div class="fg" data-k="kind"><label for="${uid}-kind">Bowling</label><select id="${uid}-kind"></select></div>
    </div>
    <div class="fg"><label>What he is</label><div class="mk-types" role="radiogroup" aria-label="What he is">${o.types.map(t =>
      `<button type="button" role="radio" data-t="${t.id}">${esc(t.label)}</button>`).join('')}</div></div>
    ${career ? '' : `<div class="fg"><label for="${uid}-level">How good he is</label><div class="mk-lev"><input type="range" id="${uid}-level" min="20" max="90" value="${d.level || 60}"><b></b></div></div>`}
    <div class="fg"><label for="${uid}-str">His strength</label><select id="${uid}-str"><option value="">None</option>${o.strengths.map(s => `<option value="${s.id}">${esc(s.label)}</option>`).join('')}</select>
      <div class="hint" style="margin:4px 0 0">Five points in that skill${career ? ', and it grows faster' : ''}.</div></div>
    <div class="fg"><label>His skills</label><div class="mk-left" aria-live="polite"></div><div class="mk-sk"></div></div>`;
  const q = s => el.querySelector(s), $n = q(`#${uid}-name`), $l = q(`#${uid}-level`);
  q(`#${uid}-hand`).value = d.hand || 'right'; q(`#${uid}-arm`).value = d.arm || 'right'; q(`#${uid}-str`).value = d.strength || '';
  const level = () => $l ? +$l.value : 27 + (f.up || 0);          // up: an easier career starts him higher
  function draw() {
    const t = type(), s = o.strengths.find(x => x.id === q(`#${uid}-str`).value);
    el.querySelectorAll('[data-t]').forEach(b => { b.classList.toggle('on', b.dataset.t === f.type); b.setAttribute('aria-checked', b.dataset.t === f.type); });
    const k = q(`#${uid}-kind`), was = k.value || d.bowl_kind;
    fillSelect(k, t.kinds.map(x => ({v: x, t: mkKind(x)})));
    if (t.kinds.includes(was)) k.value = was; else if (t.kinds.includes('fast_medium') && t.id !== 'fast') k.value = 'fast_medium';
    q('[data-k="kind"]').style.display = t.kinds.length ? '' : 'none';
    const pace = ['fast', 'swing'].includes(t.id) || (t.kinds.length && ['fast', 'fast_medium', 'medium'].includes(k.value));
    q('[data-k="arm"]').style.display = pace ? '' : 'none';
    if ($l) { const b = $l.nextElementSibling; b.textContent = `${level()} · good enough for ${mkLevel(level())}`; }
    q('.mk-left').innerHTML = `<b>${left()}</b> of ${o.points} points left${left() ? '' : ' (take some back to move them)'}`;
    const lift = level() - 27;
    q('.mk-sk').innerHTML = o.skills.map(x => {
      const base = x.id === 'fitness' ? t.start[x.id] : t.start[x.id] + lift, p = pts[x.id] || 0;
      const v = Math.max(1, Math.min(99, Math.round(base + p + (s && s.skill === x.id ? 5 : 0))));
      return `<div class="mk-row"><span>${esc(x.label)}</span><i class="mk-bar"><i style="width:${v}%"></i></i><b>${v}</b>
        <button type="button" class="btn sec sm" data-s="${x.id}" data-d="-1" ${p ? '' : 'disabled'} aria-label="One point less in ${esc(x.label)}">−</button>
        <button type="button" class="btn sec sm" data-s="${x.id}" data-d="1" ${p < o.most && left() ? '' : 'disabled'} aria-label="One point more in ${esc(x.label)}">+</button></div>`;
    }).join('');
  }
  el.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.t) { f.type = b.dataset.t; draw(); }
    if (b.dataset.s) {
      const k = b.dataset.s, by = b.dataset.d;
      pts[k] = (pts[k] || 0) + +by; if (!pts[k]) delete pts[k];
      draw();
      const n = el.querySelector(`[data-s="${k}"][data-d="${by}"]`);       // keep the keyboard where it was
      if (n && !n.disabled) n.focus();
    }
  };
  el.oninput = e => { if (e.target === $l) draw(); };
  el.onchange = e => { if (e.target.tagName === 'SELECT') draw(); };
  draw();
  f.draw = draw;
  f.value = () => ({name: $n.value, type: f.type, hand: q(`#${uid}-hand`).value, arm: q(`#${uid}-arm`).value, bowl_kind: q(`#${uid}-kind`).value || null,
    strength: q(`#${uid}-str`).value || null, points: {...pts}, ...(career ? {} : {level: level()}), look: f.look, face: f.face});
  return f;
}

/* his look, in the player creator; `back` is the screen to return to */
function makerLook(f, back, team, nation) {
  const v = f.value();
  openLook({id: 'new', name: v.name || 'New player', team: team || 'India'}, {body: {...v, team, nation}, back, done: rec => { f.look = rec; f.face = LOOK.own.body.face; }});
}

async function openMaker() {
  showView('v-maker');
  $('mk-list').innerHTML = '<div class="muted">Loading…</div>';
  try { await mkOpts(); await mkLoad(); }
  catch (e) { $('mk-list').innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  mkEdit(null);
}
async function mkLoad() {
  MK.list = (await api('/api/mine')).players;
  $('mk-list').innerHTML = MK.list.length ? MK.list.map(p => `<div class="sv-item" data-id="${esc(p.id)}"><b>${esc(p.name)}</b>
      <span class="muted small">${esc(p.type)} · ${p.level}</span>
      <div class="sv-btns"><button class="btn sec sm" data-a="edit">Change</button><button class="btn sec quiet sm" data-a="del" aria-label="Delete ${esc(p.name)}">Delete</button></div></div>`).join('')
    : '<p class="muted">None yet. Make one here, then pick a match, your side, and him under “Play as”.</p>';
  $('mk-list').querySelectorAll('.sv-item').forEach(el => {
    const p = MK.list.find(x => x.id === el.dataset.id);
    el.querySelector('[data-a=edit]').onclick = () => mkEdit(p);
    el.querySelector('[data-a=del]').onclick = async () => {
      if (!await ask(`Delete ${p.name}?`, {text: 'This cannot be undone.', ok: 'Delete', danger: true})) return;
      try { await api('/api/mine/delete', {id: p.id}); await mkLoad(); if (MK.id === p.id) mkEdit(null); } catch (e) { toast(e.message, true); }
    };
  });
}
function mkEdit(p) {
  MK.id = p ? p.id : null;
  const r = p ? p.rec : {}, g = r.form || {};
  $('mk-h').textContent = p ? `Change ${p.name}` : 'Make a player';
  MK.form = makerForm($('mk-form'), {name: p ? p.name : '', type: r.type, hand: r.hand, arm: r.arm, bowl_kind: r.bowl_kind, strength: r.strength,
    points: g.points, level: g.level, look: p ? p.look : null, face: r.face ? parseInt(r.face, 10) : 0});
  $('mk-new').style.display = p ? '' : 'none';
  $('mk-msg').textContent = '';
}
async function mkSave() {
  $('mk-msg').textContent = '';
  try {
    const d = await api('/api/mine', {...MK.form.value(), id: MK.id});
    for (const k of Object.keys(AS)) AS[k] = '';                 // the Play-as lists ask again
    await mkLoad();
    mkEdit(MK.list.find(x => x.id === d.id));
    $('mk-msg').textContent = 'Saved. He is at the top of “Play as” for any side you pick.';
  } catch (e) { $('mk-msg').textContent = e.message; toast(e.message, true); }
}
function initMaker() {
  $('b-mine').onclick = openMaker;
  $('mk-back').onclick = () => showView('v-builder');
  $('mk-new').onclick = () => mkEdit(null);
  $('mk-save').onclick = mkSave;
  $('mk-look').onclick = () => makerLook(MK.form, 'v-maker');
}
