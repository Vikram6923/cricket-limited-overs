'use strict';
/* The player creator: how a player looks in the 3D view (his appearance record, engine/look.py), set by hand.
   Opened from the Teams page's player table (Look). The record as made from his id is the start; what is changed
   from it is saved as his own (data/looks.json, /api/look/<id>) and every match after that dresses him in it.
   The preview is the 3D view's own figure (BAT3D.preview), dressed again as each control moves. */

const LOOK = {id: null, made: null, rec: null, opts: null, team: '', prev: null, gear: 'bat', view: 'body', timer: 0, editable: true,
  own: null};                       // own: a player he is making ({body, back, done}): his look is kept with him, not by id

const lkClone = o => JSON.parse(JSON.stringify(o));
const lkName = k => k.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase());

async function openLook(p, own) {
  LOOK.own = own || null;
  $('lk-face').hidden = !own;
  $('lk-back').textContent = own ? '‹ Back' : '‹ Players';
  $('lk-save').textContent = own ? 'Use this look' : 'Save his look';
  showView('v-look');
  Object.assign(LOOK, {id: p.id, team: p.team || '', made: null, rec: null});
  $('lk-name').textContent = p.name;
  $('lk-team').textContent = p.team ? dn(p.team) : '';
  $('lk-form').innerHTML = '<div class="md-wait" role="status">Loading…</div>';
  $('lk-msg').textContent = '';
  let d;
  try { d = own ? await api('/api/mine/look', own.body) : await api('/api/look/' + encodeURIComponent(p.id) + '?fmt=' + ($('b-fmt') ? $('b-fmt').value : 't20')); }
  catch (e) { $('lk-form').innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  Object.assign(LOOK, {made: d.made, rec: lkClone(d.look), opts: d.options, editable: d.editable});
  lkForm();
  lkStatus(d.own);
  if (own) $('lk-reset').disabled = false;
  if (!LOOK.prev && typeof BAT3D !== 'undefined' && BAT3D.preview) {
    $('lk-3d').innerHTML = '<div class="muted lk-wait">Getting him ready…</div>';
    LOOK.prev = await BAT3D.preview($('lk-3d')).catch(() => null);
    const w = $('lk-3d').querySelector('.lk-wait');
    if (w) w.remove();
    if (!LOOK.prev) $('lk-3d').innerHTML = '<div class="muted lk-wait">The 3D preview needs WebGL.</div>';
  }
  lkShow();
}
function lkShow() {
  if (LOOK.prev && LOOK.rec) LOOK.prev.show(LOOK.rec, {team: LOOK.team, gear: LOOK.gear, view: LOOK.view, seed: LOOK.id});
}
function lkSoon() {                     // a slider moving: dress him again at most every 80 ms
  clearTimeout(LOOK.timer);
  LOOK.timer = setTimeout(lkShow, 80);
}
function lkStatus(own) {
  $('lk-state').textContent = LOOK.own ? 'The look of your player' : own ? 'His own look (saved)' : 'Made from his id (nothing saved)';
  $('lk-save').disabled = !LOOK.editable;
  $('lk-reset').disabled = !LOOK.editable || !own;
  if (!LOOK.editable) $('lk-msg').textContent = 'Looks can only be saved when the simulator runs on your own computer.';
}

/* what differs from the made record: the fields, and within keys, gear, bones and kit the entries */
function lkDiff() {
  const out = {}, m = LOOK.made, r = LOOK.rec;
  for (const k of Object.keys(r)) {
    if (k === 'v') continue;
    if (r[k] && typeof r[k] === 'object' && !Array.isArray(r[k])) {
      const sub = {};
      for (const [a, v] of Object.entries(r[k])) if (JSON.stringify(v) !== JSON.stringify((m[k] || {})[a])) sub[a] = v;
      if (Object.keys(sub).length) out[k] = sub;
    } else if (JSON.stringify(r[k]) !== JSON.stringify(m[k])) out[k] = r[k];
  }
  return out;
}
async function lkSave() {
  $('lk-msg').textContent = '';
  if (LOOK.own) { const rec = lkDiff(); LOOK.own.done(Object.keys(rec).length ? rec : null); showView(LOOK.own.back); return; }
  try {
    const d = await api('/api/look/' + encodeURIComponent(LOOK.id), {look: lkDiff()});
    lkStatus(d.own);
    $('lk-msg').textContent = d.own ? 'Saved: every match from now on dresses him like this.' : 'Nothing differs from his made look: nothing to keep.';
  } catch (e) { $('lk-msg').textContent = e.message; }
}
async function lkReset() {
  if (LOOK.own) { LOOK.rec = lkClone(LOOK.made); lkForm(); lkStatus(null); lkShow(); $('lk-reset').disabled = false; return; }
  try {
    await api('/api/look/' + encodeURIComponent(LOOK.id) + '/reset', {});
    LOOK.rec = lkClone(LOOK.made);
    lkForm(); lkStatus(null); lkShow();
    $('lk-msg').textContent = 'Back to his made look.';
  } catch (e) { $('lk-msg').textContent = e.message; }
}

/* the form: one control per field of the record, grouped */
function lkForm() {
  const o = LOOK.opts, r = LOOK.rec;
  r.keys = r.keys || {}; r.bones = r.bones || {}; r.kit = r.kit || {}; r.gear = r.gear || {};
  const slider = (path, label, lo, hi, step, v) =>
    `<label class="lk-sl"><span>${esc(label)}</span><input type="range" min="${lo}" max="${hi}" step="${step}" value="${v}" data-p="${path}"><b>${(+v).toFixed(step < 0.01 ? 3 : 2)}</b></label>`;
  const keyRow = k => slider('keys.' + k, lkName(k), o.keys[k][0], o.keys[k][1], 0.01, r.keys[k] ?? 0);
  const swatches = (path, list, cur) => `<div class="lk-sw">${list.map(c => `<button type="button" data-p="${path}" data-v="${c}" style="background:${c}" class="${c === cur ? 'on' : ''}" title="${c}"></button>`).join('')}<input type="color" data-p="${path}" value="${cur}"></div>`;
  const select = (path, entries, cur) => `<select data-p="${path}">${entries.map(([v, t]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  const gear = Object.entries(o.gear).map(([part, ids]) =>
    `<label class="lk-row"><span>${esc(lkName(part.replace('_', ' ')))}</span>${select('gear.' + part, Object.entries(ids).map(([i, t]) => [i, i === 'std' ? 'standard: ' + t : t]), r.gear[part] || 'std')}</label>`).join('');
  $('lk-form').innerHTML = `
    <details open><summary>Body</summary>
      <div class="fg"><label>Skin</label>${swatches('skin', o.skins, r.skin)}</div>
      ${slider('height', 'Height (m)', o.height[0], o.height[1], 0.01, r.height)}
      ${o.build.map(keyRow).join('')}
      ${o.ancestry.map(keyRow).join('')}
      ${Object.entries(o.bones).map(([k, [lo, hi, what]]) => slider('bones.' + k, lkName(what.replace(/^the /, '')), lo, hi, 0.005, r.bones[k] ?? 1)).join('')}
    </details>
    <details><summary>Face and head</summary>
      ${o.heads.map(keyRow).join('')}
      ${o.face.map(keyRow).join('')}
    </details>
    <details open><summary>Hair, beard, sunglasses</summary>
      <div class="fg"><label>Hair</label>${swatches('hair', o.hair, r.hair)}</div>
      ${slider('beard', 'Beard (0 none, 0.4 stubble, 0.9 full)', 0, 1, 0.05, r.beard || 0)}
      <label class="lk-row"><span>Sunglasses (by day, without a helmet)</span><input type="checkbox" data-p="shades" ${r.shades ? 'checked' : ''}></label>
    </details>
    <details open><summary>Kit</summary>
      <label class="lk-row"><span>Shirt number</span><input type="number" min="0" max="999" data-p="kit.number" value="${r.kit.number ?? ''}"></label>
      <label class="lk-row"><span>Name on the back</span><input type="text" maxlength="14" data-p="kit.name" value="${esc(r.kit.name ?? '')}"></label>
    </details>
    <details open><summary>Gear</summary>${gear}</details>
    <details><summary>Actions</summary>
      <label class="lk-row"><span>Bats</span>${select('bat_style', o.bat_style.map(v => [v, v + '-handed']), r.bat_style)}</label>
      <label class="lk-row"><span>Bowling action</span>${select('bowl_action', [['', 'none'], ...o.bowl_action.map(v => [v, v.replace('bowl_', '').replace('_', '-arm ')])], r.bowl_action || '')}</label>
    </details>`;
  $('lk-form').querySelectorAll('[data-p]').forEach(el => {
    const ev = el.tagName === 'BUTTON' ? 'click' : (el.type === 'range' || el.type === 'color' || el.type === 'text' || el.type === 'number') ? 'input' : 'change';
    el.addEventListener(ev, () => lkSet(el));
  });
}
function lkSet(el) {
  const path = el.dataset.p.split('.'), r = LOOK.rec;
  let v;
  if (el.tagName === 'BUTTON') v = el.dataset.v;
  else if (el.type === 'checkbox') v = el.checked;
  else if (el.type === 'range') { v = +el.value; el.nextElementSibling.textContent = v.toFixed(+el.step < 0.01 ? 3 : 2); }
  else if (el.type === 'number') { v = el.value === '' ? undefined : Math.max(0, Math.min(999, Math.round(+el.value))); }
  else v = el.value;
  if (path[0] === 'bowl_action' && v === '') v = null;
  if (path.length === 2) (r[path[0]] = r[path[0]] || {})[path[1]] = v; else r[path[0]] = v;
  if (path[0] === 'skin' || path[0] === 'hair') {                     // the swatches and the picker agree
    el.closest('.lk-sw').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    if (el.tagName === 'BUTTON') el.closest('.lk-sw').querySelector('input').value = v;
  }
  lkSoon();
}

async function lkFace() {               // another made face for a player he is making
  const b = LOOK.own.body = {...LOOK.own.body, face: 1 + Math.floor(Math.random() * 1e6), look: null};
  try { const d = await api('/api/mine/look', b); LOOK.made = d.made; LOOK.rec = lkClone(d.look); lkForm(); lkShow(); }
  catch (e) { $('lk-msg').textContent = e.message; }
}

function initCreator() {
  $('lk-face').onclick = lkFace;
  $('lk-back').onclick = () => showView(LOOK.own ? LOOK.own.back : 'v-builder');
  $('lk-save').onclick = lkSave;
  $('lk-reset').onclick = lkReset;
  document.querySelectorAll('#lk-gear button').forEach(b => b.onclick = () => {
    LOOK.gear = b.dataset.g;
    document.querySelectorAll('#lk-gear button').forEach(x => x.classList.toggle('on', x === b));
    lkShow();
  });
  document.querySelectorAll('#lk-view button').forEach(b => b.onclick = () => {
    LOOK.view = b.dataset.v;
    document.querySelectorAll('#lk-view button').forEach(x => x.classList.toggle('on', x === b));
    lkShow();
  });
}
