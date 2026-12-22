/* ---- Settings: the section nav and "Find a setting" ----
 *
 * The view shows one section at a time, picked in the nav on its left; the
 * last one picked is remembered app-wide (localStorage, not per workspace).
 *
 * Typing into the find box switches to a search across every section: rows
 * whose label or tooltip don't match hide, then the cards and sections left
 * with nothing showing. A card whose header matches keeps all its rows.
 * Clearing the box goes back to the section the nav has selected. Esc clears
 * the box first; empty, it bubbles to features/views/, which closes the view.
 *
 * Rows other modules hide on their own ([hidden] — Native Apple style off
 * macOS, the Telegram switch with no bridge) stay hidden whatever the query:
 * the filter writes style.display, which never overrides the attribute's
 * display:none, and counts them as no match. */

const KEY = 'swarmeye.settingsSection';

export function initNav(root) {
  const navBtns = [...root.querySelectorAll('.set-nav [data-sec]')];
  const sects = [...root.querySelectorAll('.set-sect')];
  const filterEl = root.querySelector('#options-filter');
  let current = localStorage.getItem(KEY);
  if (!sects.some((s) => s.dataset.sec === current)) current = sects[0].dataset.sec;

  const shown = (el) => !el.hidden && el.style.display !== 'none';

  const render = () => {
    const q = filterEl.value.trim().toLowerCase();
    root.classList.toggle('searching', !!q);
    for (const b of navBtns) {
      const on = !q && b.dataset.sec === current;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    for (const sect of sects) {
      for (const card of sect.querySelectorAll('.set-card')) {
        const head = card.querySelector('.set-ch');
        const headHit = !!q && !!head && head.textContent.toLowerCase().includes(q);
        let any = false;
        for (const row of card.querySelectorAll('.set-row')) {
          const tips = [...row.querySelectorAll('[data-tip]')].map((el) => el.dataset.tip).join(' ');
          const hit = !q || headHit || (row.textContent + ' ' + tips).toLowerCase().includes(q);
          row.style.display = hit ? '' : 'none';
          any = any || shown(row);
        }
        card.style.display = !q || any ? '' : 'none';
      }
      const visible = q ? [...sect.querySelectorAll('.set-card')].some(shown) : sect.dataset.sec === current;
      sect.style.display = visible ? '' : 'none';
    }
  };

  for (const b of navBtns) {
    b.addEventListener('click', () => {
      current = b.dataset.sec;
      localStorage.setItem(KEY, current);
      filterEl.value = '';
      render();
      root.querySelector('#kbd-main').scrollTop = 0;
    });
  }

  filterEl.addEventListener('input', render);
  filterEl.addEventListener('keydown', (e) => {
    // Esc clears the box first, then (empty) bubbles to close the view;
    // anything else stays out of the document-level shortcut handler
    if (e.key === 'Escape' && filterEl.value) {
      filterEl.value = '';
      render();
      e.stopPropagation();
    } else if (e.key !== 'Escape') e.stopPropagation();
  });

  render();
}
