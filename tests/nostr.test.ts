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
import { parseProfileEvents, SCRUPLE_NSITE_URL } from "../src/crypto/profile.ts";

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

test("parseProfileEvents extracts newest kind:0, kind:10133 payto:scruple, and kind:10022 zap info", () => {
  const { sk, pk } = makeKeyPair();
  const oldK0 = signNostrEvent(
    { kind: 0, created_at: 100, tags: [], content: JSON.stringify({ name: "OldName" }) },
    sk,
  );
  const newK0 = signNostrEvent(
    {
      kind: 0,
      created_at: 200,
      tags: [],
      content: JSON.stringify({ display_name: "Alice", picture: "https://example.com/a.png" }),
    },
    sk,
  );
  const k10133 = signNostrEvent(
    {
      kind: 10133,
      created_at: 250,
      tags: [
        ["payto", "bitcoin", "bc1qexample"],
        ["payto", "scruple", "xsl1zga6f6akus47tlmcp74h90x73us6n57x5x9sqnnclu0487dpr7keqsn03l2"],
      ],
      content: "",
    },
    sk,
  );
  const k10022 = signNostrEvent(
    {
      kind: 10022,
      created_at: 300,
      tags: [
        ["pubkey", "dc0bc249cb4bd6c5"],
        ["mint", "927995125a1100a2", "https://scruple.satoshirouter.com"],
      ],
      content: "",
    },
    sk,
  );

  const mainnet = parseProfileEvents(pk, [oldK0, newK0, k10133, k10022], "mainnet");
  assert.equal(mainnet.displayName, "Alice");
  assert.equal(mainnet.displayNameSource, "kind:0");
  assert.equal(mainnet.picture, "https://example.com/a.png");
  assert.equal(mainnet.l1Address, "xsl1zga6f6akus47tlmcp74h90x73us6n57x5x9sqnnclu0487dpr7keqsn03l2");
  assert.equal(mainnet.l1Source, "kind:10133");
  assert.equal(mainnet.scrupleZapPubkey, "dc0bc249cb4bd6c5");
  assert.deepEqual(mainnet.mints, [
    { federationId: "927995125a1100a2", url: "https://scruple.satoshirouter.com" },
  ]);
  assert.equal(mainnet.nsiteUrl, SCRUPLE_NSITE_URL);

  // Wrong-network address should not prefill on devnet
  const devnet = parseProfileEvents(pk, [newK0, k10133], "devnet");
  assert.equal(devnet.l1Address, null);
  assert.equal(devnet.l1Source, null);
});
