/* renderer/features/telegram/telegram.js — the Telegram bridge row in
 * ⌨ Options → Setup.
 *
 * Self-contained like features/local/local.js, whose row this one sits under
 * and whose shape it copies: it wires its own controls on load and talks only
 * to the window.swarm.telegram* wrappers. The token goes up and never comes
 * back — status() reports whether one is saved, which bot it belongs to and
 * which chat has claimed the bridge.
 *
 * The chat is not picked here: main adopts the first chat that sends the bot
 * /start and none after it, so the row's job between saving a token and that
 * message is to say what the user still has to do.
 *
 * It also owns the top bar's Telegram button (telegram.html), which is the
 * same on/off as the row's switch: one render() draws both, so the two can
 * never disagree, and both are gone while no token is saved. */

import { Confirm } from '../../lib/confirm.js';
import './remote.js'; // the chat's /new, wired on load like this file

(() => {
  const $ = (id) => document.getElementById(id);

  // the last status main gave us — what the top bar button toggles away from
  let cur = null;

  function render(st) {
    cur = st;
    const s = $('tg-status');
    const err = $('tg-error');
    if (!st) { s.textContent = ''; err.hidden = true; renderBtn(null); return; }
    err.textContent = st.error ? '⚠ ' + st.error : '';
    err.hidden = !st.error;
    const bot = st.username ? '@' + st.username : 'connected';
    s.textContent = !st.configured ? ''
      : !st.enabled ? bot + ' · paused'
      : st.chatId ? bot + ' · chat ' + st.chatId
      // the token is good and the bot is idle: the missing half is one message
      : bot + ' · send it /start';
    // one control set at a time, like the row above: the token field until
    // there is a token, test/forget once there is
    $('tg-token-input').hidden = st.configured;
    $('tg-save').hidden = st.configured;
    // the switch is its own row, and only there once there is something to
    // switch off
    $('tg-on-row').hidden = !st.configured;
    $('tg-on').checked = st.enabled !== false;
    $('tg-test').hidden = !st.configured;
    $('tg-clear').hidden = !st.configured;
    renderBtn(st);
  }

  /* the top bar's copy of the switch: nothing to show while there is no bridge,
   * struck through while it is paused */
  function renderBtn(st) {
    const b = $('tg-btn');
    if (!b) return;
    const on = st && st.enabled !== false;
    b.hidden = !(st && st.configured);
    b.classList.toggle('off', !on);
    b.dataset.tip = on
      ? 'Agent events go to Telegram — click to pause'
      : 'Telegram paused — click to send agent events again';
  }

  async function save() {
    const token = $('tg-token-input').value.trim();
    if (!token) return;
    $('tg-status').textContent = 'checking…';
    const st = await window.swarm.telegramSetToken(token);
    if (!st.error) $('tg-token-input').value = '';
    render(st);
  }

  function init() {
    window.swarm.telegramStatus().then(render);
    $('tg-save').addEventListener('click', save);
    $('tg-token-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    $('tg-on').addEventListener('change', async (e) => {
      render(await window.swarm.telegramSetEnabled(e.target.checked));
    });
    $('tg-btn').addEventListener('click', async () => {
      render(await window.swarm.telegramSetEnabled(!(cur && cur.enabled !== false)));
    });
    $('tg-test').addEventListener('click', async () => {
      $('tg-status').textContent = 'sending…';
      render(await window.swarm.telegramTest());
    });
    $('tg-clear').addEventListener('click', () => {
      Confirm.armOrFire($('tg-clear'), 'tg-clear', async () => {
        render(await window.swarm.telegramClear());
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
