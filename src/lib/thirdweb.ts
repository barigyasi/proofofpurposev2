import { createThirdwebClient } from "thirdweb";
import { base } from "thirdweb/chains";
import { inAppWallet, createWallet } from "thirdweb/wallets";

// Public client ID — safe to ship in the bundle.
const THIRDWEB_CLIENT_ID =
  import.meta.env["VITE_THIRDWEB_CLIENT_ID"] ?? "0f6689ee21b2280f8ec05ad7986716e2";

const WALLETCONNECT_PROJECT_ID = import.meta.env["VITE_WALLETCONNECT_PROJECT_ID"] as
  | string
  | undefined;

export const thirdwebClient = createThirdwebClient({
  clientId: THIRDWEB_CLIENT_ID,
});

export const baseChain = base;
export const supportedChains = [base];

export const appMetadata = {
  name: "Proof of Purpose",
  url: typeof window !== "undefined" ? window.location.origin : "https://popmgm.org",
  description: "Community-powered impact bounties on Base.",
};

export const walletConnectConfig = WALLETCONNECT_PROJECT_ID
  ? { projectId: WALLETCONNECT_PROJECT_ID }
  : undefined;

// Smart accounts on Base, sponsored gas
export const accountAbstraction = {
  chain: base,
  sponsorGas: true,
} as const;

// Default sign-in for champions / catalysts / donors / vendors.
// Wrapped in smart account → sponsored gas, no wallet UI ever shown.
export const wallets = [
  inAppWallet({
    auth: { options: ["email", "google", "apple", "passkey"] },
    smartAccount: accountAbstraction,
  }),
];

// Admin sign-in: external EOA wallets only (no smart-account wrapper) so the
// connected address matches BountyManager.owner() / approvedAdmins.
export const adminWallets = [
  createWallet("io.metamask"),
  createWallet("com.coinbase.wallet", {
    chains: supportedChains,
    appMetadata,
  }),
  createWallet("walletConnect"),
];

// Combined wallet list for root AutoConnect so both member smart wallets and admin EOAs restore on Base.
export const allWallets = [...wallets, ...adminWallets];

/**
 * Detects the known @walletconnect/universal-provider unhandled rejection thrown
 * in UniversalProvider.onChainChanged when a relay chainChanged event arrives
 * before an eip155 RPC provider is initialized (e.g. stale or partial sessions).
 */
export function isWalletConnectChainChangeError(reason: unknown): boolean {
  if (!reason) return false;
  const message =
    typeof reason === "string"
      ? reason
      : reason instanceof Error
        ? reason.message
        : typeof reason === "object" &&
            "message" in reason &&
            typeof (reason as { message?: unknown }).message === "string"
          ? (reason as { message: string }).message
          : "";
  return message.includes("getDefaultChain");
}
