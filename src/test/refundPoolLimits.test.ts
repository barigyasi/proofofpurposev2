import { describe, expect, it } from "vitest";
import {
  checkPoolRefund,
  poolRefundRemaining,
} from "../../supabase/functions/_shared/refundPoolLimits";

const limits = { perRefundUsdc: 50, perVendorWindowUsdc: 200, windowDays: 30 };

describe("vendor refunds from the shared pool", () => {
  it("allows a refund up to the per-refund limit and refuses one above it", () => {
    expect(checkPoolRefund(50, 0, limits).ok).toBe(true);
    expect(checkPoolRefund(50.01, 0, limits).ok).toBe(false);
  });

  it("refuses a refund that would take the vendor past the 30-day allowance", () => {
    expect(checkPoolRefund(40, 160, limits).ok).toBe(true);
    expect(checkPoolRefund(40, 160.01, limits).ok).toBe(false);
    expect(poolRefundRemaining(160, limits)).toBe(40);
    expect(poolRefundRemaining(250, limits)).toBe(0);
  });

  it("refuses a sale with no payout amount", () => {
    expect(checkPoolRefund(0, 0, limits).ok).toBe(false);
    expect(checkPoolRefund(Number.NaN, 0, limits).ok).toBe(false);
  });
});
