import { constants } from "node:fs";
import { open } from "node:fs/promises";

/** Bound reads even when a file grows, or a named pipe is substituted for it. */
export async function readRegularFile(filename: string, maxBytes: number, noFollow = false): Promise<Buffer> {
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (noFollow ? (constants.O_NOFOLLOW ?? 0) : 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error("Expected a regular file within the size limit.");
    const chunks: Buffer[] = [];
    let total = 0;
    while (total <= maxBytes) {
      const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, maxBytes + 1 - total));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (!bytesRead) return Buffer.concat(chunks, total);
      chunks.push(chunk.subarray(0, bytesRead));
      total += bytesRead;
    }
    throw new Error("File exceeds the size limit.");
  } finally {
    await handle.close();
  }
}
