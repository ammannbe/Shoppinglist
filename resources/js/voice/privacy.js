// Privacy text of the voice input (AGENTS.md «Voice input»), the one source of the sheet's opt-in and the settings
// «Spracheingabe». `voice` = `/me` `voice`: `providers` lists where data goes (`uses`: transcribe = the audio,
// text = the sentences and the names of the entries), with the region the server's configuration backs (or null).
// One provider: the former text with «aktuell Mistral, EU». Two: both named, each with what it gets.
// Older server answers without `providers` fall back to `provider` (a label of the transcription provider).

const SINGLE = 'Your recording goes to the AI provider for recognition (currently :provider) and is not stored. Recognised sentences and the names of the entries in the chosen area are sent along for the interpretation.';
const SPLIT = 'Your recording goes to :transcriber for recognition and is not stored. The recognised sentences and the names of the entries in the chosen area go to :interpreter for the interpretation.';

// «Mistral, EU» inside the single text's brackets, «Mistral (EU)» in the running text; no region: the name only.
function label(provider, { brackets = false } = {}) {
    if (! provider?.region) return provider?.name ?? '';

    return brackets ? `${provider.name} (${provider.region})` : `${provider.name}, ${provider.region}`;
}

/**
 * @param {{provider?: ?string, providers?: Array<{name: string, region: ?string, uses: string[]}>}|null} voice
 * @param {(key: string, replace?: object) => string} t translate
 */
export function voicePrivacyText(voice, t) {
    const providers = Array.isArray(voice?.providers) ? voice.providers : [];
    const transcriber = providers.find((provider) => provider.uses?.includes('transcribe'));
    const interpreter = providers.find((provider) => provider.uses?.includes('text'));

    if (transcriber && interpreter && transcriber !== interpreter) {
        return t(SPLIT, { transcriber: label(transcriber, { brackets: true }), interpreter: label(interpreter, { brackets: true }) });
    }

    return t(SINGLE, { provider: transcriber ? label(transcriber) : (voice?.provider ?? '') });
}
