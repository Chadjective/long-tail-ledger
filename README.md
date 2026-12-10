# Long Tail Ledger

What happens to Solana meme tokens after launch, and what tends to happen to
price around the events AVOID.NET has recorded for them. Built for CoinGecko's
Long Tail hackathon (Analytics track).

**Live: https://long-tail-ledger-production.up.railway.app/** · Screenshots from the live site, 4 December 2026 (dark theme).

![Findings: what happened to 3,826 Solana meme tokens](docs/images/ledger-home.png)
*Findings: what happened to 3,826 Solana meme tokens.*

<img src="docs/images/ledger-signs.png" width="49%" alt="Warning signs a week before a collapse, with their false-alarm rates"> <img src="docs/images/ledger-verify.png" width="49%" alt="Verify: check any family record against Solana from the browser">

*Left: warning signs a week before a collapse, with their false-alarm rates. Right: verify: check any family record against Solana from the browser.*

## Built for this hackathon

A new project, entered in the **Analytics** track only. All of the code in this repository was written for CoinGecko's Long Tail hackathon, starting on 3 December 2026 (see the commit history). [AVOID.NET](https://avoid.net), an existing crypto risk index, is used only as an outside data source (its public API for dated events), the same way CoinGecko is. Nothing here changes it, and the only thing taken from it is its colour and font settings, copied into the shared style file (`avoid-theme.css`). It shares a small data library (`engine/`, written on 3 December) and the visual style with the other AVOID.NET family entries, each a separate product in a different track: AVOID Sentinel (AI Agents), Long Tail Ledger (Analytics), Wallet Hindsight (Consumer) and Repeat Winners (Trading).


## Prediction, recorded on Solana before the outcome

`#/prediction`. On 7 Dec 2026 the study made a falsifiable prediction: of the 207
tokens in the study that had not collapsed by 6 Dec 2026, about 30 would collapse
within 14 days (by 20 Dec; most likely 23 to 36) and about 54 within 30 days (by
5 Jan 2027; most likely 47 to 62), from the study's own measured collapse rates by
age and distance below peak. The file `data/predictions/2026-12-07.json` (built by
`npm run prediction -- 2026-12-07`) is canonical JSON; its SHA-256 is recorded on
Solana as `long-tail-ledger-prediction:v1:2026-12-07:<sha256>`
([transaction](https://explorer.solana.com/tx/2H4bj7WbDuZvxoWc211pXkc2uhPex9qLFZFcav9qQoSRK6nPJBnyza8EfSTjHb12HszieUSVU6jUoiKqvEHNx6pC)),
and the Verify page checks it. 24 tokens collapsed between the study snapshot (3 Dec)
and the baseline, so they were left out rather than counted; 15 more had no recent
price. The server records each prediction once: a committed `<date>.record.json`
holds the signature, and before that it searches the wallet's history for the memo.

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
(downloads), Verify `#/verify/<signature>` (below). Charts are hand-drawn inline SVG (no chart library), greyscale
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

## Where is my token in its life? (`#/life`)

Paste a Solana token address (on the front page or at `#/life/<address>`) and
see the token's age (days since CoinGecko's first daily price), how far it is
below its highest daily close, and what stage that puts it in: near its peak,
sliding, deep below its peak, or collapsed (a close at or below 10% of the
peak). It then shows:

- what share of the study's tokens had already collapsed by the same age;
- for tokens not yet collapsed, what happened next to the study's tokens in the
  same spot (same age band and distance-below-peak band): how many collapsed
  within 14 and 30 days. The rates are read from the latest prediction file
  (`data/predictions/<date>.json`), so they are exactly the ones recorded on
  Solana.

It is a record of the past, not a forecast, and not financial advice. Each new
token costs two CoinGecko calls (`tokens/{token}/info` to find the listed coin,
then `coins/{id}/market_chart`); only derived figures are returned, kept in
memory for at most six hours and never written to disk. Tokens CoinGecko lists
on-chain only get a note instead of a comparison, since the study measured
listed coins. API: `GET /api/life?mint=<address>` (60 look-ups an hour per
visitor, 300 an hour in total). Code: `site/life.ts`.

## Verify (`#/verify`)

"Don't trust our servers." The AVOID.NET family products fingerprint their
records and write the hash to Solana with the SPL Memo program, all from one
recording wallet, `G8dBjgEtEgw3g5Mh7T1RiUpAMvyF6WtqPqw458FFeUTN`. The Verify
page lets anyone check a record **in their own browser**; the Long Tail Ledger
server only serves the static files.

1. Paste a transaction signature (or an explorer link), or pick one of the
   wallet's recent records. The recent list is one `getSignaturesForAddress`
   call (memos come with it).
2. The browser calls `getTransaction` (mainnet, `jsonParsed`) on a public RPC:
   `api.mainnet-beta.solana.com`, then `solana-rpc.publicnode.com` if the
   first refuses or rate-limits. Visitors can set their own RPC under
   "RPC settings" (kept in their browser). Errors say which RPC failed and why
   (unreachable or blocked cross-origin, HTTP 429, HTTP 403).
3. It reads the block time, the signer (flagged if it is not the recording
   wallet) and the memo, and identifies the product.
4. It fetches the content from that product's public API, writes it as
   canonical JSON (object keys sorted at every level, no whitespace, the same
   rule as Sentinel's and Repeat Winners' `canonicalJson`), hashes it with Web
   Crypto, and shows **match** or **no match** with both hashes.

| Memo | Content checked against |
|---|---|
| `avoid-sentinel:v1:<mint>:<sha256>` | Sentinel `/api/warnings/<sha256>`, its `warning` field |
| `repeat-winners:v1:<YYYY-MM-DD>:<sha256>` | Repeat Winners `/api/leaderboard?date=<date>`, then `/api/leaderboard`; compared only when the list's own date (UTC day of `generatedAt`) is the recorded date, otherwise "content for that date not available yet" |
| `avoid-sentinel-scorecard:v1:<YYYY-MM-DD>:<sha256>` | Sentinel `/api/scorecard?date=<date>`, the whole body (the exact canonical text that was hashed) |
| `avoid-sentinel-model:v1:<name>:<sha256>` | Sentinel `/api/models/<sha256>`, the whole body; if not served, the registration only |

All four formats are confirmed against the products' code (Sentinel
`sentinel/src/record.ts`, `scorecard.ts`, `models.ts`; Repeat Winners
`src/fingerprint.ts`). Repeat Winners'
`/api/leaderboard?date=` serves kept past lists (404 otherwise); the page
still checks each list's own date from `generatedAt` and never compares a
list from another day. A 404 is always reported as "not available", never as
a mismatch.

