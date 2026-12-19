// main 侧通用 SHA1/哈希辅助（仅 main 使用 node:crypto）
import crypto from 'node:crypto';
import { makeDocKey as makeDocKeyShared, type HashHex } from '../../shared/docKey';

export const hashHex: HashHex = (input: string) => crypto.createHash('sha1').update(input, 'utf8').digest('hex');

export function makeDocKey(rootPath: string, relPath: string): string {
  return makeDocKeyShared(rootPath, relPath, hashHex);
}

export function sha1Hex(input: string | Buffer): string {
  return crypto.createHash('sha1').update(input).digest('hex');
}
