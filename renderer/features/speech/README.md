# `renderer/features/speech/`

Click-to-toggle dictation.

Wires a button to the Whisper bridge in `main/speech.js`. Click to start,
click again to stop; only one session runs app-wide at a time, and closing the
pane that owns it releases the mic. Interim results show as they arrive.

## Files

`speech.js`

## Public interface

`Speech.wire(button, { interim, onStart, onResult, onEnd, onDouble })`. An ES
module.

## How to test

Run `scripts/setup-stt.sh` once, then click the mic in a pane's header and
speak; each finished phrase is pasted at that agent's prompt. The new-task
form's mic does the same into its description box.
