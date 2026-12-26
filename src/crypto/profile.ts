/**
 * Read-only Nostr profile/payment-metadata lookup for NIP-07 players.
 *
 * Fetches:
 *   - kind:0     display_name / name / picture (player name prefill)
 *   - kind:10133 payto:scruple L1 address (payout melt prefill)
 *   - kind:10022 Scruple eCash zap info (pubkey + mint list)
 *
 * Runs server-side so browser CSP `connect-src 'self'` remains intact, and
 * explicitly closes every WebSocket on EOSE, error, timeout, or teardown.
 */

import { isValidScrupleAddress, type ScrupleNetwork } from "../config.ts";
import type { NostrEvent } from "./nostr.ts";

export const DEFAULT_PROFILE_RELAYS = [
  "wss://purplepag.es",
  "wss://relay.primal.net",
  "wss://relay.damus.io",
  "wss://nos.lol",
] as const;

export const SCRUPLE_NSITE_URL =
  "https://5tzjs3qjjoky652oxnnxehn80ix4tj1s20y8ocjxaosu7pyt3aa3web.nsite.scuba323.com/";

export interface NostrProfileMint {
  federationId: string;
  url: string;
}

export interface NostrProfileInfo {
  pubkey: string;
  displayName: string | null;
  displayNameSource: "kind:0" | null;
  picture: string | null;
  l1Address: string | null;
  l1Source: "kind:10133" | null;
  scrupleZapPubkey: string | null;
  mints: NostrProfileMint[];
  checkedRelays: string[];
  nsiteUrl: string;
}

function newestByKind(events: readonly NostrEvent[], kind: number): NostrEvent | null {
  let best: NostrEvent | null = null;
  for (const ev of events) {
    if (ev.kind !== kind) continue;
    if (!best || ev.created_at > best.created_at) {
      best = ev;
    }
  }
  return best;
}

/**
 * Pure parser turning raw kind:0 / kind:10133 / kind:10022 events into a clean
 * player profile summary with explicit source attribution.
 */
export function parseProfileEvents(
  pubkey: string,
  events: readonly NostrEvent[],
  network: ScrupleNetwork,
): Omit<NostrProfileInfo, "checkedRelays"> {
  const k0 = newestByKind(events, 0);
  let displayName: string | null = null;
  let displayNameSource: "kind:0" | null = null;
  let picture: string | null = null;
  if (k0) {
    try {
      const meta = JSON.parse(k0.content) as Record<string, unknown>;
      const rawName =
        (typeof meta.display_name === "string" && meta.display_name.trim()) ||
        (typeof meta.displayName === "string" && meta.displayName.trim()) ||
        (typeof meta.name === "string" && meta.name.trim()) ||
        "";
      if (rawName) {
        displayName = rawName.slice(0, 24);
        displayNameSource = "kind:0";
      }
      if (typeof meta.picture === "string" && /^https?:\/\//i.test(meta.picture.trim())) {
        picture = meta.picture.trim();
      }
    } catch {
      // Ignore malformed kind:0 JSON
    }
  }

  const k10133 = newestByKind(events, 10133);
  let l1Address: string | null = null;
  let l1Source: "kind:10133" | null = null;
  if (k10133 && Array.isArray(k10133.tags)) {
    for (const tag of k10133.tags) {
      if (
        Array.isArray(tag) &&
        tag[0] === "payto" &&
        typeof tag[1] === "string" &&
        tag[1].toLowerCase() === "scruple" &&
        typeof tag[2] === "string"
      ) {
        const candidate = tag[2].trim();
        if (isValidScrupleAddress(candidate, network)) {
          l1Address = candidate;
          l1Source = "kind:10133";
          break;
        }
      }
    }
  }

  const k10022 = newestByKind(events, 10022);
  let scrupleZapPubkey: string | null = null;
  const mints: NostrProfileMint[] = [];
  if (k10022 && Array.isArray(k10022.tags)) {
    for (const tag of k10022.tags) {
      if (!Array.isArray(tag)) continue;
      if (tag[0] === "pubkey" && typeof tag[1] === "string" && tag[1].trim() && !scrupleZapPubkey) {
        scrupleZapPubkey = tag[1].trim();
      } else if (tag[0] === "mint" && typeof tag[1] === "string" && typeof tag[2] === "string") {
        const fedId = tag[1].trim();
        const url = tag[2].trim();
        if (fedId && url) mints.push({ federationId: fedId, url });
      }
    }
  }

  return {
    pubkey,
    displayName,
    displayNameSource,
    picture,
    l1Address,
    l1Source,
    scrupleZapPubkey,
    mints,
    nsiteUrl: SCRUPLE_NSITE_URL,
  };
}

function querySingleRelay(
  relayUrl: string,
  pubkey: string,
  timeoutMs: number,
): Promise<NostrEvent[]> {
  return new Promise((resolve) => {
    const events: NostrEvent[] = [];
    const subId = "scrupoly_profile";
    let settled = false;
    let ws: WebSocket | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ws) {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(["CLOSE", subId]));
          }
          ws.close();
        } catch {
          // Ignore close errors
        }
      }
      resolve(events);
    };

    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();

    try {
      ws = new WebSocket(relayUrl);
    } catch {
      finish();
      return;
    }

    ws.addEventListener("open", () => {
      try {
        ws?.send(
          JSON.stringify([
            "REQ",
            subId,
            { kinds: [0, 10022, 10133], authors: [pubkey], limit: 10 },
          ]),
        );
      } catch {
        finish();
      }
    });

    ws.addEventListener("message", (msg) => {
      try {
        const raw = typeof msg.data === "string" ? msg.data : String(msg.data);
        const frame = JSON.parse(raw) as unknown[];
        if (!Array.isArray(frame)) return;
        if (frame[0] === "EVENT" && frame[1] === subId && frame[2] && typeof frame[2] === "object") {
          const ev = frame[2] as NostrEvent;
          if (ev.pubkey === pubkey) events.push(ev);
        } else if (frame[0] === "EOSE" && frame[1] === subId) {
          finish();
        }
      } catch {
        // Ignore malformed relay frames
      }
    });

    ws.addEventListener("error", finish);
    ws.addEventListener("close", finish);
  });
}

export async function fetchNostrProfile(
  pubkey: string,
  network: ScrupleNetwork,
  relays: readonly string[] = DEFAULT_PROFILE_RELAYS,
  timeoutMs = 3500,
): Promise<NostrProfileInfo> {
  if (!/^[0-9a-f]{64}$/i.test(pubkey)) {
    throw new Error("Invalid Nostr pubkey");
  }
  const normalized = pubkey.toLowerCase();
  const results = await Promise.all(
    relays.map((relay) => querySingleRelay(relay, normalized, timeoutMs)),
  );
  const allEvents = results.flat();
  const parsed = parseProfileEvents(normalized, allEvents, network);
  return {
    ...parsed,
    checkedRelays: [...relays],
  };
}
