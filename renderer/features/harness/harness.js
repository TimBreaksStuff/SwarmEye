/* renderer/features/harness/harness.js — the Model providers rows in Settings of the
 * CLIs that own their own login: Codex, Grok, Kiro, Cursor.
 *
 * There is no credential to type: `<cli> login` puts a session in the CLI's
 * own config, so a row only reports what it finds — is the CLI installed, is
 * a session signed in — and offers **Connect**, which asks the CLI for the
 * model catalog that login can see. Talks only to window.swarm.harness*
 * (main/ipc/harness.js); the models reach every picker through
 * features/models/catalog.js. */

import * as Catalog from '../models/catalog.js';
import { Confirm } from '../../lib/confirm.js';

/* One row per CLI. `cli` is the binary as the user types it; `install` is
 * what to run when it is missing; `connectTip` says where the agents run and
 * what they are billed to. */
const ROWS = [
  {
    id: 'codex', name: 'OpenAI Codex CLI', cli: 'codex', install: '`npm i -g @openai/codex`',
    connectTip: 'Ask the codex CLI which models your ChatGPT sign-in can run. Those agents run in Codex itself, billed to your subscription rather than per token.',
  },
  {
    id: 'grok', name: 'xAI Grok CLI', cli: 'grok', install: '`curl -fsSL https://x.ai/cli/install.sh | bash`',
    connectTip: 'Ask the grok CLI which models your X sign-in can run. Those agents run in Grok itself, billed to your SuperGrok / X Premium+ subscription rather than per token.',
  },
  {
    id: 'kiro', name: 'AWS Kiro CLI', cli: 'kiro-cli', install: 'see kiro.dev/docs/cli',
    connectTip: 'Ask kiro-cli which models your Kiro sign-in can run. Those agents run in Kiro itself, billed in Kiro credits rather than per token.',
  },
  {
    id: 'cursor', name: 'Cursor CLI', cli: 'cursor-agent', install: 'run `curl https://cursor.com/install -fsS | bash` in the agent shell',
    connectTip: 'Ask cursor-agent which models your Cursor sign-in can run. Those agents run in Cursor\'s CLI itself, on your Cursor plan rather than per token.',
  },
];

function mountRow(spec, container, tpl) {
  const frag = tpl.content.cloneNode(true);
  const q = (k) => frag.querySelector(`[data-${k}]`);
  const el = { status: q('status'), connect: q('connect'), refresh: q('refresh'), clear: q('clear'), error: q('error') };
  q('name').textContent = spec.name;
  el.connect.dataset.tip = spec.connectTip;
  el.refresh.dataset.tip = `Re-ask ${spec.cli} for its model list`;
  el.clear.dataset.tip = `Forget the cached model list (click twice) — your ${spec.cli} login is not touched`;
  el.refresh.setAttribute('aria-label', `Re-fetch ${spec.name} models`);
  el.clear.setAttribute('aria-label', `Forget ${spec.name} models`);
  container.appendChild(frag);

  function render(st) {
    if (!st) { el.status.textContent = ''; el.error.hidden = true; return; }
    // neither unusable state is a mistake the user made here, so both read as
    // instructions rather than as warnings
    const why = !st.installed
      ? `${spec.cli} is not installed — ${spec.install}, then restart SwarmEye`
      : !st.loggedIn ? `not signed in — run \`${spec.cli} login\` in a terminal, then Connect`
        : '';
    el.error.textContent = st.error ? '⚠ ' + st.error : why;
    el.error.hidden = !(st.error || why);
    el.error.classList.toggle('opt-note', !st.error);
    el.status.textContent = st.models ? st.models + ' models' : st.loggedIn ? 'signed in' : '';
    // Connect while there is a signed-in CLI and no catalog yet; refresh/forget after
    const ready = st.installed && st.loggedIn;
    el.connect.hidden = !ready || st.models > 0;
    el.refresh.hidden = !(ready && st.models > 0);
    el.clear.hidden = !st.models;
    if (!st.error) {
      window.swarm.getConfig().then((cfg) => Catalog.install(spec.id, cfg[spec.id + 'Models'] || []));
      // the rail's Grok section belongs to a connected catalog: connecting or
      // forgetting one here is what makes it appear or go, without its poll's wait
      window.dispatchEvent(new CustomEvent(spec.id + ':changed', { detail: st }));
    }
  }

  async function connect() {
    el.status.textContent = `asking ${spec.cli}…`;
    render(await window.swarm.harnessRefresh(spec.id));
  }

  window.swarm.harnessStatus(spec.id).then((st) => {
    render(st);
    // a connected Grok catalog is re-asked at boot: the CLI's list grows
    // (grok-4.7, and the rest of a cursor.com login) and Options Refresh is
    // easy to miss from the launch card
    if (spec.id === 'grok' && st.installed && st.loggedIn && st.models > 0) connect();
  });
  el.connect.addEventListener('click', connect);
  el.refresh.addEventListener('click', connect);
  el.clear.addEventListener('click', () => {
    Confirm.armOrFire(el.clear, spec.id + '-clear', async () => {
      render(await window.swarm.harnessClear(spec.id));
    });
  });
}

function init() {
  const container = document.getElementById('cli-harness-rows');
  const tpl = document.getElementById('cli-harness-row');
  for (const spec of ROWS) mountRow(spec, container, tpl);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
