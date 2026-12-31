# 0017 – Read the Coop flyer from its PDF text layer in pure PHP and let the AI extract the offers

- Status: accepted
- Date: 2026-12-09
- Source: commits `40161f5` ("Read the text of PDF flyers in pure PHP and stream large downloads"), `448f263` ("Import the Coop offers from the text of its epaper flyer"), `39a0924`, `f68b469` (earlier reason for leaving Coop out), `AGENTS.md` «Automatic offers import» and «Stack». Reconstructed on 2026-12-31 from git history and project docs.

## Context

Coop publishes its weekly offers only as an epaper PDF (~45 MB); www.coop.ch blocks bots.

## Decision

`ShopClient::download` streams the PDF into a temp file, `App\Offers\PdfText` reads the text layer with `smalot/pdfparser` (LGPL-3.0, pure PHP), and `Assistant::readOffers` extracts the offers from the text in about equal parts (usually 2 requests). Coop replaces its imported offers of the flyer period on every run (`ReplacesOffers`).

## Alternatives considered

- Sending the PDF file to the AI – rejected: above OpenAI's 32 MB file limit.
- Splitting the PDF with a PDF tool – no PDF binaries on the hosting.
- An own text parser – rejected: the layout (price blocks before or after the name, «z. B. … auf alle …» ranges) is too irregular.
- Scraping www.coop.ch – it blocks bots, never used.

## Consequences

The AI names offers slightly differently each run (≈⅓ differ), hence the replace instead of a dedupe. The run needs ~160 MB memory (`OFFERS_MEMORY_LIMIT`, default 512M) and ~45 MB temp space; without AI configuration Coop is skipped.
