// Name popup (`<x-name-dialog>`, one dialog in the app shell): «Neue Liste …», «Neuer Ort …» and «Neuer Menüplan …»
// ask for the name in a centered dialog (title, name field, «Erstellen», «Abbrechen», ✕) instead of an inline field.
// Mixed into the app's root component (app.js); nested components (Vorrat, Menüplan) call `askName` through the scope.

import { closeDialogThen } from './layers.js';

export const NAME_MAX = 255;

/** The name as stored: trimmed, inner spaces collapsed, max. 255 characters; '' = not valid (button disabled). */
export function cleanName(value) {
    return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, NAME_MAX);
}

/**
 * State and actions of the name dialog. `askName({ title, label, placeholder, submitLabel, value, submit })` opens it;
 * submitting closes it and calls `submit(name)` with the cleaned name (duplicate names are allowed).
 *
 * @param {object} [options]
 * @param {(scope: object) => HTMLDialogElement|undefined} [options.dialog] the <dialog> (default the ref `nameDialog`)
 */
export function nameDialog({ dialog = (scope) => scope.$refs?.nameDialog } = {}) {
    return {
        // Open name dialog: { title, label, placeholder, submitLabel, value, submit }, null when closed.
        naming: null,

        askName({ title, label = '', placeholder = '', submitLabel = '', value = '', submit }) {
            this.naming = { title, label, placeholder, submitLabel, value, submit };
            queueMicrotask(() => {
                const element = dialog(this);
                if (element && !element.open) element.showModal();
                // Autofocus: the field is rendered by the template inside the dialog.
                requestAnimationFrame(() => element?.querySelector('input')?.focus());
            });
        },

        /** «Erstellen» is disabled while the name is empty. (A method: the mixin is spread, getters would be evaluated.) */
        nameValid() {
            return cleanName(this.naming?.value) !== '';
        },

        /** Closes the dialog, then (its history entry gone, layers.js) creates; the callback may navigate. */
        submitName() {
            const naming = this.naming;
            const name = cleanName(naming?.value);
            if (!naming || !name) return;
            this.naming = null;
            closeDialogThen(dialog(this), () => naming.submit(name));
        },
    };
}
