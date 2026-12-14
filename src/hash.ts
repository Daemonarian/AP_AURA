function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function murmur3Lane32(input: string, seed: number): number {
  let h = seed >>> 0;
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;

  let i = 0;
  for (; i + 3 < input.length; i += 4) {
    let k =
      (input.charCodeAt(i) & 0xff) |
      ((input.charCodeAt(i + 1) & 0xff) << 8) |
      ((input.charCodeAt(i + 2) & 0xff) << 16) |
      ((input.charCodeAt(i + 3) & 0xff) << 24);

    k = Math.imul(k, c1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, c2);

    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
  }

  let tail = 0;
  const rem = input.length - i;
  if (rem === 3) tail ^= (input.charCodeAt(i + 2) & 0xff) << 16;
  if (rem >= 2) tail ^= (input.charCodeAt(i + 1) & 0xff) << 8;
  if (rem >= 1) {
    tail ^= input.charCodeAt(i) & 0xff;
    tail = Math.imul(tail, c1);
    tail = (tail << 15) | (tail >>> 17);
    tail = Math.imul(tail, c2);
    h ^= tail;
  }

  h ^= input.length;
  return fmix32(h);
}

/**
 * Hashes a string into a deterministic 64-bit unsigned integer (bigint).
 */
export function hash(input: string): bigint {
  const high = BigInt(murmur3Lane32(input, 0x243f6a88));
  const low = BigInt(murmur3Lane32(input, 0x85a308d3));
  return BigInt.asUintN(64, (high << 32n) | low);
}

/**
 * Formats a 64-bit bigint as a compact, fixed-length (11-char) base64url string
 * with no "=" padding or "/" characters, making it clean to use as a salt/prefix.
 */
export function formatHash(value: bigint): string {
  const u64 = BigInt.asUintN(64, value);
  const bytes = new Uint8Array(8);

  for (let i = 7; i >= 0; i--) {
    bytes[i] = Number((u64 >> BigInt((7 - i) * 8)) & 0xffn);
  }

  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }

  // Convert standard base64 to URL/prefix-safe base64url and strip trailing "="
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
