import { useEffect, useState } from "react";
import { useActiveAccount } from "thirdweb/react";
import {
  getContract,
  prepareContractCall,
  sendTransaction,
  waitForReceipt,
} from "thirdweb";
import { toast } from "sonner";
import { thirdwebClient, baseChain } from "@/lib/thirdweb";
import { CONTRACTS, USDC_DECIMALS } from "@/config/contracts";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { membershipDataUri, monthLabel, currentMonthKey } from "@/lib/membershipArt";
import { MembershipsStrip } from "@/components/membership/MembershipsStrip";
import { VotingPowerCard } from "@/components/governance/VotingPowerCard";
import { Seo } from "@/components/Seo";

function toUsdc(amount: string): bigint {
  const [w, f = ""] = amount.split(".");
  const frac = (f + "0".repeat(USDC_DECIMALS)).slice(0, USDC_DECIMALS);
  return BigInt(w || "0") * 10n ** BigInt(USDC_DECIMALS) + BigInt(frac || "0");
}

export default function Donate() {
  const account = useActiveAccount();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [hash, setHash] = useState<string | null>(null);
  const [activeEdition, setActiveEdition] = useState<{ name: string; description: string | null; image_url: string } | null>(null);

  useEffect(() => {
    supabase
      .from("membership_editions")
      .select("name, description, image_url")
      .eq("active", true)
      .maybeSingle()
      .then(({ data }) => setActiveEdition(data));
  }, []);

  async function donate() {
    if (!account) return toast.error("Connect wallet first");
    if (!amount) return toast.error("Enter amount");
    setBusy(true);
    try {
      const usdc = getContract({
        client: thirdwebClient,
        chain: baseChain,
        address: CONTRACTS.USDC_BASE,
      });
      const tx = prepareContractCall({
        contract: usdc,
        method: "function transfer(address to, uint256 amount) returns (bool)",
        params: [CONTRACTS.DONATION_SPLIT as `0x${string}`, toUsdc(amount)],
      });
      const { transactionHash } = await sendTransaction({ transaction: tx, account });
      await waitForReceipt({ client: thirdwebClient, chain: baseChain, transactionHash });
      setHash(transactionHash);

      const donationId = crypto.randomUUID();
      const { error: insErr } = await supabase.from("donations").insert({
        id: donationId,
        donor_wallet: account.address,
        source: "direct",
        amount_usdc: Number(amount),
        tx_hash: transactionHash,
      });
      if (insErr) {
        toast.error(`On-chain donation succeeded, but recording failed: ${insErr.message}`);
      } else {
        toast.success("Thank you! Donation recorded.");
      }

      // The backend confirms the payment on-chain, then unlocks the membership.
      const eligible = Number(amount) >= 5;
      supabase.functions.invoke("mint-monthly-membership", {
        body: { donation_id: donationId, tx_hash: transactionHash },
      }).then(({ data, error }) => {
        if (!error && eligible && !data?.skipped) toast.success("Monthly membership unlocked ✓");
      });
      setAmount("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <Seo
        title="Donate — Proof of Purpose"
        description="Fund the mission in USDC on Base. No account needed — just connect and give. Every donation is verifiable on-chain with permanent receipts."
        path="/donate"
      />
      <div className="border-b-2 border-foreground pb-6">
        <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
          // fund the mission · base usdc
        </p>
        <h1 className="mt-2 font-display text-5xl">DONATE</h1>
        <p className="mt-3 max-w-prose text-sm text-muted-foreground">
          Funds go directly on-chain to the donation split contract. No account
          needed — just connect and give.
        </p>
      </div>
      {!account && (
        <div className="brutal mt-6 p-4 text-sm">
          <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
            // step 1 of 2
          </p>
          <p className="mt-2">
            Connect with email, Google, Apple, or passkey to send your donation. No
            sign-up form. Gas is on us.
          </p>
          <a
            href="/login"
            className="brutal-primary brutal-hover mt-3 inline-block px-4 py-2 font-display text-sm"
          >
            CONNECT →
          </a>
        </div>
      )}
      <div className="brutal mt-6 flex items-center gap-4 p-4">
        <img
          src={activeEdition?.image_url ?? membershipDataUri(account?.address ?? "0x0000000000000000000000000000000000000000", currentMonthKey(), 96)}
          alt={activeEdition?.name ?? "this month's membership"}
          className="h-24 w-24 shrink-0 object-cover"
        />
        <div>
          <p className="font-mono text-[10px] uppercase tracking-widest text-primary">
            // {activeEdition?.name ?? `${monthLabel(currentMonthKey())} membership`}
          </p>
          <p className="mt-1 font-display text-lg leading-tight">
            {activeEdition?.description ?? "Donate $5 or more this month and this NFT auto-mints to you."}
          </p>
          <p className="mt-1 font-mono text-[10px] text-muted-foreground">
            Soulbound. 1 active membership = 1 vote.
          </p>
        </div>
      </div>
      <div className="brutal mt-8 p-6">
        <Label>Amount (USDC)</Label>
        <Input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
          placeholder="50"
          className="mt-2 text-2xl"
        />
        <Button
          onClick={donate}
          disabled={busy || !account}
          className="brutal-primary brutal-hover mt-4 w-full font-display text-lg"
        >
          {busy ? "SENDING…" : account ? "DONATE NOW" : "CONNECT TO DONATE"}
        </Button>
        {hash && (
          <a
            href={`https://basescan.org/tx/${hash}`}
            target="_blank" rel="noreferrer"
            className="mt-3 block break-all text-center font-mono text-[10px] text-primary underline"
          >
            view tx ↗
          </a>
        )}
        <p className="mt-4 break-all text-center font-mono text-[10px] text-muted-foreground">
          → {CONTRACTS.DONATION_SPLIT}
        </p>
      </div>
      {hash && account && (
        <div className="mt-6 space-y-2">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            // unlock your vote
          </p>
          <VotingPowerCard showGovernanceCta />
        </div>
      )}
      <MembershipsStrip wallet={account?.address} />
    </main>
  );
}
