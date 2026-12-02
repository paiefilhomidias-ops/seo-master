import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Criptografia dos tokens OAuth em repouso (AES-256-GCM, chave de 32 bytes
 * em base64 na variável TOKEN_ENCRYPTION_KEY). Formato: v1.<iv>.<tag>.<dados>.
 */
export class TokenCipher {
  private readonly key: Buffer;
  constructor(keyB64: string) {
    const key = Buffer.from(keyB64, "base64");
    if (key.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY deve ter 32 bytes em base64 (gere com: openssl rand -base64 32).");
    this.key = key;
  }
  static valid(keyB64: string | undefined) {
    return Boolean(keyB64) && Buffer.from(keyB64!, "base64").length === 32;
  }
  encrypt(plain: string) {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
  }
  decrypt(enc: string) {
    const [v, iv, tag, data] = enc.split(".");
    if (v !== "v1" || !iv || !tag || !data) throw new Error("Token criptografado em formato inválido.");
    const d = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  }
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
/** PKCE (RFC 7636): verificador aleatório e desafio S256. */
export function pkce() {
  const verifier = randomToken(48);
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}
