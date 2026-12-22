/* renderer/features/pane/index.js — the pane's front door.
 *
 * `Pane` is a class in pane.js plus prototype mixins in pane-header.js and
 * pane-term.js (the constructor's own build steps), pane-status.js,
 * pane-usage.js, pane-git.js and pane-scan.js. They have to run after the class
 * exists, which used to be a matter of getting the <script> order right in
 * index.html — the comment there said so, and nothing enforced it.
 *
 * Importing them here does enforce it: a module's imports are evaluated before
 * its body, in source order, so by the time this file re-exports Pane the
 * mixins are on it. Import Pane from *here*, never from pane.js — that is the
 * half-built one. The mixin files import pane.js directly on purpose,
 * since importing this file would be a cycle. */

import { Pane } from './pane.js';
import './pane-header.js';
import './pane-term.js';
import './pane-status.js';
import './pane-usage.js';
import './pane-git.js';
import './pane-scan.js';

export { Pane };
