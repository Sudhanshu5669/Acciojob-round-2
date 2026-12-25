import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Encryption, signing and hashing, each with its own key derived from APP_SECRET. */
export class Secrets {
  constructor(private readonly appSecret: string) {
    if (appSecret.length < 16) throw new Error("APP_SECRET must be at least 16 characters");
  }

  encrypt(text: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key("encrypt"), iv);
    const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
  }

  decrypt(encrypted: string): string {
    const bytes = Buffer.from(encrypted, "base64");
    const decipher = createDecipheriv("aes-256-gcm", this.key("encrypt"), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  }

  /** Lets us match a phone number or key without storing it. */
  hash(purpose: string, value: string): string {
    return createHmac("sha256", this.key(purpose)).update(value).digest("hex").slice(0, 32);
  }

  /** "value.signature", which can't be changed without the secret. */
  sign(value: string): string {
    return `${value}.${this.hash("sign", value)}`;
  }

  verify(signed: string): string | null {
    const dot = signed.lastIndexOf(".");
    if (dot < 0) return null;
    const value = signed.slice(0, dot);
    return sameText(signed, this.sign(value)) ? value : null;
  }

  private key(purpose: string): Buffer {
    return createHash("sha256").update(`${purpose}:${this.appSecret}`).digest();
  }
}

/** Compares without revealing, through timing, how much matched. */
export function sameText(a: string, b: string): boolean {
  const [left, right] = [a, b].map((text) => createHash("sha256").update(text).digest());
  return timingSafeEqual(left!, right!);
}
