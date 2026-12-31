# 0039 – Constrain the AI's voice operations by mode and drop refs to other products

- Status: accepted
- Date: 2026-12-27
- Source: commits `1e6e9e8` ("Constrain voice operations by mode and drop refs to other products"), `6d09544`, `5150503`, `acfb38e`, PR #37 (`f212aa5`), `AGENTS.md` «Voice input» (Vorrat, Real eval 2026-12-27). Reconstructed on 2026-12-31 from git history and project docs.

## Context

The real eval of 45 fixtures (Mistral Small 4, EU) passed 25/45: the model ignored the mode (`add` for 17 inventory sentences) and pointed unrelated products at the only item («Hackfleisch» → Milch).

## Decision

The strict schema is built per call: `op` is an enum per mode (Inventur `set|consume|retract`, Einräumen/Aufbrauchen `add|consume|retract`), `ref` an enum of the refs sent plus null; refs to another product are dropped (`Assistant::sameVoiceProduct`). The mode comes first in the prompt with one example. The same normalisation runs again on the device (`modeOperations`).

## Alternatives considered

- A prompt-only fix with free operations – the previous state.

## Consequences

The eval rose to 43/45 (~2.45k input tokens per request, ~USD 0.023 per full run). Still failing: «Mayo» and a sentence without any operation; results vary a little between runs (no temperature is sent).
