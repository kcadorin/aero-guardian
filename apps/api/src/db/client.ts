import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

export function createDb(url: string, opts: { max?: number } = {}) {
  const client = postgres(url, { max: opts.max ?? 10, onnotice: () => {} });
  const db = drizzle(client, { schema });
  type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

  return {
    /**
     * Runs fn inside a transaction scoped to one company. Row Level Security
     * hides every other tenant's rows even if a query forgets its filter.
     */
    withTenant<T>(companyId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
      return db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.company_id', ${companyId}, true)`);
        return fn(tx);
      });
    },

    /**
     * Runs fn with tenant isolation lifted. Only for trusted server code that
     * must look across tenants: login, device lookup by SN, background workers.
     */
    asSystem<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      return db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.system', 'on', true)`);
        return fn(tx);
      });
    },

    async ping(): Promise<void> {
      await client`select 1`;
    },

    close(): Promise<void> {
      return client.end({ timeout: 5 });
    },
  };
}

export type Db = ReturnType<typeof createDb>;
export type Tx = Parameters<Parameters<Db["asSystem"]>[0]>[0];
export { schema };
