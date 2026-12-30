import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/csv";

describe("toCsv", () => {
  it("neutralizes cells that a spreadsheet would run as a formula", () => {
    const csv = toCsv(
      [{ name: "=HYPERLINK(\"http://evil\")", city: "+1", email: " @cmd", note: "-2+3" }],
      ["name", "city", "email", "note"],
    );
    const row = csv.split("\n")[1];
    expect(row).toBe(`"'=HYPERLINK(""http://evil"")",'+1,' @cmd,'-2+3`);
  });

  it("leaves ordinary text untouched", () => {
    const csv = toCsv([{ name: "Ada Lovelace", email: "ada@example.com" }], ["name", "email"]);
    expect(csv.split("\n")[1]).toBe("Ada Lovelace,ada@example.com");
  });
});
