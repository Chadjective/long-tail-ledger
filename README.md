# Long Tail Ledger

What happens to Solana meme tokens after launch, and what tends to happen to
price around the events AVOID.NET has recorded for them. Built for CoinGecko's
Long Tail hackathon (Analytics track).

## What is here

- `scripts/snapshot.ts`: pulls every dataset through the shared engine into a
  local, git-ignored cache and writes `data/snapshot-manifest.json`: the URL,
  time and SHA-256 fingerprint of every response, with no CoinGecko values.
- `scripts/study.ts`: lifecycle, event study and signal study, written to
  `data/results/` and `data/thresholds.json` (used by AVOID Sentinel).
- `scripts/categorise/`: the AVOID events, their categories, and who decided each.
- `data/avoid-matches.json`: which AVOID.NET pages belong to which tokens, with
  rejected matches and reasons.
- `engine/`: pinned copy of the shared engine from avoid-sentinel (`engine/VERSION`).

## Website

A readable, chart-led publication of the study, served by a small `node:http`
server (`site/server.ts`). Planned address: https://long-tail-ledger-production.up.railway.app/

```bash
npm ci
npm start            # http://localhost:3000 (set PORT to change)
```

It needs **no CoinGecko key** and makes no CoinGecko calls: it never creates a
CoinGecko client and only serves the committed results. At startup
`site/summary.ts` reads `data/results/*.json`, `data/thresholds.json`,
`data/celebrity-coins.json`, `data/avoid-matches.json`,
`data/deep-selection.json` and `data/snapshot-manifest.json` and derives every
figure the pages show (headline, findings sentences, histograms, the
collapse curve, celebrity outcomes with their receipts). No number is typed
into the pages by hand.

Pages (hash routes): Findings `#/`, Lifecycle `#/lifecycle`, What news does to
price `#/news`, Warning signs `#/signs` (links to AVOID Sentinel, which uses
the same thresholds live), Celebrity coins `#/celebrity`, Method and receipts
`#/method` (sample, seed, definitions, snapshot fingerprint and how to verify
it, endpoints, limits, attribution).

Charts are hand-drawn inline SVG (no chart library), readable in light and
dark mode and at phone width, with hover/keyboard tooltips and a table view.

Server routes:

| Route | What |
|---|---|
| `/` and static files | the site (`site/web/`) |
| `/data/summary.json` | the figures the pages show, derived at startup |
| `/data/results/lifecycle.json`, `/data/results/event-study.json`, `/data/results/signals.json` | study results as committed |
| `/data/thresholds.json`, `/data/celebrity-coins.json`, `/data/avoid-matches.json`, `/data/deep-selection.json`, `/data/snapshot-manifest.json` | inputs and receipts as committed |
| `/api/health` | status, results date and snapshot fingerprint |

Responses are gzipped with ETags and `cache-control`; a light per-IP limit
(by `x-forwarded-for`) stops floods; only GET/HEAD are accepted. No
persistent storage is needed. Tests for the site's calculations are in
`site/test/summary.test.ts` (`npm test`).

## Rebuild

```bash
npm install
cp .env.example .env     # add COINGECKO_PRO_API_KEY
npm run snapshot         # about 5,700 CoinGecko calls, 15 minutes
npm run study
```

## Data and attribution

Data provided by [CoinGecko](https://www.coingecko.com/en/api). Raw CoinGecko
responses are never committed (CoinGecko API terms); only results calculated
from them are. AVOID.NET timelines are read from its public API.

## Licence

MIT
