import { eq } from "drizzle-orm";
import { loadConfig } from "../config.js";
import { hashPassword } from "../modules/auth/service.js";
import { createDb } from "./client.js";
import { companies, users } from "./schema.js";

/**
 * Creates a company with one admin and one pilot.
 *   pnpm --filter @aero/api seed "<company name>" <admin e-mail> <pilot e-mail>
 * Passwords come from SEED_ADMIN_PASSWORD and SEED_PILOT_PASSWORD.
 */
const [companyName, adminEmail, pilotEmail] = process.argv.slice(2);
const adminPassword = process.env.SEED_ADMIN_PASSWORD;
const pilotPassword = process.env.SEED_PILOT_PASSWORD;
if (!companyName || !adminEmail || !pilotEmail || !adminPassword || !pilotPassword) {
  console.error(
    'usage: SEED_ADMIN_PASSWORD=... SEED_PILOT_PASSWORD=... seed "<company>" <admin e-mail> <pilot e-mail>',
  );
  process.exit(1);
}

const db = createDb(loadConfig().DATABASE_URL, { max: 1 });
try {
  const adminHash = await hashPassword(adminPassword);
  const pilotHash = await hashPassword(pilotPassword);
  const companyId = await db.asSystem(async (tx) => {
    const [existing] = await tx.select().from(users).where(eq(users.email, adminEmail)).limit(1);
    if (existing) throw new Error(`${adminEmail} already exists`);
    const [company] = await tx.insert(companies).values({ name: companyName }).returning();
    if (!company) throw new Error("company insert returned nothing");
    await tx.insert(users).values([
      {
        companyId: company.id,
        role: "company_admin",
        email: adminEmail.toLowerCase(),
        passwordHash: adminHash,
        name: "Administrador",
      },
      {
        companyId: company.id,
        role: "pilot",
        email: pilotEmail.toLowerCase(),
        passwordHash: pilotHash,
        name: "Piloto",
      },
    ]);
    return company.id;
  });
  console.log(`company ${companyId} created with admin ${adminEmail} and pilot ${pilotEmail}`);
} finally {
  await db.close();
}
