# Training tables: what each column means

Made by `npm run export-training` in long-tail-ledger, from the same CoinGecko responses
as the signal study. Values are derived (ratios and changes); no prices or volumes are
included. Data provided by CoinGecko (https://www.coingecko.com/en/api).

All dates are UTC days (`YYYY-MM-DD`). All prices are CoinGecko daily closes in USD.
Fractions are written as decimals: `-0.25` means down 25%. An empty cell means the value
could not be computed (not enough history, a gap in the data, or no holder history).

## Definitions

- **First day**: the first day of the token's CoinGecko price history (not its true launch).
- **Peak**: the highest daily close over the whole history.
- **Collapse day**: the first day after the peak whose close is at or below 10% of the peak.
  Tokens with no such day "never collapsed" (as of the snapshot date).
- **Last day**: the last day with a price.
- **Window end**: the day a measurement is taken. Every feature uses only data up to and
  including that day.

## The four features (same as the study and AVOID Sentinel)

| Column | Meaning |
| --- | --- |
| `price_vs_sol_14d` | Token's price change over the 14 days ending at window end, minus SOL's change over the same days. `-0.3` = it did 30 points worse than SOL. Daily closes, up to 1 day's gap allowed at either end. |
| `from_peak_so_far` | Close on the window end (or the day before) divided by the highest close up to that day, minus 1. `-0.8` = 80% below its peak so far. |
| `volume_trend_7d` | Average daily volume over the last 7 days (end-6 to end) divided by the 7 before (end-13 to end-7), minus 1. Needs at least 3 days in each half. Not used by Sentinel (it did not separate well). |
| `holders_14d` | Holder count change over 14 days ending at window end (CoinGecko on-chain holder history, up to 7 days' gap allowed). Only available for about 300 collapsed tokens and the "living" tokens, and only from late 2024. |

## study-windows.csv: the windows the study scored

One row per window, built the same way as the study, with data cut at the study's snapshot
date. `reproduction-check.txt` compares the rates at the published thresholds with
`thresholds.json`. They match closely but not always exactly when the data was fetched
after the study, because CoinGecko revises its most recent daily closes.

| Column | Meaning |
| --- | --- |
| `token_id` | CoinGecko coin id (join to tokens.csv). |
| `window_end` | Day the features are measured. |
| `label` | `1`: a collapsed token, window ending 7 days before its collapse day. `0`: a token that never collapsed, one of 3 seeded random windows (each at least 14 days after its first day and 30 days before its last). |
| `in_holders_population` | `1` if the row counts for `holders_14d` in the study: collapse rows from the 300-token collapsed sample, control rows from the living tokens. |
| four features | As above. |

How the study chose each threshold: it tried 19 cut-points (5% to 95% quantiles of the
pooled values), in both directions, and kept the one with the largest hit rate minus
false-alarm rate. Rates are computed on the same rows (no held-out set), and a rule is
only used if that difference is at least 0.25.

Caveat for modelling: this is a case-control sample (one window per collapse, three per
healthy token), so class shares here are not real-world base rates.

## panel.csv: every token through its life (for training and testing)

One row every 7 days per token, from 14 days after its first day until the day before it
collapses (or its last day). Use this to split by token and by time.

Tokens that collapse within their first 14 days have no rows (the features need 14 days
of history), so the panel covers fewer tokens than tokens.csv. That is a real limit of any
model built on these features: it cannot warn about the fastest collapses.

| Column | Meaning |
| --- | --- |
| `token_id`, `window_end` | As above. |
| `age_days` | Days from the token's first day to window end. |
| four features | As above. |
| `days_to_collapse` | Days from window end to the collapse day. Empty if the token had not collapsed by the snapshot date. |
| `days_observed_after` | Days of price history after window end. Use it to drop rows whose outcome you can't see yet (censoring): for "collapses within N days", keep a row with no collapse only if `days_observed_after >= N`. |

Example label matching the study's setup: `y = 1 if days_to_collapse is between 7 and 21`
(a collapse 7 to 21 days after the window). Pick and state your own horizon.

## tokens.csv

| Column | Meaning |
| --- | --- |
| `token_id`, `mint`, `symbol` | CoinGecko id, Solana mint address, ticker. |
| `first_day`, `peak_day`, `collapse_day`, `last_day` | As defined above (`collapse_day` empty if none). |
| `holders_group` | `collapsed_sample` or `living` if holder history was fetched for it, else empty. |

`peak_day` and `collapse_day` look into the future from any window: use them for labels
and splits, never as features.

## thresholds.json

The rules AVOID Sentinel uses today, with their hit and false-alarm rates and case counts.
