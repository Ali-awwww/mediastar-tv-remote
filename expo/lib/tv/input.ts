/** Arabic and Persian keyboards type their own digits; the TV and the network want 0-9. */
function westernDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15));
}

/** An address as people type it ("١٩٢،١٦٨،١،٥", "192 168 1 5"), or null when it is not one. */
export function parseAddress(value: string): string | null {
  const parts = westernDigits(value.trim()).split(/[.,،٫\s]+/);
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) < 256)) return null;
  return parts.map(Number).join(".");
}

/** The characters of a pairing code, whatever else was typed or pasted with them. */
export function cleanCode(value: string): string {
  return westernDigits(value)
    .toUpperCase()
    .replace(/[^0-9A-F]/g, "")
    .slice(0, 6);
}
