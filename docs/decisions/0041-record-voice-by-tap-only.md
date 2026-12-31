# 0041 – Record voice by tap only; no hold-to-talk mode

- Status: accepted
- Date: 2026-12-27
- Source: commits `8496959` ("Fix hold-to-talk of the voice sheet"), `1f4e8ba` ("Remove the hold-to-talk mode of the voice sheet"), PRs #33 (`113a70b`) and #36 (`9a6e36e`), `AGENTS.md` «Voice input» (Microphone, "Benjamin 2026-12-27"). Reconstructed on 2026-12-31 from git history and project docs.

## Context

The voice sheet had a setting for hold-to-talk next to tap-to-toggle; hold-to-talk needed a fix the same day.

## Decision

Always the tap behaviour, no mode switch (Benjamin, 2026-12-27): a tap starts, a tap or «Fertig» stops; the pause detection cuts the sentences (800 ms pause, 20 s silence stops).

## Alternatives considered

- Hold-to-talk as a setting – removed. Reason beyond the decision: Not recorded.

## Consequences

The old device key `shoppinglist.voice-hold` is ignored but still wiped with the local data. The button suppresses text selection, callout and context menu on a long press.
