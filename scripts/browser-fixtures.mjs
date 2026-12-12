import pkg from '../package.json' with { type: 'json' };
import { PATCH_NOTES_DISMISSED_KEY } from '../src/settings.js';

export function skipPatchNotes(context) {
  return context.addInitScript(({ key, version }) => localStorage.setItem(key, version), {
    key: PATCH_NOTES_DISMISSED_KEY, version: pkg.version,
  });
}
