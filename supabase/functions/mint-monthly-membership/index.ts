// Issues/renews a soulbound MembershipNFT for a donor and mints 1 vPURPOSE
// (1 active NFT = 1 vote). Stamps the currently-active edition onto the mint row.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  parseUnits,
  decodeEventLog,
} from "https://esm.sh/viem@2.21.0";
import { privateKeyToAccount } from "https://esm.sh/viem@2.21.0/accounts";
import { base } from "https://esm.sh/viem@2.21.0/chains";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const MIN_DONATION_USDC = 5;
const MONTH_SECONDS = 31n * 24n * 60n * 60n; // 31 days
const VPURPOSE_PER_PASS = parseUnits("1", 18); // 1 vPURPOSE per active pass

const MEMBERSHIP_ABI = parseAbi([
  "function tokenOf(address) view returns (uint256)",
  "function issue(address to, uint256 durationSeconds) returns (uint256)",
  "function renew(address wallet, uint256 durationSeconds)",
  "event MembershipIssued(address indexed wallet, uint256 indexed tokenId, uint256 expiresAt)",
]);

const VPURPOSE_ABI = parseAbi([
  "function mint(address to, uint256 amount)",
]);

const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const DONATION_SPLIT = "0x214af142ff6d9f150ef994e0ea32ba1f8db9c8dc";
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const TX_RE = /^0x[a-fA-F0-9]{64}$/;

type VerifiedDonation = { donor: string; amountUsdc: number; blockNumber: number; paidAt: Date };

/**
 * Proves the donation on-chain: the transaction must have succeeded and moved
 * USDC into the donation contract. Nothing the browser says about the amount,
 * the donor or the date is trusted. `expectedDonor` narrows it to one sender.
 */
async function verifyDonationOnChain(
  // deno-lint-ignore no-explicit-any
  publicClient: any,
  txHash: `0x${string}`,
  expectedDonor?: string,
): Promise<VerifiedDonation | null> {
  // deno-lint-ignore no-explicit-any
  let receipt: any = null;
  for (let i = 0; i < 4 && !receipt; i++) {
    receipt = await publicClient.getTransactionReceipt({ hash: txHash }).catch(() => null);
    if (!receipt) await new Promise((r) => setTimeout(r, 1500));
  }
  if (!receipt || receipt.status !== "success") return null;

  const bySender = new Map<string, bigint>();
  for (const log of receipt.logs) {
    if (String(log.address).toLowerCase() !== USDC) continue;
    if (log.topics?.[0] !== TRANSFER_TOPIC || log.topics.length < 3) continue;
    const to = "0x" + String(log.topics[2]).slice(26).toLowerCase();
    if (to !== DONATION_SPLIT) continue;
    const from = "0x" + String(log.topics[1]).slice(26).toLowerCase();
    bySender.set(from, (bySender.get(from) ?? 0n) + BigInt(log.data));
  }
  const donor = expectedDonor ? expectedDonor.toLowerCase() : [...bySender.keys()][0];
  const value = donor ? bySender.get(donor) : undefined;
  if (!donor || !value || value <= 0n) return null;

  const block = await publicClient.getBlock({ blockNumber: receipt.blockNumber });
  return {
    donor,
    amountUsdc: Number(value) / 1e6,
    blockNumber: Number(receipt.blockNumber),
    paidAt: new Date(Number(block.timestamp) * 1000),
  };
}

