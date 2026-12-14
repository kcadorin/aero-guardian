import { loginSchema, type Role } from "@aero/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../../config.js";
import { forbidden, HttpError, unauthorized } from "../../lib/errors.js";
import type { AuthService, AuthUser } from "./service.js";

export const SESSION_COOKIE = "ag_session";

declare module "fastify" {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

/** preHandler that requires a session, optionally restricted to some roles. */
export function requireAuth(...roles: Role[]) {
  return async (req: FastifyRequest): Promise<void> => {
    if (!req.user) throw unauthorized();
    if (roles.length > 0 && !roles.includes(req.user.role)) throw forbidden();
  };
}

/** Narrows the user to one that belongs to a company (everyone but platform_admin). */
export function tenantUser(req: FastifyRequest): AuthUser & { companyId: string } {
  const user = req.user;
  if (!user) throw unauthorized();
  if (!user.companyId) throw forbidden();
  return user as AuthUser & { companyId: string };
}

export function registerAuth(app: FastifyInstance, auth: AuthService, config: Config): void {
  app.decorateRequest("user", null);

  app.addHook("onRequest", async (req) => {
    // Cookies are SameSite=Lax; this also refuses state changes from foreign origins.
    const origin = req.headers.origin;
    if (req.method !== "GET" && req.method !== "HEAD" && origin) {
      if (!config.WEB_ORIGINS.includes(origin)) throw new HttpError(403, "bad_origin");
    }
    const token = req.cookies[SESSION_COOKIE];
    req.user = token ? await auth.resolve(token) : null;
  });

  const setCookie = (reply: FastifyReply, token: string, maxAge: number) =>
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: config.COOKIE_SECURE,
      sameSite: "lax",
      path: "/",
      maxAge,
    });

  app.post(
    "/auth/login",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { email, password } = loginSchema.parse(req.body);
      const result = await auth.login(email, password);
      if (!result) throw new HttpError(401, "invalid_credentials");
      setCookie(reply, result.token, config.SESSION_TTL_HOURS * 3600);
      return { user: result.user };
    },
  );

  app.post("/auth/logout", async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await auth.logout(token);
    setCookie(reply, "", 0);
    return { ok: true };
  });

  app.get("/auth/me", { preHandler: requireAuth() }, async (req) => ({ user: req.user }));
}
