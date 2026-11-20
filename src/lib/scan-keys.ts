// The pack's key ring (3.3, DECISION 3): the verify keys a scanner may trust come from the
// event pack, NOT from the build — the pack ships every signing_keys row (3.2's door), so a
// prepared phone verifies with what the organizer's server vouched for at download time.
//
// STATUS IS THE DOOR'S OWN VOCABULARY: `active` and `retired` keys verify (a retired key still
// signed real tickets; retiring rotates forward, it does not un-sign history). A `revoked` key
// is OUT of the ring — revoked means the pair may be compromised, and a token it signed cannot
// be told from a forgery, so it answers unknown_kid at the verifier and reads red: FORGED.
// That is the honest word, and it is what the door shipped the status for.
//
// A key row whose text will not decode as 32 base64url bytes is skipped: readEventPack vets
// the pack's SHAPE (a one-line word), not decodability, and one bad row must not break the
// keys that do parse — the scanner verifies with what it can read, never with a guess.

import { base64urlDecode } from "@/lib/encoding";
import { ED25519_KEY_LEN } from "@/lib/keys";
import type { EventPack } from "@/lib/event-pack";

/** The verify ring of a prepared pack: public keys by kid, active and retired only. */
export function packVerifyKeys(pack: EventPack): Map<number, Uint8Array> {
  const keys = new Map<number, Uint8Array>();
  for (const key of pack.keys) {
    if (key.status === "revoked") continue;
    const bytes = base64urlDecode(key.publicKey);
    if (bytes === null || bytes.length !== ED25519_KEY_LEN) continue;
    // First row of a kid wins; the door's kid is unique, so a repeat means a duplicated
    // download stitch — either row is the same key.
    if (!keys.has(key.kid)) keys.set(key.kid, bytes);
  }
  return keys;
}
