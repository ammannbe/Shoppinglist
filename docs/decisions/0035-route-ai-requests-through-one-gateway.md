# 0035 – Route every AI request through one gateway with an allowlist of providers and regions

- Status: accepted
- Date: 2026-12-24
- Source: commits `f9490ab`, `28285bf`, `1d4c799`, `96ff1ff`, `9a65e4e`, `42a2785`, PR #25 (`d7d4017`, "AI provider layer: OpenAI and Mistral behind one gateway"), `config/ai.php` comments, `AGENTS.md` «AI providers». Reconstructed on 2026-12-31 from git history and project docs.

## Context

AI was OpenAI only (`OpenAiClient`). Mistral's EU endpoint was wanted as an option, and voice input needed transcription.

## Decision

`App\Ai\AiGateway::run(feature, user, capability, request)` resolves the key, calls the provider, retries 429/5xx/connection errors twice and maps failures to `AiException`. Providers `openai` (default) and `mistral` are an allowlist (`AiConfig::PROVIDERS`), chosen globally or per capability (`text`, `vision`, `transcribe`); both use the Responses API through Laravel `Http`, no SDK. An unknown provider or region is «not configured», never another provider in its place (no silent switch from the EU to the US). Log lines carry no prompts, answers or user ids.

## Alternatives considered

- Vendor SDKs – not used. Reason: Not recorded.

## Consequences

`config/services.php` `openai` stays an alias and wins, so a deploy without new variables behaves as before. Own user keys (`UserAppKeyResolver`, `AccountKeyResolver`) are planned but not built (decided by Benjamin: after the voice input).
