# 0038 – Keep the transcription defaults after comparing the providers

- Status: accepted
- Date: 2026-12-25
- Source: commits `5c35a04` (`voice:compare`), `06c7dae`, `6c14634` ("Note the second transcription comparison with whisper-1"), PR #30 (`eba408e`), `AGENTS.md` «Voice input» (Comparison 2026-12-25). Reconstructed on 2026-12-31 from git history and project docs.

## Context

Swiss German comes back as odd Standard German words. Candidate models: Voxtral Mini Transcribe 3.0 and 3.1, Voxtral Small Transcribe 3.1, gpt-transcribe, whisper-1.

## Decision

Defaults unchanged: Mistral `voxtral-mini-transcribe-3-0`, OpenAI `gpt-transcribe`. The remaining errors are dialect words, handled by the transcript repair («Meintest du …?»). A local `.env` may set `OPENAI_TRANSCRIBE_MODEL=whisper-1` for testing.

## Alternatives considered

Measured 2026-12-25 (WER / character similarity against Standard German references):

- Run 1 (40 real requests, ~USD 0.01; 4 Swiss German city clips of 2–3 s): Mini 3.0 0.32/0.93, Mini 3.1 0.28/0.90, Small 3.1 0.48/0.87 (writes the dialect verbatim), gpt-transcribe 0.32/0.93; latency ~0.4–0.85 s. Bernese parliament clip (24 s) 0.24–0.26 for all; Standard German 0 for all; without the language hint 3.1 was equal (2 clips).
- Run 2 (12 city clips, 56 requests, ~USD 0.012): whisper-1 0.21/0.89 (~1.5 s, shuts down 2027-02-26), Mini 3.0 0.31/0.85, gpt-transcribe 0.36/0.82, Mini 3.1 0.43/0.79 (writes some sentences in dialect). No model won clearly; 3.0 stayed the Mistral default.

## Consequences

`voice:compare` (manual, real requests, costs money) repeats the comparison. whisper-1 is not a production option because of its shutdown date.
