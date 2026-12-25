import { describe, expect, it } from 'vitest';
import { translate } from '../../resources/js/i18n.js';
import { voicePrivacyText } from '../../resources/js/voice/privacy.js';

const t = (key, replace) => translate('de_CH', key, replace);
const mistral = (uses, region = 'EU') => ({ name: 'Mistral', region, uses });
const openai = (uses) => ({ name: 'OpenAI', region: 'USA', uses });

describe('voice privacy text', () => {
    it('names one provider with its region when it does both', () => {
        expect(voicePrivacyText({ providers: [mistral(['transcribe', 'text'])] }, t)).toBe(
            'Deine Aufnahme geht zur Erkennung an den KI-Anbieter (aktuell Mistral, EU) und wird nicht gespeichert. Erkannte Sätze und die Namen der Einträge im gewählten Bereich werden zur Auswertung mitgeschickt.',
        );
        expect(voicePrivacyText({ providers: [openai(['transcribe', 'text'])] }, t)).toContain('(aktuell OpenAI, USA)');
    });

    it('names both providers, the audio only for the transcription and the names only for the interpretation', () => {
        expect(voicePrivacyText({ providers: [openai(['transcribe']), mistral(['text'])] }, t)).toBe(
            'Deine Aufnahme geht zur Erkennung an OpenAI (USA) und wird nicht gespeichert. Die erkannten Sätze und die Namen der Einträge im gewählten Bereich gehen zur Auswertung an Mistral (EU).',
        );
        expect(voicePrivacyText({ providers: [mistral(['transcribe']), openai(['text'])] }, t))
            .toMatch(/^Deine Aufnahme geht zur Erkennung an Mistral \(EU\) .* zur Auswertung an OpenAI \(USA\)\.$/);
    });

    it('makes no region claim the server does not send', () => {
        expect(voicePrivacyText({ providers: [mistral(['transcribe', 'text'], null)] }, t)).toContain('(aktuell Mistral)');
        expect(voicePrivacyText({ providers: [openai(['transcribe']), mistral(['text'], null)] }, t)).toContain('zur Auswertung an Mistral.');
    });

    it('falls back to the single label of older server answers', () => {
        expect(voicePrivacyText({ provider: 'Mistral, EU' }, t)).toContain('(aktuell Mistral, EU)');
        expect(voicePrivacyText(null, t)).toContain('(aktuell )');
    });

    it('has the English text without translation', () => {
        expect(voicePrivacyText({ providers: [openai(['transcribe']), mistral(['text'])] }, (key, replace) => translate('en', key, replace)))
            .toBe('Your recording goes to OpenAI (USA) for recognition and is not stored. The recognised sentences and the names of the entries in the chosen area go to Mistral (EU) for the interpretation.');
    });
});
