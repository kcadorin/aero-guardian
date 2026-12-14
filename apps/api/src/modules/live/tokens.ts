import { signToken, verifyToken } from "../../lib/crypto.js";

export type MediaAction = "publish" | "read";

interface MediaClaims {
  /** Media-server path the token is valid for. */
  p: string;
  a: MediaAction;
  /** Viewer user id, for audit. Absent on publish tokens. */
  u?: string;
  exp: number;
}

/**
 * Tokens the media server sends back to us for validation. They are stateless
 * so an API restart never invalidates a running ronda's publisher.
 */
export function createMediaTokens(keyHex: string) {
  return {
    issue(path: string, action: MediaAction, ttlSeconds: number, userId?: string): string {
      const claims: MediaClaims = {
        p: path,
        a: action,
        exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      };
      if (userId) claims.u = userId;
      return signToken(keyHex, claims as unknown as Record<string, unknown>);
    },

    check(token: string, path: string, action: MediaAction): boolean {
      const claims = verifyToken<MediaClaims>(keyHex, token);
      return claims !== null && claims.p === path && claims.a === action;
    },
  };
}

export type MediaTokens = ReturnType<typeof createMediaTokens>;
