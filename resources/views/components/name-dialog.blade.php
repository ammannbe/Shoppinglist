{{--
    Name popup (one in the app shell, resources/js/name-dialog.js): «Neue Liste …», «Neuer Ort …» and «Neuer Menüplan …»
    call askName({ title, label, placeholder, submitLabel, submit }). Centered dialog with <x-dialog-header> (title, ✕),
    the name field (autofocus, Enter submits, 44 px), «Erstellen» (disabled while empty) and «Abbrechen».
--}}
<dialog x-ref="nameDialog" class="dialog" @close="naming = null">
    <template x-if="naming">
        <form @submit.prevent="submitName()" class="space-y-4">
            <x-dialog-header close="$refs.nameDialog.close()" x-text="naming.title" />
            <label class="block">
                <span class="label" x-text="naming.label || $t('Name')"></span>
                <input x-model="naming.value" class="field h-11 w-full" maxlength="255" autocomplete="off" enterkeyhint="done" :placeholder="naming.placeholder">
            </label>
            <div class="dialog-footer pt-2">
                <button type="button" class="button-secondary" @click="$refs.nameDialog.close()" x-text="$t('Cancel')"></button>
                <button class="button" :disabled="!nameValid()" x-text="naming.submitLabel || $t('Create')"></button>
            </div>
        </form>
    </template>
</dialog>
