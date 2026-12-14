import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url));

/**
 * Applies migrations as the owner role, then gives "aero_app" its login
 * password. The API itself never connects with the owner role.
 */
export async function runMigrations(ownerUrl: string, appPassword: string): Promise<void> {
  const client = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS });
    const [row] = await client<{ q: string }[]>`
      select format('ALTER ROLE aero_app LOGIN PASSWORD %L', ${appPassword}::text) as q`;
    if (!row) throw new Error("could not build ALTER ROLE statement");
    await client.unsafe(row.q);
  } finally {
    await client.end({ timeout: 5 });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ownerUrl = process.env.DATABASE_OWNER_URL;
  const appPassword = process.env.APP_DB_PASSWORD;
  if (!ownerUrl || !appPassword) {
    console.error("DATABASE_OWNER_URL and APP_DB_PASSWORD are required");
    process.exit(1);
  }
  await runMigrations(ownerUrl, appPassword);
  console.log("migrations applied");
}
