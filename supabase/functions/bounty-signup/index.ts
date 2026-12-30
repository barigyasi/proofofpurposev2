import { createPublicClient, createWalletClient, http } from "https://esm.sh/viem@2.21.45";
import { privateKeyToAccount } from "https://esm.sh/viem@2.21.45/accounts";
import { base } from "https://esm.sh/viem@2.21.45/chains";
import { getCaller, isPrivileged, serviceClient } from "../_shared/auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const WALLET_RE = /^0x[a-fA-F0-9]{40}$/;
const BOUNTY_MANAGER = "0x0F2Cf105534657b954169CeD15f3294E19350a51" as const;

const ABI = [
  {
    inputs: [
      { name: "bountyId", type: "uint256" },
      { name: "participant", type: "address" },
    ],
    name: "addParticipant",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [{ name: "bountyId", type: "uint256" }],
    name: "getParticipants",
    outputs: [{ name: "", type: "address[]" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const { bountyId, walletAddress } = await req.json();
    if (
      typeof bountyId !== "number" ||
      !Number.isSafeInteger(bountyId) ||
      bountyId < 0 ||
      typeof walletAddress !== "string" ||
      !WALLET_RE.test(walletAddress)
    ) {
      return json({ error: "Invalid input" }, 400);
    }

    // A person may only add their own verified wallet; admins may add anyone.
    const caller = await getCaller(req);
    if (!caller) return json({ error: "Unauthorized" }, 401);
    if (!isPrivileged(caller) && caller.kind === "user" && caller.wallet !== walletAddress.toLowerCase()) {
      return json({ error: "Forbidden" }, 403);
    }

    // People can only be added to a bounty that is listed and open for
    // sign-ups, and that they asked to join. Admins may add to any bounty.
    if (!isPrivileged(caller)) {
      const db = serviceClient();
      const { data: bounty } = await db
        .from("bounties").select("id, status")
        .eq("on_chain_id", bountyId).maybeSingle();
      if (!bounty || bounty.status !== "open") {
        return json({ error: "This bounty is not open for sign-ups" }, 403);
      }
      const { data: signup } = await db
        .from("bounty_signups").select("id")
        .eq("bounty_id", bounty.id).ilike("wallet_address", walletAddress).maybeSingle();
      if (!signup) return json({ error: "Sign up for this bounty first" }, 403);
    }

    const pk = Deno.env.get("BOUNTY_ADMIN_PRIVATE_KEY");
    if (!pk) {
      return json(
        {
          error:
            "Self-signup not yet supported on the deployed BountyManager. An admin must add you, or wait for the redeploy that exposes signUpForBounty().",
        },
        501,
      );
    }

    const rpc = "https://mainnet.base.org";
    const publicClient = createPublicClient({ chain: base, transport: http(rpc) });

    // Defensive check: avoid duplicate signup (the on-chain tx would revert anyway)
    const participants = (await publicClient.readContract({
      address: BOUNTY_MANAGER,
      abi: ABI,
      functionName: "getParticipants",
      args: [BigInt(bountyId)],
    })) as readonly string[];
    const lower = walletAddress.toLowerCase();
    if (participants.some((p) => p.toLowerCase() === lower)) {
      return json({ error: "Already signed up" }, 400);
    }

    const account = privateKeyToAccount((pk.startsWith("0x") ? pk : `0x${pk}`) as `0x${string}`);
    const walletClient = createWalletClient({
      account,
      chain: base,
      transport: http(rpc),
    });
    const hash = await walletClient.writeContract({
      address: BOUNTY_MANAGER,
      abi: ABI,
      functionName: "addParticipant",
      args: [BigInt(bountyId), walletAddress as `0x${string}`],
    });

    return json({ ok: true, hash });
  } catch (e) {
    console.error("bounty-signup error", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
