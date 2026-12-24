// Codes for new households. A code is the key to the household, so it must be hard to
// guess: a friendly word plus six random characters gives nearly nine billion codes.
// No 0/O, 1/I/L or U/V lookalikes, so it survives being read out across a room.
const WORDS = ['MAPLE', 'CEDAR', 'COZY', 'AMBER', 'PINE', 'VELVET', 'SOLAR', 'HEARTH', 'CINEMA', 'WILLOW', 'POPCORN', 'LANTERN'];
const CHARS = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const RANDOM_LENGTH = 6;

// Unbiased pick from crypto randomness (Math.random is predictable).
function pick(n) {
  const limit = 256 - (256 % n);
  const byte = new Uint8Array(1);
  do { globalThis.crypto.getRandomValues(byte); } while (byte[0] >= limit);
  return byte[0] % n;
}

export function makeHouseholdCode() {
  let tail = '';
  for (let i = 0; i < RANDOM_LENGTH; i++) tail += CHARS[pick(CHARS.length)];
  return WORDS[pick(WORDS.length)] + tail;
}
