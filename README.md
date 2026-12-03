# Long Tail Ledger

What happens to Solana meme tokens after launch, and what tends to happen to
price around the events AVOID.NET has recorded for them. Built for CoinGecko's
Long Tail hackathon (Analytics track). Work in progress: the study is done, the
website is next.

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
