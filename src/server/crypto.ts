import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
const scrypt = promisify(scryptCb) as (p: string, s: Buffer, n: number) => Promise<Buffer>;

export const sha256 = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");
export async function hashSecret(secret: string) {
  const salt = randomBytes(16);
  return `${salt.toString("base64")}.${(await scrypt(secret, salt, 32)).toString("base64")}`;
}
export async function verifySecret(secret: string, stored: string | null) {
  const [salt, hash] = (stored ?? "AAAA.AAAA").split(".");
  const want = Buffer.from(hash, "base64");
  const got = await scrypt(secret, Buffer.from(salt, "base64"), 32);
  return want.length === got.length && timingSafeEqual(want, got);
}
