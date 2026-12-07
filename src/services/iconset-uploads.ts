import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const fileHash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

// uploads.json: which GIF (by content hash) has which yoto:#id, so an unchanged GIF is never uploaded twice.
export function loadUploads(iconDir: string): Record<string, string> {
  const path = join(iconDir, 'uploads.json');
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf-8')) as Record<string, string>) : {};
}

// Saved after each upload, so a run that fails halfway keeps the ones already made.
export function recordUpload(iconDir: string, hash: string, ref: string): void {
  const uploads = { ...loadUploads(iconDir), [hash]: ref };
  writeFileSync(join(iconDir, 'uploads.json'), `${JSON.stringify(uploads, null, 2)}\n`);
}
