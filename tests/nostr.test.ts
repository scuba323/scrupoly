import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import {
  AUTH_EVENT_KIND,
  getPublicKey,
  schnorrVerify,
  signNostrEvent,
  verifyNostrEvent,
} from "../src/crypto/nostr.ts";

function makeKeyPair() {
  const sk = randomBytes(32).toString("hex");
  return { sk, pk: getPublicKey(sk) };
}

test("NIP-07 event signing and BIP-340 Schnorr verification succeed", () => {
  const { sk, pk } = makeKeyPair();
  const event = signNostrEvent(
    {
      kind: AUTH_EVENT_KIND,
      tags: [["challenge", "deadbeef"]],
      content: "Authenticate to Satsopoly",
    },
    sk,
  );
  assert.equal(event.pubkey, pk);
  assert.equal(verifyNostrEvent(event), true);
  assert.equal(schnorrVerify(event.id, pk, event.sig), true);
});

test("Tampered event content or signature is rejected", () => {
  const { sk } = makeKeyPair();
  const other = makeKeyPair();
  const event = signNostrEvent(
    {
      kind: AUTH_EVENT_KIND,
      tags: [["challenge", "abc123"]],
      content: "Authenticate to Satsopoly",
    },
    sk,
  );

  // Tamper content
  assert.equal(verifyNostrEvent({ ...event, content: "Tampered" }), false);

  // Swap pubkey
  assert.equal(verifyNostrEvent({ ...event, pubkey: other.pk }), false);

  // Flip last nibble of signature
  const badSig = event.sig.slice(0, -1) + (event.sig.endsWith("0") ? "1" : "0");
  assert.equal(verifyNostrEvent({ ...event, sig: badSig }), false);
});
