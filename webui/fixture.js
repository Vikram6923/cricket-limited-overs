'use strict';
/* The set-up forms' looks: two sides facing each other (Match or series, Classic series, the two-player room), team
   tiles instead of tick lists, and one line for the start bar saying what will be played. The fields themselves
   (s-t1, t-list, ...) stay as they were: this only draws from them and writes back to them. */

/* one side of a fixture: {name (for the colours), label, sub, tag, cls}; with `side` it is a button */
const tieSide = (s, i, press) => `<${press ? 'button type="button"' : 'div'} class="tie-s ${i ? 'r' : ''} ${s.cls || ''}" ${press ? `data-side="${i}"` : ''} style="${s.name ? tStyle(s.name) : '--c:#22304c;--hi:#33466c'}">
  ${s.name ? badge(s.name, 'lg') : '<span class="badge lg none">?</span>'}
  <span class="tie-t">${s.tag ? `<small class="tie-tag">${s.tag}</small>` : ''}<b>${s.label}</b>${s.sub ? `<small>${s.sub}</small>` : ''}</span></${press ? 'button' : 'div'}>`;
const tieHTML = (a, b, press) => `${tieSide(a, 0, press)}<span class="tie-v" aria-hidden="true">v</span>${tieSide(b, 1, press)}`;

/* Match or series: each half opens the team sheet; picking the other side's team swaps the two */
function drawTie() {
  const box = $('s-tie'), ids = ['s-t1', 's-t2'];
  if (!box || !META) return;
  const names = teamsFor($('c-fmt').value), v = ids.map(id => $(id).value);
  box.innerHTML = tieHTML(...v.map((n, i) => { const t = META.teams.find(t => t.name === n);
    return {name: n, label: esc(pickName(n, names)), sub: `${t ? t.players.length + ' players · ' : ''}<em>Change</em>`, tag: i ? 'Team 2' : 'Team 1'}; }), true);
  const set = (i, n) => { $(ids[i]).value = n; $(ids[i]).dispatchEvent(new Event('change')); };
  box.querySelectorAll('[data-side]').forEach(b => b.onclick = () => { const i = +b.dataset.side;
    teamSheet(i, n => { const old = $(ids[i]).value; if (n === $(ids[1 - i]).value) set(1 - i, old); set(i, n); }); });
}
/* Classic series: the two eras chosen in the rows below */
function drawClassicTie() {
  const rows = [$('cs-r1').firstChild, $('cs-r2').firstChild];
  if (!rows.every(r => r && r.entry)) return;
  $('cs-tie').innerHTML = tieHTML(...rows.map((r, i) => { const e = r.entry();
    return {name: e.nation, label: esc(e.nation || '…'), sub: e.y1 === e.y2 ? `${e.y1}` : `${e.y1}–${e.y2}`, tag: i ? 'Team 2' : 'Team 1'}; }));
}

/* a team as a tile with a tick (the tournament's and the Test championship's lists) */
const teamTile = (n, on, names, extra = '') => `<label data-name="${esc(n.toLowerCase())}" style="${tStyle(n)}"><input type="checkbox" value="${esc(n)}" ${on ? 'checked' : ''}>
  ${badge(n)}<span class="nm">${esc(pickName(n, names))}${extra}</span></label>`;
/* tick a whole kind of team at once */
function tileGroups(box, list, kinds) {
  box.innerHTML = kinds.map(([t], i) => `<button type="button" class="chipb" data-i="${i}">${t}</button>`).join('');
  box.querySelectorAll('button').forEach(b => b.onclick = () => {
    const is = kinds[+b.dataset.i][1], ins = [...list.querySelectorAll('input')];
    ins.forEach(x => { x.checked = is(x.value); });
    if (ins[0]) { ins[0].onchange(); ins[0].dispatchEvent(new Event('change', {bubbles: true})); }
  });
}

/* the start bar's line for the forms that had none */
const optText = id => { const o = $(id) && $(id).selectedOptions[0]; return o ? o.text : ''; };
function setupLines() {
  if (!META) return;
  const fmt = $('c-fmt').value, many = n => `${n} ${fmtLabel(fmt)}${n === 1 ? '' : 's'}`;
  const cap = () => { const o = $('g-captain').selectedOptions[0]; const m = $('g-as').value ? $('g-as').selectedOptions[0].text.split(' · ')[0] : '';
    return !o || o.value === '' ? '' : m ? ` · you are ${m} (${pickName(o.text, capSides())})` : ` · you captain ${pickName(o.text, capSides())}`; };
  const put = (id, s) => { if ($(id).textContent !== s) $(id).textContent = s; };
  if (MODE === 'series') { drawTie(); const names = teamsFor(fmt);
    put('s-total', `${pickName($('s-t1').value, names)} v ${pickName($('s-t2').value, names)} · ${many(+$('s-n').value || 1)}${cap()}`); }
  if (MODE === 'classic') { drawClassicTie();
    const [a, b] = ['cs-r1', 'cs-r2'].map(id => { const r = $(id).firstChild, e = r && r.entry ? r.entry() : {}; return `${e.nation || '…'} ${e.y1}–${e.y2}`; });
    put('cs-total', `${a} v ${b} · ${many(+$('cs-n').value || 1)}${cap()}`); }
  if (MODE === 'career') put('k-total', `${optText('k-league')} from ${optText('k-season')} · ${$('k-user').value ? 'you run ' + optText('k-user') : 'the computer runs every side'}`);
  if (MODE === 'mp') put('mp-total', `${fmtLabel(fmt)} · ${optText('mp-series').toLowerCase()} · ${optText('mp-teams').toLowerCase()}`);
}
let LINES_T = 0;
const linesSoon = () => { clearTimeout(LINES_T); LINES_T = setTimeout(setupLines, 30); };
// (caught on the way down: the pickers' change events do not bubble)
$('v-setup').addEventListener('change', linesSoon, true);

/* two-player room: the two seats face each other */
function seatsHTML(st, me, waiting, record) {
  return tieHTML(...st.seats.map((x, i) => ({
    name: x.label || '', cls: (i === me ? 'me ' : '') + (x.ready ? 'ready' : ''),
    tag: `${x.player ? esc(x.player) : `Player ${i + 1}`}${i === me ? ' · you' : i === 0 ? ' · host' : ''}`,
    label: x.label ? esc(x.label) : x.joined ? waiting : 'Not joined yet',
    sub: (!x.joined ? 'Send them the link' : `<span class="pill ${x.ready ? 'ok' : ''}">${x.ready ? '✓ Ready' : 'Not ready'}</span>${x.here ? '' : ' away'}`) + record(i)})));
}
