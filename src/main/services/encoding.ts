// 文档编码容错解码：BOM → 严格 UTF-8 → UTF-16LE 启发式 → GB18030 → UTF-8 非严格兜底
export interface DecodeResult {
  text: string;
  encoding: string;
  fallback: boolean;
}

export function decodeBuffer(buf: Buffer): DecodeResult {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(buf.subarray(3)), encoding: 'utf-8', fallback: false };
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    try {
      return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf-16le', fallback: false };
    } catch {
      // fallthrough
    }
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    try {
      return { text: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'utf-16be', fallback: false };
    } catch {
      // fallthrough
    }
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return { text, encoding: 'utf-8', fallback: false };
  } catch {
    // 非合法 UTF-8
  }
  // UTF-16LE（无 BOM）启发式：大量 NUL 字节
  const sampleLen = Math.min(buf.length, 4096);
  let nulls = 0;
  for (let i = 0; i < sampleLen; i++) if (buf[i] === 0) nulls++;
  if (sampleLen > 8 && nulls / sampleLen > 0.25) {
    try {
      const text = new TextDecoder('utf-16le', { fatal: true }).decode(buf);
      return { text, encoding: 'utf-16le', fallback: false };
    } catch {
      // fallthrough
    }
  }
  try {
    const text = new TextDecoder('gb18030', { fatal: true }).decode(buf);
    return { text, encoding: 'gb18030', fallback: true };
  } catch {
    // fallthrough
  }
  return { text: new TextDecoder('utf-8').decode(buf), encoding: 'utf-8', fallback: true };
}
