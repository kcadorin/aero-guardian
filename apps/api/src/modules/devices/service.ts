import { and, eq, inArray, notInArray, or } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { devices } from "../../db/schema.js";
import type { Logger, SubDevice } from "../../dji/gateway.js";
import { randomToken, safeEqual, sha256 } from "../../lib/crypto.js";
import { conflict } from "../../lib/errors.js";

/**
 * Serial numbers are unique across tenants, so every lookup here runs in the
 * system scope and checks company ownership explicitly.
 */
export function createDeviceService(db: Db, log: Logger, tokenTtlHours: number) {
  const lastSeenWrite = new Map<string, number>();

  return {
    /**
     * Registers the controller (and the aircraft it reports) to a company and
     * issues a fresh MQTT password. Refuses hardware owned by another company.
     */
    async bootstrapGateway(
      companyId: string,
      gatewaySn: string,
      aircraftSn: string | undefined,
    ): Promise<{ mqttPassword: string }> {
      const mqttPassword = randomToken();
      const expiresAt = new Date(Date.now() + tokenTtlHours * 3_600_000);

      await db.asSystem(async (tx) => {
        const sns = aircraftSn ? [gatewaySn, aircraftSn] : [gatewaySn];
        const existing = await tx.select().from(devices).where(inArray(devices.sn, sns));
        if (existing.some((d) => d.companyId !== companyId)) {
          throw conflict("device_owned_elsewhere", "Device is registered to another company");
        }
        await tx
          .insert(devices)
          .values({
            companyId,
            kind: "gateway",
            sn: gatewaySn,
            mqttTokenHash: sha256(mqttPassword),
            mqttTokenExpiresAt: expiresAt,
          })
          .onConflictDoUpdate({
            target: devices.sn,
            set: { mqttTokenHash: sha256(mqttPassword), mqttTokenExpiresAt: expiresAt },
          });
        if (aircraftSn) {
          await tx
            .insert(devices)
            .values({ companyId, kind: "aircraft", sn: aircraftSn, gatewaySn })
            .onConflictDoUpdate({ target: devices.sn, set: { gatewaySn } });
        }
      });
      return { mqttPassword };
    },

    /** Broker login check for a controller: username is its SN. */
    async verifyMqttLogin(sn: string, password: string): Promise<boolean> {
      const [device] = await db.asSystem((tx) =>
        tx
          .select()
          .from(devices)
          .where(and(eq(devices.sn, sn), eq(devices.kind, "gateway")))
          .limit(1),
      );
      if (!device?.mqttTokenHash || !device.mqttTokenExpiresAt) return false;
      if (device.mqttTokenExpiresAt.getTime() < Date.now()) return false;
      return safeEqual(device.mqttTokenHash, sha256(password));
    },

    /** Serial numbers a controller may publish and subscribe under. */
    async allowedSns(gatewaySn: string): Promise<Set<string>> {
      const rows = await db.asSystem((tx) =>
        tx
          .select({ sn: devices.sn })
          .from(devices)
          .where(or(eq(devices.sn, gatewaySn), eq(devices.gatewaySn, gatewaySn))),
      );
      return new Set(rows.map((r) => r.sn));
    },

    /**
     * Applies an update_topo report: pairs the listed aircraft with the
     * controller and unpairs the ones no longer listed. An aircraft owned by
     * another company is never re-assigned.
     */
    async applyTopology(gatewaySn: string, subDevices: SubDevice[]): Promise<void> {
      await db.asSystem(async (tx) => {
        const [gateway] = await tx.select().from(devices).where(eq(devices.sn, gatewaySn)).limit(1);
        if (gateway?.kind !== "gateway") {
          log.warn({ gatewaySn }, "topology from unknown gateway");
          return;
        }
        const reported = subDevices.map((d) => d.sn);
        const known = reported.length
          ? await tx.select().from(devices).where(inArray(devices.sn, reported))
          : [];
        const paired: string[] = [];

        for (const sn of reported) {
          const row = known.find((d) => d.sn === sn);
          if (row && row.companyId !== gateway.companyId) {
            log.warn({ gatewaySn, sn }, "aircraft belongs to another company, not paired");
            continue;
          }
          if (row) {
            await tx.update(devices).set({ gatewaySn }).where(eq(devices.id, row.id));
          } else {
            await tx
              .insert(devices)
              .values({ companyId: gateway.companyId, kind: "aircraft", sn, gatewaySn });
          }
          paired.push(sn);
        }

        const stale = and(
          eq(devices.gatewaySn, gatewaySn),
          paired.length ? notInArray(devices.sn, paired) : undefined,
        );
        await tx.update(devices).set({ gatewaySn: null }).where(stale);
      });
    },

    /** Records liveness at most once every 30 s per device. */
    async touch(sn: string): Promise<void> {
      const now = Date.now();
      if (now - (lastSeenWrite.get(sn) ?? 0) < 30_000) return;
      lastSeenWrite.set(sn, now);
      await db.asSystem((tx) =>
        tx
          .update(devices)
          .set({ lastSeenAt: new Date(now) })
          .where(eq(devices.sn, sn)),
      );
    },

    /** Returns the gateway only if it belongs to the company. */
    async findGateway(companyId: string, sn: string) {
      const [row] = await db.withTenant(companyId, (tx) =>
        tx
          .select()
          .from(devices)
          .where(and(eq(devices.sn, sn), eq(devices.kind, "gateway")))
          .limit(1),
      );
      return row;
    },

    listForCompany(companyId: string) {
      return db.withTenant(companyId, (tx) =>
        tx
          .select({
            sn: devices.sn,
            kind: devices.kind,
            model: devices.model,
            gatewaySn: devices.gatewaySn,
            lastSeenAt: devices.lastSeenAt,
          })
          .from(devices),
      );
    },
  };
}

export type DeviceService = ReturnType<typeof createDeviceService>;
