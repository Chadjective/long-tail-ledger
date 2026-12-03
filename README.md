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

A readable, chart-led publication of the study in the AVOID.NET family look
(shared `site/web/avoid-theme.css` and `avoid-theme.js`, copied unchanged;
light and dark), served by a small `node:http` server (`site/server.ts`).
Live: https://long-tail-ledger-production.up.railway.app/

```bash
npm ci
npm start            # http://localhost:3000 (set PORT to change)
```

**Study pages need no CoinGecko key.** At startup `site/summary.ts` reads the
committed results (`data/results/*.json`, `data/thresholds.json`,
`data/celebrity-coins.json`, `data/avoid-matches.json`,
`data/deep-selection.json`, `data/snapshot-manifest.json`) and derives every
figure the pages show. No number is typed into the pages by hand.

**Replay pages use `COINGECKO_PRO_API_KEY`** (only they do). One page per
AVOID-matched token plus the celebrity coins: daily price (log scale) with
AVOID.NET's dated events marked and linked to their sources, holder count,
liquidity where CoinGecko tracks it, lifecycle numbers, and links to the
AVOID.NET page and the Sentinel brief. The server (`site/replay.ts`) fetches at
request time through `engine/src/coingecko.ts`, keeps each token's result in
memory only for six hours (under CoinGecko's 24-hour limit), never writes it
to disk, and returns a receipt (endpoint, URL, time, SHA-256) for every
response. One uncached replay costs: `coins/{id}/market_chart` (or on-chain
`ohlcv/day` when there is no chart), `holders_chart`, `pools`, and up to four
pages of `liquidity_events` when the pool's DEX is tracked: 3 to 7 CoinGecko
calls, plus one AVOID.NET call for tokens whose events are not in the study.
Replays are limited to 60 per visitor per hour. Without a key the replay pages
say "live data not configured" and everything else works.

Pages (hash routes): Findings `#/`, Lifecycle, News, Warning signs (links to
AVOID Sentinel, which uses the same thresholds live), Celebrities, Replay
`#/replay/<coingecko id>`, Pump.fun survival, Method and receipts, Data
(downloads). Charts are hand-drawn inline SVG (no chart library), greyscale
with risk colours only where a value means collapse or survival, with
hover/keyboard tooltips and a table view.

| Route | What |
|---|---|
| `/` and static files | the site (`site/web/`) |
| `/data/summary.json` | the figures the pages show, derived at startup |
| `/data/results/*.json`, `/data/thresholds.json`, `/data/celebrity-coins.json`, `/data/avoid-matches.json`, `/data/deep-selection.json`, `/data/snapshot-manifest.json` | committed results and receipts |
| `/data/csv/` and `/data/csv/<name>.csv` | CSV downloads of the derived results; each file starts with the attribution line |
| `/api/replay`, `/api/replay/<coingecko id>` | replay list; one token's live replay with receipts |
| `/api/health` | status, results date, snapshot fingerprint, whether live data is on |

CSV downloads hold derived results only (lifecycle bands and peak timing,
event-study rows and groups, signal rates, celebrity outcomes, pump.fun
survival). The raw CoinGecko snapshot is not redistributed, under CoinGecko's
API terms.

## Pump.fun survival

`npm run survival` (`scripts/pumpfun-survival.ts`) reads only the responses
listed in the snapshot manifest from the local cache, checks each against its
SHA-256, and writes `data/results/pumpfun-survival.json`. Definitions:

- **Left the launch stage**: a token in CoinGecko's `pump-fun` category with a
  CoinGecko price history, from its first CoinGecko price. Evidence: every
  pump.fun-category token in the deep on-chain sample has a pool on a DEX other
  than the pump.fun bonding curve. The exact graduation day is not in the data.
- **Still trades on day N**: a CoinGecko price and a median daily volume of at
  least $1,000 over the 7 days starting day N; **actively traded** at the
  study's living-token bar of $100,000. CoinGecko reports a volume on every day
  it has a price, so "any trade at all" cannot be measured; the page says so.
- Only tokens whose history could reach day N + 6 count at day N.

Tests for the site's calculations are in `site/test/` (`npm test`).

## Rebuild

```bash
npm install
cp .env.example .env     # add COINGECKO_PRO_API_KEY
npm run snapshot         # about 5,700 CoinGecko calls, 15 minutes
npm run study
npm run survival
```

## Data and attribution

Data provided by [CoinGecko](https://www.coingecko.com/en/api). Raw CoinGecko
responses are never committed (CoinGecko API terms); only results calculated
from them are. AVOID.NET timelines are read from its public API.

## Licence

MIT
