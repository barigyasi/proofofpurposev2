// Tiny CSV export helper used by admin pages.

export function toCsv<T extends Record<string, unknown>>(rows: T[], headers: (keyof T & string)[]): string {
  const esc = (v: unknown) => {
    let s = v == null ? "" : String(v);
    // Spreadsheet apps run cells that start with = + - @ (or tab / return) as
    // formulas. Prefix them so submitted text always opens as plain text.
    if (/^\s*[=+\-@]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = rows.map((r) => headers.map((h) => esc(r[h])).join(","));
  return [headers.join(","), ...body].join("\n");
}

export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function todayStamp(): string {
  return new Date().toISOString().slice(0, 10);
}
