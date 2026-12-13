const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const BASE = BigInt(ALPHABET.length);
const ID_OFFSET = 1_000_000n;

export function encodeBase62(id: bigint): string {
  let num = id + ID_OFFSET;
  if (num === 0n) return ALPHABET[0];

  let result = '';
  while (num > 0n) {
    result = ALPHABET[Number(num % BASE)] + result;
    num /= BASE;
  }
  return result;
}