import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { toCsv } from "@/lib/csv";

describe("waitlist export", () => {
  it("opens formula-looking waitlist names and cities as plain text", () => {
    const csv = toCsv(
      [{ name: "=HYPERLINK(\"http://evil\")", city: "@SUM(A1)", email: "a@b.co", created_at: "2026-01-01" }],
      ["name", "city", "email", "created_at"],
    );
    const row = csv.split("\n")[1];
    expect(row.startsWith("\"'=HYPERLINK")).toBe(true);
    expect(row).toContain("'@SUM(A1)");
  });

  it("uses the shared safe export helper on the waitlist page", () => {
    const src = readFileSync("src/pages/AdminWaitlist.tsx", "utf8");
    expect(src).toContain("toCsv(");
    expect(src).not.toContain("new Blob(");
  });
});
