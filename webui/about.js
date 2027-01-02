'use strict';
/* About, privacy and credits, which the app stores ask for inside the app: one page each (privacy.html, credits.html), also
   to be linked to from outside, shown here in the sheet. */
const ABOUT_NAMES = 'real';             // scripts/build_web.py --names made-up writes 'made-up' here
const ABOUT_MADE_UP = `<p>The clubs, competitions and players in this game have made-up names. Any likeness to a real club's or person's name is
  chance. How well they play is worked out from public records of past matches.</p>`;

async function openAbout(what) {
  const back = what ? `<button class="lnk" data-about="">‹ About</button>` : '';
  if (!what) {
    openSheet(`<h2>About Limited Overs</h2><p>A cricket game: single matches, whole seasons and careers, played on your own device.</p>
      ${ABOUT_NAMES === 'made-up' ? ABOUT_MADE_UP : ''}
      <p class="muted">An independent game: no cricket board, league or club has made or approved it.</p>
      <div class="about-go"><button class="btn sec" data-about="privacy">Privacy</button><button class="btn sec" data-about="credits">Credits and licences</button></div>`);
  } else {
    let main = null;
    try {
      const r = await fetch(`/ui/${what}.html`);
      if (r.ok) main = new DOMParser().parseFromString(await r.text(), 'text/html').querySelector('main');
    } catch (e) { /* said below */ }
    if (!main) { toast('This page could not be opened. Try again.'); return; }
    main.querySelectorAll('a[href^="http"]').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
    openSheet(`${back}<div class="about-text">${main.innerHTML}</div>`);
  }
  $('bsheet').classList.add('about');
  $('bsheet-in').querySelectorAll('[data-about]').forEach(b => b.onclick = () => openAbout(b.dataset.about));
}
$('about-open').onclick = () => openAbout('');
