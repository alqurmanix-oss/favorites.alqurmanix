/**
 * AQX Guest Vault adapter for the pinned @scure/bip39 release.
 * Install exactly with: npm install
 */
import { entropyToMnemonic, mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

export const bip39Adapter = Object.freeze({
  entropyToMnemonic: (entropy) => entropyToMnemonic(entropy, wordlist),
  mnemonicToEntropy: (phrase) => mnemonicToEntropy(phrase, wordlist)
});
