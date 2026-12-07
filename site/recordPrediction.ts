/**
 * Record each prediction file's fingerprint on Solana exactly once.
 *
 * Ledger has no persistent disk, so "once" is enforced in two ways:
 *  1. A committed data/predictions/<date>.record.json holds the signature after the
 *     first record; with it present, nothing is ever sent.
 *  2. Before it exists, the wallet's recent transactions are searched on chain for the
 *     exact memo; if found, that transaction is used. The search waits a while after
 *     start-up so that a transaction sent just before a restart has landed or expired.
 * The wallet secret comes from the environment and is never printed.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { memoFor } from "./prediction.js";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export interface PredictionRecord { date: string; sha256: string; memo: string; json: string; signature: string | null; explorerUrl: string | null; recordedAt: string | null; note: string | null }

export function explorerUrl(signature: string, cluster: string) {
  return `https://explorer.solana.com/tx/${signature}${cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`}`;
}

/** Every prediction file, its fingerprint, and its committed record if there is one. */
export function loadPredictions(root: string, cluster: string): PredictionRecord[] {
  const dir = join(root, "data/predictions");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().map((f) => {
    const date = f.slice(0, 10);
    const sha256 = createHash("sha256").update(readFileSync(join(dir, f))).digest("hex");
    const recFile = join(dir, `${date}.record.json`);
    const rec = existsSync(recFile) ? JSON.parse(readFileSync(recFile, "utf8")) : null;
    const signature = rec && rec.sha256 === sha256 ? rec.signature : null;
    return { date, sha256, memo: memoFor(date, sha256), json: `/data/predictions/${f}`, signature, explorerUrl: signature ? explorerUrl(signature, cluster) : null, recordedAt: rec?.recordedAt ?? null, note: null };
  });
}

export function keypairFromSecret(secret: string): Keypair {
  const bytes = JSON.parse(secret);
  if (!Array.isArray(bytes) || bytes.length !== 64) throw new Error("the wallet secret must be a JSON array of 64 numbers");
  return Keypair.fromSecretKey(Uint8Array.from(bytes));
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = "1" + out; }
  return out;
}

/** Find a transaction from this wallet whose memo is exactly `memo`. */
export async function findMemo(connection: Connection, wallet: PublicKey, memo: string): Promise<{ signature: string; blockTime: number | null } | null> {
  const sigs = await connection.getSignaturesForAddress(wallet, { limit: 500 }, "confirmed");
  // The RPC reports memos as "[<length>] <text>".
  const hit = sigs.find((s) => !s.err && typeof s.memo === "string" && (s.memo === memo || s.memo.endsWith(`] ${memo}`)));
  return hit ? { signature: hit.signature, blockTime: hit.blockTime ?? null } : null;
}

export async function recordPredictions(records: PredictionRecord[], opts: { secret: string | null; rpcUrl: string; cluster: string; waitMs?: number; log?: (m: string) => void }): Promise<void> {
  const log = opts.log ?? console.log;
  const todo = records.filter((r) => !r.signature);
  if (!todo.length) return;
  if (!opts.secret) { for (const r of todo) r.note = "not recorded: no wallet configured"; return; }
  let payer: Keypair;
  try { payer = keypairFromSecret(opts.secret); } catch { for (const r of todo) r.note = "not recorded: the wallet secret is not valid"; log("prediction: wallet secret is not a JSON array of 64 numbers"); return; }
  const connection = new Connection(opts.rpcUrl, "confirmed");
  await new Promise((r) => setTimeout(r, opts.waitMs ?? 90_000));
  for (const r of todo) {
    try {
      const found = await findMemo(connection, payer.publicKey, r.memo);
      if (found) {
        Object.assign(r, { signature: found.signature, explorerUrl: explorerUrl(found.signature, opts.cluster), recordedAt: found.blockTime ? new Date(found.blockTime * 1000).toISOString() : null, note: null });
        log(`prediction ${r.date}: already on chain ${r.explorerUrl}`);
        continue;
      }
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
      const ix = new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(r.memo, "utf8") });
      const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(ix);
      tx.sign(payer);
      const signature = base58(tx.signature!);
      log(`prediction ${r.date}: sending ${signature}`);
      await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" });
      await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
      Object.assign(r, { signature, explorerUrl: explorerUrl(signature, opts.cluster), recordedAt: new Date().toISOString(), note: null });
      log(`prediction ${r.date}: recorded ${r.explorerUrl}`);
    } catch (e) {
      r.note = "not recorded yet: the last attempt failed and will be retried at the next start";
      log(`prediction ${r.date}: record failed: ${e instanceof Error ? e.message.slice(0, 200) : "error"}`);
    }
  }
}
