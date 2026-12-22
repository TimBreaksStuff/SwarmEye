# `renderer/features/sounds/`

Notification sounds.

The short tones the bell can play, synthesised rather than shipped as files,
plus the Piper TTS hand-off for the spoken "done".

Announcements queue. One takes about 2.6 seconds end to end and a swarm
finishes agents closer together than that, so `speak()` plays them one at a
time instead of letting each new line kill the one before it. Three lines wait
at most; past that the oldest waiting one is dropped, and a line identical to
the one queued or playing is ignored.

## Files

`sounds.js`

## Public interface

`Sounds.OPTIONS`, `.play(name)`, `.speak(text)`. An ES module. `speak()`
returns nothing — it enqueues, and the caller is never the one waiting.

## How to test

**Settings → Notifications**, pick each sound — the picker previews it. For the
voice, turn **Spoken notifications** on and let two agents finish within a few
seconds of each other: both must be announced in full, one after the other.
