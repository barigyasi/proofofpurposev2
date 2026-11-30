import { describe, it, expect } from "vitest";
import {
  adminWallets,
  allWallets,
  baseChain,
  isWalletConnectChainChangeError,
  supportedChains,
} from "@/lib/thirdweb";

describe("WalletConnect chain-change guard & Base config", () => {
  it("matches the WalletConnect UniversalProvider getDefaultChain TypeError", () => {
    const err = new TypeError(
      "Cannot read properties of undefined (reading 'getDefaultChain')",
    );
    expect(isWalletConnectChainChangeError(err)).toBe(true);
    expect(
      isWalletConnectChainChangeError(
        "can't access property \"getDefaultChain\", this.getProvider(...) is undefined",
      ),
    ).toBe(true);
  });

  it("does not swallow unrelated errors", () => {
    expect(
      isWalletConnectChainChangeError(
        new TypeError("Cannot read properties of undefined (reading 'address')"),
      ),
    ).toBe(false);
    expect(isWalletConnectChainChangeError(new Error("Nonce missing or expired"))).toBe(false);
    expect(isWalletConnectChainChangeError(null)).toBe(false);
    expect(isWalletConnectChainChangeError(undefined)).toBe(false);
  });

  it("configures Base (8453) and includes all member and admin wallets for AutoConnect", () => {
    expect(baseChain.id).toBe(8453);
    expect(supportedChains.map((c) => c.id)).toEqual([8453]);
    const adminIds = adminWallets.map((w) => w.id);
    expect(adminIds).toEqual(["io.metamask", "com.coinbase.wallet", "walletConnect"]);
    expect(allWallets.map((w) => w.id)).toContain("inApp");
    for (const id of adminIds) {
      expect(allWallets.map((w) => w.id)).toContain(id);
    }
  });
});