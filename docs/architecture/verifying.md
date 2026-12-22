# Verifying a change unattended

Clicking around is the normal check. When that not enough, launch with `--remote-debugging-port=<port>` and drive renderer over CDP (Windows node 24 have native `WebSocket`, so ~50-line `Runtime.evaluate` / `Page.captureScreenshot` script need no dependency). Two things clicking cannot buy:

- **Synthetic input through real code path** — drop hand-written payload into `hook-state/<sessionId>.json`, fire whole hook pipeline without spending agent turn.
- **The launch command that actually resulted** — `ps -eo args | grep swarmeye_<session>`, only honest proof flag built right.

CDP bind *Windows* loopback, so WSL `curl` to it fail — driver must run under `cmd.exe`. Test negative cases too. Kill only own tmux sessions and PIDs after. Re-connect rather than trust stale CDP target that keep answering after reload.
