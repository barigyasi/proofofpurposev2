// Limits on refunds a vendor may draw from the shared refund pool.
// Admins are not limited. Pure module: also imported by the app and its tests.

export interface PoolRefundLimits {
  /** Largest single refund a vendor may take from the pool, in USDC. */
  perRefundUsdc: number;
  /** Most one vendor may take from the pool inside the rolling window, in USDC. */
  perVendorWindowUsdc: number;
  /** Length of the rolling window, in days. */
  windowDays: number;
}

export const POOL_REFUND_LIMITS: PoolRefundLimits = {
  perRefundUsdc: 50,
  perVendorWindowUsdc: 200,
  windowDays: 30,
};

export type PoolRefundDecision = { ok: true } | { ok: false; reason: string };

const usd = (n: number) => `$${n.toFixed(2)}`;

/** Amount the vendor may still take from the pool in the current window. */
export function poolRefundRemaining(
  usedInWindowUsdc: number,
  limits: PoolRefundLimits = POOL_REFUND_LIMITS,
): number {
  return Math.max(0, Math.round((limits.perVendorWindowUsdc - usedInWindowUsdc) * 100) / 100);
}

/**
 * Decides whether a vendor may refund `amountUsdc` from the pool.
 * `usedInWindowUsdc` is what the vendor already took in the window, excluding this refund.
 */
export function checkPoolRefund(
  amountUsdc: number,
  usedInWindowUsdc: number,
  limits: PoolRefundLimits = POOL_REFUND_LIMITS,
): PoolRefundDecision {
  if (!Number.isFinite(amountUsdc) || amountUsdc <= 0) {
    return { ok: false, reason: "This sale has no payout amount to refund from the pool" };
  }
  if (amountUsdc > limits.perRefundUsdc) {
    return {
      ok: false,
      reason: `Pool refunds are limited to ${usd(limits.perRefundUsdc)} each. Refund from your wallet or ask an admin.`,
    };
  }
  const remaining = poolRefundRemaining(usedInWindowUsdc, limits);
  if (amountUsdc > remaining) {
    return {
      ok: false,
      reason: `You have ${usd(remaining)} of your ${usd(limits.perVendorWindowUsdc)} pool allowance left for these ${limits.windowDays} days. Refund from your wallet or ask an admin.`,
    };
  }
  return { ok: true };
}
