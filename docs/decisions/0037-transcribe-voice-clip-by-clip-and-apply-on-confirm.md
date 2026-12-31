# 0037 – Transcribe voice input clip by clip and write nothing before «Übernehmen»

- Status: accepted
- Date: 2026-12-24
- Source: commits `1f14640`, `f8e8ad6`, `7994d73`, PRs #27–#29 (`35f1feb`, `cde4789`, `8dcedb9`), `AGENTS.md` «Voice input (Spracheingabe)» ("approved concept of Benjamin, 2026-12-24"). Reconstructed on 2026-12-31 from git history and project docs.

## Context

Voice is a third input path beside typing and scanning (approved concept of Benjamin, 2026-12-24).

## Decision

What is said becomes a preview of changes; nothing is written before «Übernehmen», and the apply is all or nothing with one undo. Recording is clip based («Satz für Satz»): MediaRecorder per clip, a pause of 800 ms cuts it, each clip goes to `POST /voice/transcribe`. The clip is read into memory and its upload deleted at once; neither audio nor text is stored or logged. Opt-in per user (`preferences.voice_input`, checked on the server), daily audio and request limits.

## Alternatives considered

- A WAV encoder on the device – not needed: the real check accepted webm/opus, ogg/opus, mp4/aac and fragmented mp4 (Safari).
- A realtime adapter (WebRTC, interim text) – possible later; it only needs `onText`.

## Consequences

The privacy text names every provider that gets data (`voicePrivacyText`). Offline the preview still works from typed text and the local parser. Debug clips may be kept only with `APP_ENV=local`.
