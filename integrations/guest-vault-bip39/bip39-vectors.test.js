import test from "node:test";
import assert from "node:assert/strict";
import { bip39Adapter } from "./aqx-bip39-adapter.js";

test("official BIP-39 English 256-bit zero-entropy vector", () => {
  const entropy = new Uint8Array(32);
  const phrase = bip39Adapter.entropyToMnemonic(entropy);
  const expected = [...Array(23).fill("abandon"), "art"].join(" ");
  assert.equal(phrase, expected);
  assert.deepEqual(bip39Adapter.mnemonicToEntropy(phrase), entropy);
});

test("rejects a 24-word phrase with an invalid checksum", () => {
  const invalid = [...Array(24).fill("abandon")].join(" ");
  assert.throws(() => bip39Adapter.mnemonicToEntropy(invalid));
});

test("round-trips deterministic 256-bit entropy", () => {
  const entropy = Uint8Array.from({length: 32}, (_, i) => (i * 37 + 11) & 255);
  const phrase = bip39Adapter.entropyToMnemonic(entropy);
  assert.equal(phrase.split(" ").length, 24);
  assert.deepEqual(bip39Adapter.mnemonicToEntropy(phrase), entropy);
});
