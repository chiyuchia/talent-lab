import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';

// Snapshot: vscode-highlight-bad-chars, verified 2026-08-14, 92 unique code points.
const range = (start, end) => Array.from({ length: end - start }, (_, index) => start + index);
const bad = new Set([
  0x0082, 0x0084, 0x0085, 0x0088, 0x0091, 0x0092, 0x0093, 0x0094,
  0x0095, 0x0096, 0x0097, 0x0099, 0x00A0, 0x00A6, 0x00A8, 0x00AB,
  0x00B1, 0x00BB, 0x00BC, 0x00BD, 0x00BE, 0x00BF, 0x00AD, 0x00B8,
  0x01C0, 0x037E, 0x061C, 0x1680, 0x180E, ...range(0x2000, 0x200C),
  0x200D, 0x200E, 0x200F, 0x2013, 0x2014, 0x2028, ...range(0x202A, 0x202F),
  0x202F, 0x205F, ...range(0x2066, 0x206A), 0x2223, 0x3000, 0xFEFF, 0xFFFC,
  ...range(0, 9), 0x0B, 0x0C, ...range(0x0E, 0x20), 0x7F,
]);
const binary = new Set('.7z .avi .db .gif .gz .ico .jpeg .jpg .mov .mp3 .mp4 .otf .pdf .png .sqlite .sqlite3 .ttf .wav .webm .webp .woff .woff2 .zip'.split(' '));
const paths = process.argv.slice(2);
if (!paths.length) paths.push(...execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean));
let failed = false;
for (const path of new Set(paths)) {
  if (binary.has(extname(path).toLowerCase())) continue;
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)); } catch { continue; }
  let line = 1, column = 1;
  for (const char of text) {
    const code = char.codePointAt(0);
    if (bad.has(code)) {
      console.error(`${path}:${line}:${column}: Bad char U+${code.toString(16).toUpperCase().padStart(4, '0')}`);
      failed = true;
    }
    if (char === '\n') { line++; column = 1; } else column++;
  }
}
process.exitCode = failed ? 1 : 0;
