import { eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { companies, routes, sessions, users } from "../src/db/schema.js";
import { seedCompany, startDb, type TestEnv } from "./helpers/env.js";

let env: TestEnv;
let a: Awaited<ReturnType<typeof seedCompany>>;
let b: Awaited<ReturnType<typeof seedCompany>>;

beforeAll(async () => {
  env = await startDb();
  a = await seedCompany(env.db, "Alfa Segurança");
  b = await seedCompany(env.db, "Beta Vigilância");
  await env.db.withTenant(a.company.id, (tx) =>
    tx.insert(routes).values({ companyId: a.company.id, name: "Jardins" }),
  );
  await env.db.withTenant(b.company.id, (tx) =>
    tx.insert(routes).values({ companyId: b.company.id, name: "Moema" }),
  );
});

afterAll(async () => {
  await env?.stop();
});

describe("row level security", () => {
  it("shows a tenant only its own rows, even without a filter", async () => {
    const seen = await env.db.withTenant(a.company.id, (tx) => tx.select().from(routes));
    expect(seen.map((r) => r.name)).toEqual(["Jardins"]);
    const people = await env.db.withTenant(a.company.id, (tx) => tx.select().from(users));
    expect(people.every((u) => u.companyId === a.company.id)).toBe(true);
    expect(people).toHaveLength(3);
    const own = await env.db.withTenant(a.company.id, (tx) => tx.select().from(companies));
    expect(own.map((c) => c.id)).toEqual([a.company.id]);
  });

  it("returns nothing when another tenant's row is asked for by id", async () => {
    const [other] = await env.db.withTenant(b.company.id, (tx) => tx.select().from(routes));
    const leak = await env.db.withTenant(a.company.id, (tx) =>
      tx
        .select()
        .from(routes)
        .where(eq(routes.id, other?.id ?? "")),
    );
    expect(leak).toEqual([]);
  });

  it("refuses to write a row for another tenant", async () => {
    await expect(
      env.db.withTenant(a.company.id, (tx) =>
        tx.insert(routes).values({ companyId: b.company.id, name: "invasão" }),
      ),
    ).rejects.toThrow();
  });

  it("cannot update or delete another tenant's rows", async () => {
    await env.db.withTenant(a.company.id, async (tx) => {
      await tx.update(routes).set({ name: "hacked" }).where(eq(routes.name, "Moema"));
      await tx.delete(routes).where(eq(routes.name, "Moema"));
    });
    const theirs = await env.db.withTenant(b.company.id, (tx) => tx.select().from(routes));
    expect(theirs.map((r) => r.name)).toEqual(["Moema"]);
  });

  it("hides sessions from tenant scope", async () => {
    await env.db.asSystem((tx) =>
      tx.insert(sessions).values({
        tokenHash: "h",
        userId: a.admin.id,
        expiresAt: new Date(Date.now() + 60_000),
      }),
    );
    const seen = await env.db.withTenant(a.company.id, (tx) => tx.select().from(sessions));
    expect(seen).toEqual([]);
  });

  it("does not leak scope from one transaction into the next", async () => {
    await env.db.asSystem((tx) => tx.select().from(routes));
    await env.db.withTenant(a.company.id, (tx) => tx.select().from(routes));
    // A bare query on the same pool, with no scope declared, must see nothing.
    const url = new URL(env.ownerUrl);
    url.username = "aero_app";
    url.password = "app-test-password";
    const raw = postgres(url.toString(), { max: 1 });
    try {
      expect(await raw`select * from routes`).toHaveLength(0);
      expect(await raw`select * from users`).toHaveLength(0);
    } finally {
      await raw.end();
    }
  });

  it("system scope sees every tenant", async () => {
    const all = await env.db.asSystem((tx) => tx.select().from(routes));
    expect(all.map((r) => r.name).sort()).toEqual(["Jardins", "Moema"]);
  });
});

describe("schema guard", () => {
  it("every table has RLS enabled and forced", async () => {
    const owner = postgres(env.ownerUrl, { max: 1 });
    try {
      const unprotected = await owner<{ relname: string }[]>`
        select c.relname from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
          and not (c.relrowsecurity and c.relforcerowsecurity)`;
      expect(unprotected.map((r) => r.relname)).toEqual([]);
    } finally {
      await owner.end();
    }
  });

  it("the app role cannot bypass RLS", async () => {
    const [role] = await env.db.asSystem((tx) =>
      tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
        sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
      ),
    );
    expect(role).toMatchObject({ rolsuper: false, rolbypassrls: false });
  });
});