**Cross-origin reads.** A browser can only read a product's API if it sends
`Access-Control-Allow-Origin`. On 4 Dec 2026 Sentinel's API and Repeat Winners'
`/api/leaderboard?date=` send `*` (Repeat Winners' undated `/api/leaderboard`
does not). When it is missing, the page still verifies the transaction,
signer, time and memo, says plainly that the content was not checked and why,
and offers a box to paste the content (opened in another tab) so the hash is
still computed locally.

The logic is in `site/web/verify-core.js` (no DOM; `fetch` and
`crypto.subtle` are passed in) with tests in `site/test/verify.test.js`
(Node's webcrypto, a fake fetch, and the real 3 Dec Repeat Winners
transaction as a fixture). The page is `site/web/verify-page.js`.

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

## Checks

`npm run family-check` checks all four live products (sites up, daily records on Solana and
matching, the main features answering, the recording wallet's balance) against written
success criteria. GitHub runs it twice a day and emails the owner if anything fails; each
repository also runs its test suite on every push. Criteria and the hands-on checklist:
[docs/SUCCESS_CRITERIA.md](docs/SUCCESS_CRITERIA.md).

## Rebuild

```bash
npm install
cp .env.example .env     # add COINGECKO_PRO_API_KEY
npm run snapshot         # about 5,700 CoinGecko calls, 15 minutes
npm run study
npm run survival
```

## How we use CoinGecko

The whole study is built from CoinGecko data: which Solana meme tokens exist, their daily prices from first listing to today, and on-chain detail for a deeper sample.

| CoinGecko endpoint | What it gives us |
|---|---|
| `/coins/markets?category=solana-meme-coins and pump-fun` | The study's token list: every token CoinGecko listed in those categories on the snapshot day. |
| `/coins/list?include_platform=true` | Each coin's Solana token address. |
| `/coins/{id}/market_chart` | Daily prices of every token and of SOL: lifecycle, news study, warning signs, Pump.fun survival, the prediction, replays and "Where is my token in its life?". |
| `/onchain/networks/solana/tokens/{token}/info` | "Where is my token in its life?": finds the listed coin for a pasted address. Token details for the deeper sample. |
| `/onchain/networks/solana/tokens/{token}/holders_chart` | Holder-count history for the deeper sample and replays. |
| `/onchain/networks/solana/tokens/{token}/pools` | Each token's largest pool. |
| `/onchain/networks/solana/pools/{pool}/liquidity_events` | Liquidity added and removed, where CoinGecko tracks the pool. |
| `/onchain/networks/solana/tokens/{token}/ohlcv/day` | Replay prices for tokens with no listed-coin chart. |
| `/key` | Checking the plan's remaining calls while the snapshot is pulled. |

- **Receipts.** Every figure links to the exact CoinGecko request, when it was made and the SHA-256 fingerprint of the response. API keys travel only in request headers, so receipts are safe to show.
- **Fresh data.** A response is reused for 1 minute to 12 hours depending on how fast that data changes, and never after 24 hours, as CoinGecko's API terms ask.
- **Nothing raw is published.** Raw CoinGecko responses are never committed to the repository or offered as downloads; only figures calculated from them are.

Data provided by [CoinGecko](https://www.coingecko.com/en/api).

## Data and attribution

Data provided by [CoinGecko](https://www.coingecko.com/en/api). Raw CoinGecko
responses are never committed (CoinGecko API terms); only results calculated
from them are. AVOID.NET timelines are read from its public API.

## Licence

MIT
