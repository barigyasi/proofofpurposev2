// vendor-redeem-refund
// Vendor or admin issues a refund on a Settled charge within the refund window.
// USDC is pulled from vendor wallet (must have approved the contract) or from the
// RefundPool. PURPOSE held in escrow is returned to the champion.
// Vendors may draw on the pool only within the limits in _shared/refundPoolLimits.ts;
// admins are not limited. Body { action: "allowance" } returns the caller's allowance.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { createPublicClient, createWalletClient, http } from "https://esm.sh/viem@2.21.45";
import { privateKeyToAccount } from "https://esm.sh/viem@2.21.45/accounts";
import { base } from "https://esm.sh/viem@2.21.45/chains";
import { POOL_REFUND_LIMITS, checkPoolRefund, poolRefundRemaining } from "../_shared/refundPoolLimits.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const REDEMPTION_ABI = [
  { inputs: [{ name: "chargeId", type: "bytes32" }, { name: "source", type: "uint8" }],
    name: "refund", outputs: [], stateMutability: "nonpayable", type: "function" },
] as const;

const rpc = (Deno.env.get("CHAIN_RPC") ?? "https://mainnet.base.org");
const VENDOR_REDEMPTION_V2 = (Deno.env.get("VENDOR_REDEMPTION_V2_ADDRESS") ?? "").toLowerCase();
const publicClient = createPublicClient({ chain: base, transport: http(rpc) });

function chargeIdToBytes32(uuid: string): `0x${string}` {
  const hex = uuid.replace(/-/g, "");
  return ("0x" + hex.padStart(64, "0")) as `0x${string}`;
}

type Db = ReturnType<typeof createClient>;

/** Pool payouts this wallet issued inside the rolling window. */
async function poolPayouts(supabase: Db, wallet: string) {
  const since = new Date(Date.now() - POOL_REFUND_LIMITS.windowDays * 86400_000).toISOString();
  const { data, error } = await supabase.from("refund_pool_ledger")
    .select("id, amount_usdc")
    .eq("kind", "payout").eq("actor", wallet).gte("created_at", since)
    .limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; amount_usdc: number }[];
}
const sum = (rows: { amount_usdc: number }[]) => rows.reduce((t, r) => t + Number(r.amount_usdc || 0), 0);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    if (!VENDOR_REDEMPTION_V2 || !/^0x[a-f0-9]{40}$/.test(VENDOR_REDEMPTION_V2)) {
      return json({ error: "V2 contract not yet configured" }, 503);
    }
    const pk = Deno.env.get("BOUNTY_ADMIN_PRIVATE_KEY");
    if (!pk) return json({ error: "Signer key missing" }, 500);

    const { chargeId, source, reason: rawReason, action } = await req.json();
    const reason = typeof rawReason === "string" ? rawReason.slice(0, 200) : null;

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Auth required" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const userClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) return json({ error: "Unauthorized" }, 401);

    const supabase = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: profile } = await supabase.from("profiles").select("wallet_address").eq("id", user.id).single();
    const wallet = profile?.wallet_address?.toLowerCase();

    if (action === "allowance") {
      if (!wallet) return json({ error: "Forbidden" }, 403);
      const used = sum(await poolPayouts(supabase, wallet));
      return json({
        ok: true,
        per_refund_usdc: POOL_REFUND_LIMITS.perRefundUsdc,
        window_usdc: POOL_REFUND_LIMITS.perVendorWindowUsdc,
        window_days: POOL_REFUND_LIMITS.windowDays,
        used_usdc: used,
        remaining_usdc: poolRefundRemaining(used),
      });
    }

    if (typeof chargeId !== "string") return json({ error: "chargeId required" }, 400);
    if (source !== "vendor" && source !== "pool") return json({ error: "source must be vendor|pool" }, 400);

    const { data: charge, error } = await supabase.from("vendor_charges").select("*").eq("id", chargeId).single();
    if (error || !charge) return json({ error: "Charge not found" }, 404);
    if (charge.status !== "settled") return json({ error: `Cannot refund from ${charge.status}` }, 400);

    const { data: roleRow } = await supabase.from("user_roles").select("role").eq("user_id", user.id).eq("role", "admin").maybeSingle();
    const isAdmin = !!roleRow;
    const isVendor = wallet === charge.vendor_wallet.toLowerCase();
    if (!isAdmin && !isVendor) return json({ error: "Forbidden" }, 403);
    const poolAmount = Number(charge.usdc_payout ?? 0);

    const refundWindow = charge.refund_window_seconds ?? 7 * 24 * 3600;
    const settledMs = new Date(charge.settled_at ?? charge.captured_at).getTime();
    if (!isAdmin && Date.now() > settledMs + refundWindow * 1000) {
      return json({ error: "Refund window expired" }, 400);
    }

    // The shared refund pool is community money: a vendor may draw on it only within
    // the limits. The payout is recorded first and re-checked, so refunds sent at the
    // same moment cannot slip past the allowance together.
    let ledgerId: string | null = null;
    const releaseLedger = async () => {
      if (ledgerId) await supabase.from("refund_pool_ledger").delete().eq("id", ledgerId);
      ledgerId = null;
    };
    if (source === "pool") {
      const limited = !isAdmin;
      if (limited) {
        const pre = checkPoolRefund(poolAmount, sum(await poolPayouts(supabase, wallet!)));
        if (!pre.ok) return json({ error: pre.reason }, 403);
      }
      const { data: dupe } = await supabase.from("refund_pool_ledger")
        .select("id").eq("kind", "payout").eq("charge_id", chargeId).limit(1);
      if (dupe?.length) return json({ error: "A pool refund for this sale is already in progress" }, 409);
      const { data: row, error: insErr } = await supabase.from("refund_pool_ledger").insert({
        kind: "payout", amount_usdc: poolAmount, charge_id: chargeId,
        actor: wallet ?? user.id, note: reason,
      }).select("id").single();
      if (insErr || !row) return json({ error: "Could not record the pool refund" }, 500);
      ledgerId = row.id as string;
      if (limited) {
        const others = (await poolPayouts(supabase, wallet!)).filter((r) => r.id !== ledgerId);
        const post = checkPoolRefund(poolAmount, sum(others));
        if (!post.ok) { await releaseLedger(); return json({ error: post.reason }, 403); }
      }
    }

    const account = privateKeyToAccount((pk.startsWith("0x") ? pk : `0x${pk}`) as `0x${string}`);
    const walletClient = createWalletClient({ account, chain: base, transport: http(rpc) });
    const cidBytes32 = chargeIdToBytes32(charge.id);
    const sourceEnum = source === "vendor" ? 0 : 1;

    let txHash: `0x${string}`;
    try {
      txHash = await walletClient.writeContract({
        address: VENDOR_REDEMPTION_V2 as `0x${string}`,
        abi: REDEMPTION_ABI, functionName: "refund", args: [cidBytes32, sourceEnum],
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== "success") {
        await releaseLedger();
        return json({ error: "Tx reverted", tx_hash: txHash }, 500);
      }
    } catch (e) {
      // Nothing left the pool: give the allowance back.
      await releaseLedger();
      throw e;
    }

    await supabase.from("vendor_charges").update({
      status: "refunded",
      refunded_at: new Date().toISOString(),
      refund_tx_hash: txHash,
      refund_source: source,
      refund_reason: reason,
    }).eq("id", chargeId);

    if (ledgerId) {
      await supabase.from("refund_pool_ledger").update({ tx_hash: txHash }).eq("id", ledgerId);
    }

    return json({ ok: true, tx_hash: txHash });
  } catch (e) {
    console.error("vendor-redeem-refund error", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
