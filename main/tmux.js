/* The tmux server every agent runs in, and its configuration.
 *
 * Sessions run inside a dedicated tmux server (socket "swarmeye" — see
 * socketName — own config file, the user's ~/.tmux.conf is never loaded) so
 * agents survive SwarmEye
 * restarts: the pty only hosts a `tmux attach` client. Killing the pty
 * detaches; the agent keeps running — inside WSL on Windows, natively on
 * macOS. If tmux is missing we fall back
 * to spawning claude directly (sessions then die with the app). */

const TMUX_CONF = '~/.config/swarmeye/tmux.conf';

/* One tmux server per user-data-dir. Without `--user-data-dir` the socket is
 * "swarmeye", exactly as it has always been; a second instance launched on its
 * own one — which is how this app is tested, there being no test suite — gets a
 * socket of its own, so it can neither reattach to nor *reap* the agents of the
 * instance the user is actually running. The reap below decides "orphan" from
 * config.sessions, and a fresh user-data-dir knows no sessions at all: sharing
 * one server, a throwaway test instance would kill every live agent on boot. */
function socketName() {
  const i = process.argv.findIndex((a) => a === '--user-data-dir' || a.startsWith('--user-data-dir='));
  if (i < 0) return 'swarmeye';
  const dir = process.argv[i].includes('=')
    ? process.argv[i].slice(process.argv[i].indexOf('=') + 1)
    : (process.argv[i + 1] || '');
  return 'swarmeye-' + require('crypto').createHash('sha1').update(dir).digest('hex').slice(0, 8);
}
const TMUX = `tmux -f ${TMUX_CONF} -L ${socketName()}`;
/* tmux's exact-match target prefix (`-t =name`) must always be quoted: the
 * macOS shell is zsh, where a bare leading `=` is filename expansion — it
 * looks up `name` as a *command*, fails with "zsh:1: <name> not found" and
 * aborts the whole line before tmux ever runs. That silently broke attach,
 * kill and the has-session probes on macOS only. */

/* The Windows keeper's script (see PtyManager._ensureKeeper). It crosses to
 * WSL as a single argument through cmd.exe, which re-parses what it is handed,
 * so it must contain no double quote — everything below is single-quoted or
 * bare, and cmd sees the `|`, `&` and `>` inside the argument as literals.
 *
 * `flock -n` is what keeps one keeper per machine rather than one per app run:
 * a second one exec's into flock, fails to take the lock and exits. Should
 * flock be missing (it is util-linux, so on every WSL image worth running),
 * `command -v` short-circuits the exec and the loop runs unlocked — a spare
 * idle keeper is a far smaller problem than no keeper. */
const KEEPER_LOOP = `while sleep 30; do ${TMUX} list-sessions >/dev/null 2>&1 || break; done`;
const KEEPER_CMD = `: swarmeye-keeper; command -v flock >/dev/null`
  + ` && exec flock -n ~/.config/swarmeye/keeper.lock -c '${KEEPER_LOOP}'; ${KEEPER_LOOP}`;

/* Wheel-scroll. Mouse reporting is on, but the only mouse tmux ever sees is
 * the wheel: pane.js still swallows xterm's own mouse-reporting requests, so
 * clicks stay client-side (selection, the menu-option link provider) and
 * never bounce click bytes into the pty, while wheel notches over a pane's
 * output are synthesized as SGR mouse bytes for tmux.
 *
 * Where the notch then goes depends on what the pane is running. Claude Code
 * paints on the alternate screen and turns SGR mouse reporting on, so tmux
 * keeps no history for that pane at all (`alternate_on 1`, `history_size 0`)
 * and copy mode would have nothing to scroll — the agent owns its transcript
 * and scrolls it itself, so the notch is forwarded to it. Only a pane that
 * never asked for the mouse (a plain shell) gets the copy-mode treatment,
 * where tmux's history is the scrollback. */
