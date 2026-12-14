import type { Role } from "@aero/shared";
import argon2 from "argon2";
import { and, eq, gt, isNull, lt } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { sessions, users } from "../../db/schema.js";
import { randomToken, sha256 } from "../../lib/crypto.js";

export interface AuthUser {
  id: string;
  companyId: string | null;
  role: Role;
  name: string;
  email: string;
}

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

/** Verified against when the e-mail is unknown, so both paths cost the same. */
const DUMMY_HASH = await hashPassword("not-a-real-password");

export function createAuthService(db: Db, sessionTtlHours: number) {
  return {
    /** Returns a session token, or null when the credentials are wrong. */
    async login(
      email: string,
      password: string,
    ): Promise<{ token: string; user: AuthUser } | null> {
      const user = await db.asSystem(async (tx) => {
        const [row] = await tx
          .select()
          .from(users)
          .where(and(eq(users.email, email), isNull(users.disabledAt)))
          .limit(1);
        return row;
      });
      const ok = await argon2.verify(user?.passwordHash ?? DUMMY_HASH, password);
      if (!user || !ok) return null;

      const token = randomToken();
      const expiresAt = new Date(Date.now() + sessionTtlHours * 3_600_000);
      await db.asSystem((tx) =>
        tx.insert(sessions).values({ tokenHash: sha256(token), userId: user.id, expiresAt }),
      );
      return { token, user: toAuthUser(user) };
    },

    async resolve(token: string): Promise<AuthUser | null> {
      const row = await db.asSystem(async (tx) => {
        const [r] = await tx
          .select({ user: users })
          .from(sessions)
          .innerJoin(users, eq(users.id, sessions.userId))
          .where(
            and(
              eq(sessions.tokenHash, sha256(token)),
              gt(sessions.expiresAt, new Date()),
              isNull(users.disabledAt),
            ),
          )
          .limit(1);
        return r;
      });
      return row ? toAuthUser(row.user) : null;
    },

    async logout(token: string): Promise<void> {
      await db.asSystem((tx) => tx.delete(sessions).where(eq(sessions.tokenHash, sha256(token))));
    },

    async purgeExpired(): Promise<void> {
      await db.asSystem((tx) => tx.delete(sessions).where(lt(sessions.expiresAt, new Date())));
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;

function toAuthUser(u: typeof users.$inferSelect): AuthUser {
  return { id: u.id, companyId: u.companyId, role: u.role, name: u.name, email: u.email };
}
