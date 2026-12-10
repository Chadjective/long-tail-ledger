# AVOID.NET family: success criteria and checks

What "working" means for the four products, and how it is checked:

| Product | Live |
|---|---|
| AVOID Sentinel | https://avoid-sentinel-production.up.railway.app |
| Long Tail Ledger | https://long-tail-ledger-production.up.railway.app |
| Wallet Hindsight | https://wallet-hindsight-production.up.railway.app |
| Repeat Winners | https://repeat-winners-production.up.railway.app |

Checks run at three levels:

1. **Code tests.** Each repository type-checks and runs its test suite (`npm run typecheck`,
   `npm test`) on every push to `main` and every pull request (`.github/workflows/tests.yml`).
   Success: all tests pass.
2. **Live checks.** `npm run family-check` in this repository checks the four live sites against
   the criteria below. GitHub runs it twice a day (`.github/workflows/family-check.yml`, 01:23 and
   21:47 UTC, after Sentinel's scorecard and Repeat Winners' list) and can run it on demand
   (Actions → Family check → Run workflow). A failed check fails the run, and GitHub emails the
   repository owner. No keys or secrets are used.
3. **Hands-on checklist.** The steps a person follows before recording a video, before
   submitting, or after a change (below).

Each live check ends as **PASS**, **WARN** (it works but needs a look) or **FAIL** (broken).

## Live checks (`npm run family-check`)

Every Solana check uses the Verify page's own code (`site/web/verify-core.js`): the transaction
is read from a public Solana RPC, must be signed by the recording wallet
(`G8dBjgEtEgw3g5Mh7T1RiUpAMvyF6WtqPqw458FFeUTN`), and what the product serves today must hash
to exactly the fingerprint recorded. "Finalized" is Solana's last stage of confirmation, after
which a transaction cannot be reversed.

| ID | Product | Success criterion | WARN | FAIL |
|---|---|---|---|---|
| S1 | Sentinel | `/api/health` answers `ok` within 5 s, recording to Solana on | slower than 5 s | down, or recording off |
| S2 | Sentinel | the scorecard is dated today (UTC) | before 02:00 UTC, still yesterday's | older |
| S3 | Sentinel | today's scorecard is on Solana, finalized, and matches | not yet finalized | missing, wrong signer or mismatch |
| S4 | Sentinel | a brief for a real token (BIRB) returns facts and the model estimate from model `c5c6e752…` | slower than 30 s | error, no facts, or no or different model |
| S5 | Sentinel | the warning model's registration is on Solana and matches the served file | not yet finalized | missing or mismatch |
| S6 | Sentinel | the MCP server lists its tools, including `brief_token` | | no answer |
| L1 | Ledger | `/api/health` is `ok` with study snapshot `14070f5f…` | slower than 5 s | down or snapshot changed |
| L2 | Ledger | the study results load: 3,826 tokens measured | | anything else |
| L3 | Ledger | the prediction is on Solana and matches the published file | not yet finalized | missing or mismatch |
| L4 | Ledger | "Where is my token in its life?" answers for BIRB with a stage | | error |
| H1 | Hindsight | `/api/health` is `ok` | slower than 5 s | down |
| H2 | Hindsight | a token's daily price chart loads (over 30 days of prices) | | fewer or error |
| R1 | Repeat Winners | `/api/health` is `ok`, no failed update, list under 26 h old | 26 to 30 h old | older, or last update failed |
| R2 | Repeat Winners | the current list is on Solana and matches | not yet finalized | missing or mismatch |
| R3 | Repeat Winners | "If you'd copied them" has measured trades for the current list | up to 6 h behind the list | none, or more than 6 h behind |
| R4 | Repeat Winners | the list has wallets and "Since we published it" has a result | | empty or missing |
| F1 | All | the recording wallet holds at least 0.05 SOL (each record costs about 0.000005 SOL) | under 0.05 SOL | under 0.01 SOL |

Not checked automatically, on purpose: a full Wallet Hindsight report (it needs a real wallet,
and the products only use wallets with the owner's consent), Telegram, and anything that would
sign a transaction. Those are in the hands-on checklist.

## Hands-on checklist (about 15 minutes)

For each step: what to do, then what you should see. If you see something else, note the step
number and what appeared.

**AVOID Sentinel**

1. Open Sentinel and paste `G7vQWurMkMMm2dU3iZpXYFTHT9Biio4F4gZCrwFpKNwG` (BIRB).
   You should see a brief within about 30 seconds: facts with small numbered receipts, the
   measured warning signs table, and a "Model risk estimate" box ending "Warning model by Daniel".
2. Click one receipt number. It should open the exact CoinGecko request, its time and fingerprint.
3. Open **Scorecard**. It should be dated today and link to its Solana transaction.
4. In Telegram, send `/brief G7vQWurMkMMm2dU3iZpXYFTHT9Biio4F4gZCrwFpKNwG` to @gecko_sentinel_bot.
   A short brief should come back with a link to the full one.
5. In Claude, add the connector `https://avoid-sentinel-production.up.railway.app/mcp` and ask
   "Give me a risk brief for G7vQWurMkMMm2dU3iZpXYFTHT9Biio4F4gZCrwFpKNwG". Claude should answer
   with Sentinel's figures.

**Long Tail Ledger**

6. Open the front page. The headline, the stats and the four finding charts should all appear.
7. Paste the BIRB address into "Where is my token in its life?". You should see its stage,
   a timeline, its age and "what happened next to tokens in the same spot".
8. Open **Prediction**. It should say it was recorded on Solana on 7 Dec 2026, with a link.
9. Open **Verify** and paste the scorecard transaction from step 3. You should see **Match**.

**Wallet Hindsight**

10. Connect your own Phantom wallet. A report should finish within about 2 minutes, every figure
    with a receipt. Nothing should ask you to sign anything for a report.
11. Open **Clear dead tokens**. It should list your token accounts; you only sign if you choose to.

**Repeat Winners**

12. Open **Leaderboard**. It should say it was updated today (after about 20:15 UTC) and show
    a Solana link for the list.
13. Open **If you copied them** and **Since we published**. Both should show results, not errors.

**Everywhere**

14. Open each site on your phone. Text should be readable with no sideways scrolling.
15. Switch the theme (moon icon). Both light and dark should be readable.
16. On GitHub, each repository's **Actions** tab should show green ticks for **Tests**, and
    long-tail-ledger also for **Family check**.

Run it before recording a video, before submitting (by 15 Dec 2026 23:59 UTC), and after any change.
