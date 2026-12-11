// Scrambles an audio file so the site never serves it as a plain, playable audio file.
// OpenTracks (formerly DOVA-SYNDROME) does not allow tracks to be placed where visitors
// can easily open or copy them as audio files, and recommends conversion or encryption.
// music.js reverses this in the browser and plays the result through Web Audio.
//
// Usage: node tools/scramble-audio.mjs input.m4a assets/audio/bgm.bin
// The same function unscrambles, so running it on a .bin gives back the original.

import { readFileSync, writeFileSync } from 'node:fs';

export function scramble(bytes) {
  const out = new Uint8Array(bytes.length);
  let s = 0x2f6b9d1 >>> 0; // must match SEED in music.js
  for (let i = 0; i < bytes.length; i++) {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    out[i] = bytes[i] ^ (s & 255);
  }
  return out;
}

const [, , input, output] = process.argv;
if (input && output) {
  writeFileSync(output, scramble(readFileSync(input)));
  console.log(`wrote ${output}`);
}