const WHEEL_LINES = [
  'set -g mouse on',
  // stock tmux burns the first notch entering copy mode; scroll on it too
  'bind -n WheelUpPane if -F "#{||:#{pane_in_mode},#{mouse_any_flag}}" "send -M" "copy-mode -e ; send -X -N 5 scroll-up"',
  // the root table has no WheelDownPane at all by default, so scrolling back
  // down did nothing: forward it, to the agent or to copy mode as above
  'bind -n WheelDownPane send -M',
  // typing must drop the pane back to the live view: the first write after a
  // wheel notch is prefixed with M-q (see PtyManager.write). An agent that
  // scrolled itself is told to jump to the bottom, a pane in copy mode has
  // that cancelled by the copy-mode bindings below, and anything else gets a
  // silent no-op so a stray M-q never reaches the agent.
  'bind -n M-q if -F "#{mouse_any_flag}" "send-keys C-End" "set -g @swarmeye-noop 1"',
  'bind -T copy-mode M-q send -X cancel',
  'bind -T copy-mode-vi M-q send -X cancel',
];

/* an SGR wheel report (button 64 up / 65 down) — the only mouse tmux sees */
const WHEEL_SGR_RE = /^\x1b\[<6[45];/;

const CONF_LINES = [
  'set -s default-terminal tmux-256color',
  'set -s escape-time 0',
  'set -g status off',
  ...WHEEL_LINES,
  'set -g history-limit 20000', // keep in step with xterm's own scrollback cap in pane.js
  'set -g bell-action any',
  'set -g visual-bell off',
];

/* tmux drops OSC 8 hyperlinks (an agent's login URL, say) unless the attached
 * client's terminal is listed as hyperlinks-capable — xterm.js is (pane.js's
 * linkHandler), tmux just can't know that. Only meaningful on tmux >= 3.4
 * (where hyperlink forwarding exists), and kept out of CONF_LINES because
 * tmux < 3.2 errors on the option, which at server start surfaces as a
 * config-error message inside the first pane. */
const HYPERLINKS_LINE = 'set -as terminal-features *:hyperlinks';

/* Modified Enter (Shift+Enter for a newline, the usual "keep typing" key in
 * these TUIs) can only reach an agent as an extended key sequence, and tmux
 * refuses to forward those unless this is on — pi prints a warning about it in
 * every pane it starts in. `on` forwards them to agents that ask for them
 * rather than sending them unconditionally (`always`), so nothing changes for
 * an agent that never requests them. Gated like HYPERLINKS_LINE: the option
 * arrived in tmux 3.2, and an older server rejects an unknown option loudly,
 * inside the first pane. */
const EXTENDED_KEYS_LINE = 'set -g extended-keys on';

/* A server that outlives its last session, so that _launch can start one
 * *before* handing over an OpenRouter key: tmux daemonizes by keeping the argv
 * and environment of whichever client started the server, so the process that
 * starts it must never be the one carrying the key (see _launch). Costs an
 * idle tmux server between agents. Gated with EXTENDED_KEYS_LINE because the
 * `new-session -e` this exists to protect wants tmux >= 3.2 anyway — below
 * that an OpenRouter agent cannot launch at all, and everything else should
 * keep behaving exactly as it did. */
const EXIT_EMPTY_LINE = 'set -g exit-empty off';

/* Start the server, from a directory nothing deletes, before any session is
 * created on it. Every `new-session` in this app is preceded by one of these.
 *
 * A tmux server keeps the working directory of whichever process started it,
 * for its whole life. Left implicit, that process is the first agent's own
 * `new-session`, standing in that agent's folder — which for a worktree agent
 * is a tree that is removed the moment its pane is closed. From then on the
 * server's own cwd is a deleted directory and *every* pane it opens afterwards
 * is born there rather than where it was told: `claude` prints "The current
 * working directory was deleted" and exits before drawing a frame, so every
 * agent started for the rest of that server's life reads a bare [exited].
 * exit-empty keeps such a server up until the machine restarts.
 *
 * The subshell is what roots the server without moving the shell that is
 * launching the agent. `unset` names a variable the server must never see —
 * the OpenRouter key, which tmux would otherwise keep in the server's
 * environment (and in `ps`) for as long as it runs. */
function startServer(unset) {
  return `(cd ~ 2>/dev/null || cd /; ${unset ? `env -u ${unset} ` : ''}${TMUX} start-server 2>/dev/null); `;
}

module.exports = {
  TMUX, TMUX_CONF, KEEPER_CMD, WHEEL_LINES, WHEEL_SGR_RE, CONF_LINES,
  HYPERLINKS_LINE, EXTENDED_KEYS_LINE, EXIT_EMPTY_LINE, startServer,
};
