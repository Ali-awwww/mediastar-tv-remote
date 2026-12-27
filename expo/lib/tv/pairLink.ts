// The pairing link a person can actually tap: an https page on the showcase that opens
// this app. A custom-scheme link (mediastarremote://…) is dead text in WhatsApp and most
// chat apps, so the QR and every shared link carry the https form; the page hands the
// phone to the app scheme and falls back to install + code instructions.
export const PAIR_PAGE = "https://apps-showcase.pages.dev/pair";

export type PairLink = { host: string; port: number; code: string };

const HOST = /^(?:\d{1,3}\.){3}\d{1,3}$/;

/** The clickable https pairing link for a screen showing `code`. */
export function pairLink({ host, port, code }: PairLink): string {
  return `${PAIR_PAGE}?host=${encodeURIComponent(host)}&port=${port}&code=${encodeURIComponent(code)}`;
}

/** A pairing link in either form (https page or app scheme) as its parts, or null. */
export function parsePairLink(raw: string): PairLink | null {
  const match = /^(?:https:\/\/apps-showcase\.pages\.dev\/pair|mediastarremote:\/\/pair)\?([^#\s]+)$/i.exec(raw.trim());
  if (!match) return null;
  const params = new Map(
    match[1].split("&").map((part) => {
      const at = part.indexOf("=");
      return [part.slice(0, at), decodeURIComponent(part.slice(at + 1))] as const;
    }),
  );
  const host = params.get("host") ?? "";
  const code = params.get("code") ?? "";
  const port = Number(params.get("port")) || 17466;
  if (!HOST.test(host) || !/^\d{6}$/.test(code) || port < 1 || port > 65535) return null;
  return { host, port, code };
}