function monthKeyFromDate(d: Date): number {
  return d.getUTCFullYear() * 100 + (d.getUTCMonth() + 1);
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const body = await req.json().catch(() => ({}));
    const donation_id = typeof body?.donation_id === "string" ? body.donation_id : null;
    const txHashIn = typeof body?.tx_hash === "string" && TX_RE.test(body.tx_hash)
      ? (body.tx_hash.toLowerCase() as `0x${string}`)
      : null;
    if (!donation_id && !txHashIn) return json({ error: "donation_id or tx_hash required" }, 400);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const sel = "id, donor_wallet, amount_usdc, created_at, status, tx_hash";
    let { data: donation } = donation_id
      ? await supabase.from("donations").select(sel).eq("id", donation_id).maybeSingle()
      : { data: null };
    if (!donation && txHashIn) {
      ({ data: donation } = await supabase.from("donations").select(sel).ilike("tx_hash", txHashIn).maybeSingle());
    }
    if (!donation && !txHashIn) return json({ error: "donation not found" }, 404);

    // A recorded donation is only ever checked against its own transaction —
    // a caller cannot pair someone's record with a different payment.
    const ownHash = donation?.tx_hash && TX_RE.test(donation.tx_hash)
      ? (donation.tx_hash.toLowerCase() as `0x${string}`)
      : null;
    if (donation && !ownHash) return json({ error: "donation has no transaction to verify" }, 400);
    if (donation && txHashIn && txHashIn !== ownHash) {
      return json({ error: "transaction does not match this donation" }, 400);
    }
    const txHash = ownHash ?? txHashIn;
    if (!txHash) return json({ error: "donation has no transaction to verify" }, 400);

    // Prove the payment on-chain before anything is recorded as paid or minted.
    const verifyClient = createPublicClient({ chain: base, transport: http() });
    const verified = await verifyDonationOnChain(
      verifyClient,
      txHash,
      donation?.donor_wallet ? String(donation.donor_wallet) : undefined,
    );
    if (!verified) return json({ error: "donation could not be verified on-chain" }, 400);

    if (donation && donation.status === "confirmed") {
      // Already confirmed from the chain — nothing about the record changes.
    } else if (donation) {
      await supabase.from("donations").update({
        status: "confirmed",
        amount_usdc: verified.amountUsdc,
        block_number: verified.blockNumber,
      }).eq("id", donation.id);
    } else {
      await supabase.from("donations").insert({
        donor_wallet: verified.donor,
        source: "direct",
        amount_usdc: verified.amountUsdc,
        tx_hash: txHash,
        status: "confirmed",
        block_number: verified.blockNumber,
      });
    }

    if (verified.amountUsdc < MIN_DONATION_USDC) {
      return json({ verified: true, skipped: true, reason: "below_minimum" });
    }

    const wallet = verified.donor;
    // The membership month comes from when the payment landed on-chain.
    const monthKey = monthKeyFromDate(verified.paidAt);

    const { data: existing } = await supabase
      .from("membership_mints")
      .select("id, status, token_id")
      .ilike("donor_wallet", wallet)
      .eq("month_key", monthKey)
      .maybeSingle();
    if (existing && existing.status === "minted") {
      return json({ already_minted: true, mint: existing });
    }

    const membershipAddr = Deno.env.get("MEMBERSHIP_NFT_ADDRESS") as
      | `0x${string}`
      | undefined;
    const vpurposeAddr = (Deno.env.get("VPURPOSE_TOKEN_ADDRESS") ??
      "0x437718C580C109610Bc5a74A439a7Fb6ad83835e") as `0x${string}`;
    const pk = Deno.env.get("BOUNTY_ADMIN_PRIVATE_KEY");

    // Look up currently active edition (stamp at mint time)
    const { data: activeEdition } = await supabase
      .from("membership_editions")
      .select("id")
      .eq("active", true)
      .maybeSingle();
    const editionId = activeEdition?.id ?? null;

    // No contract yet — fall back to legacy "pending_contract" insert
    if (!membershipAddr || !pk) {
      if (existing) return json({ mint: existing, skipped: true });
      const { data: inserted, error: iErr } = await supabase
        .from("membership_mints")
        .insert({
          donor_wallet: wallet,
          month_key: monthKey,
          contract_address: membershipAddr ?? null,
          edition_id: editionId,
          status: "pending_contract",
        })
        .select()
        .single();
      if (iErr) throw iErr;
      return json({ ok: true, mint: inserted, on_chain: false });
    }

    const account = privateKeyToAccount(
      (pk.startsWith("0x") ? pk : `0x${pk}`) as `0x${string}`,
    );
    const publicClient = createPublicClient({ chain: base, transport: http() });
    const walletClient = createWalletClient({ chain: base, transport: http(), account });

    // issue() if no token, renew() if already has one
    const currentTokenId = (await publicClient.readContract({
      address: membershipAddr,
      abi: MEMBERSHIP_ABI,
      functionName: "tokenOf",
      args: [wallet as `0x${string}`],
    })) as bigint;

    let tokenId: bigint;
    let mintTxHash: `0x${string}`;
    const isNewMint = currentTokenId === 0n;

    if (isNewMint) {
      mintTxHash = await walletClient.writeContract({
        address: membershipAddr,
        abi: MEMBERSHIP_ABI,
        functionName: "issue",
        args: [wallet as `0x${string}`, MONTH_SECONDS],
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: mintTxHash });
      // Pull tokenId from MembershipIssued event
      tokenId = 0n;
      for (const log of receipt.logs) {
        try {
          const decoded = decodeEventLog({
            abi: MEMBERSHIP_ABI,
            data: log.data,
            topics: log.topics,
          });
          if (decoded.eventName === "MembershipIssued") {
            tokenId = (decoded.args as { tokenId: bigint }).tokenId;
            break;
          }
        } catch {
          /* not our event */
        }
      }
      if (tokenId === 0n) {
        // Fallback: re-read tokenOf
        tokenId = (await publicClient.readContract({
          address: membershipAddr,
          abi: MEMBERSHIP_ABI,
          functionName: "tokenOf",
          args: [wallet as `0x${string}`],
        })) as bigint;
      }
    } else {
      mintTxHash = await walletClient.writeContract({
        address: membershipAddr,
        abi: MEMBERSHIP_ABI,
        functionName: "renew",
        args: [wallet as `0x${string}`, MONTH_SECONDS],
      });
      await publicClient.waitForTransactionReceipt({ hash: mintTxHash });
      tokenId = currentTokenId;
    }

    // Mint 1 vPURPOSE per pass on first issuance only (renewals already hold it).
    let vpurposeTxHash: `0x${string}` | null = null;
    if (isNewMint) {
      try {
        vpurposeTxHash = await walletClient.writeContract({
          address: vpurposeAddr,
          abi: VPURPOSE_ABI,
          functionName: "mint",
          args: [wallet as `0x${string}`, VPURPOSE_PER_PASS],
        });
        await publicClient.waitForTransactionReceipt({ hash: vpurposeTxHash });
      } catch (e) {
        console.error("vPURPOSE mint failed (continuing)", e);
      }
    }

    // Upsert membership_mints row
    const row = {
      donor_wallet: wallet,
      month_key: monthKey,
      contract_address: membershipAddr,
      edition_id: editionId,
      token_id: Number(tokenId),
      tx_hash: mintTxHash,
      status: "minted",
      updated_at: new Date().toISOString(),
    };

    const { data: saved, error: sErr } = existing
      ? await supabase
          .from("membership_mints")
          .update(row)
          .eq("id", existing.id)
          .select()
          .single()
      : await supabase
          .from("membership_mints")
          .insert(row)
          .select()
          .single();
    if (sErr) throw sErr;

    return json({
      ok: true,
      mint: saved,
      on_chain: true,
      token_id: Number(tokenId),
      tx_hash: mintTxHash,
      vpurpose_tx_hash: vpurposeTxHash,
      action: isNewMint ? "issued" : "renewed",
    });
  } catch (e) {
    console.error("mint-monthly-membership error", e);
    return json({ error: e instanceof Error ? e.message : "failed" }, 500);
  }
});
