import { REQUEST_STATUSES, ROLES, RONDA_KINDS, RONDA_STATUSES } from "@aero/shared";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const roleEnum = pgEnum("role", ROLES);
export const rondaKindEnum = pgEnum("ronda_kind", RONDA_KINDS);
export const rondaStatusEnum = pgEnum("ronda_status", RONDA_STATUSES);
export const requestStatusEnum = pgEnum("request_status", REQUEST_STATUSES);
export const deviceKindEnum = pgEnum("device_kind", ["gateway", "aircraft"]);
export const recordingStatusEnum = pgEnum("recording_status", [
  "processing",
  "ready",
  "failed",
  "expired",
]);

/** Tenant: a security company. */
export const companies = pgTable("companies", {
  id: id(),
  name: text("name").notNull(),
  cnpj: text("cnpj"),
  createdAt: createdAt(),
});

export const users = pgTable(
  "users",
  {
    id: id(),
    /** Null only for platform_admin. */
    companyId: uuid("company_id").references(() => companies.id),
    role: roleEnum("role").notNull(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    name: text("name").notNull(),
    phone: text("phone"),
    disabledAt: ts("disabled_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("users_email_uq").on(t.email),
    index("users_company_idx").on(t.companyId),
    check(
      "users_company_required",
      sql`${t.role} = 'platform_admin' OR ${t.companyId} IS NOT NULL`,
    ),
  ],
);

/** Server-side sessions. The cookie carries a random token; only its hash is stored. */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: ts("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** Invitation a company sends so a client can self-register. */
export const invites = pgTable(
  "invites",
  {
    id: id(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    email: text("email").notNull(),
    role: roleEnum("role").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("invites_token_uq").on(t.tokenHash)],
);

/** Personal data of a client. CPF is encrypted; cpfHash exists only for uniqueness. */
export const clientProfiles = pgTable(
  "client_profiles",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    cpfEnc: text("cpf_enc").notNull(),
    cpfHash: text("cpf_hash").notNull(),
    termsVersion: text("terms_version").notNull(),
    termsAcceptedAt: ts("terms_accepted_at").notNull(),
    /** Consent to share neighborhood-ronda imagery with other clients of the route. */
    sharedImageryAcceptedAt: ts("shared_imagery_accepted_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("client_profiles_cpf_uq").on(t.companyId, t.cpfHash)],
);

/** A property (house, condominium) that rondas cover. */
export const sites = pgTable(
  "sites",
  {
    id: id(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id),
    label: text("label").notNull(),
    cep: text("cep").notNull(),
    street: text("street").notNull(),
    number: text("number").notNull(),
    complement: text("complement"),
    district: text("district").notNull(),
    city: text("city").notNull(),
    state: text("state").notNull(),
    lat: doublePrecision("lat"),
    lon: doublePrecision("lon"),
    createdAt: createdAt(),
  },
  (t) => [index("sites_company_idx").on(t.companyId), index("sites_owner_idx").on(t.ownerUserId)],
);

/** Neighborhood route: one flight covers every site linked to it. */
export const routes = pgTable(
  "routes",
  {
    id: id(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    name: text("name").notNull(),
    district: text("district"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("routes_company_idx").on(t.companyId)],
);

export const routeSites = pgTable(
  "route_sites",
  {
    routeId: uuid("route_id")
      .notNull()
      .references(() => routes.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.routeId, t.siteId] })],
);

/** DJI hardware. A gateway is the remote controller running Pilot 2. */
export const devices = pgTable(
  "devices",
  {
    id: id(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    kind: deviceKindEnum("kind").notNull(),
    sn: text("sn").notNull(),
    model: text("model"),
    /** For an aircraft: SN of the gateway it is currently paired with. */
    gatewaySn: text("gateway_sn"),
    /** For a gateway: hash and expiry of the MQTT password issued at pilot bootstrap. */
    mqttTokenHash: text("mqtt_token_hash"),
    mqttTokenExpiresAt: ts("mqtt_token_expires_at"),
    lastSeenAt: ts("last_seen_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("devices_sn_uq").on(t.sn), index("devices_gateway_idx").on(t.gatewaySn)],
);

/** A client asking for a custom ronda over their own site. */
export const rondaRequests = pgTable(
  "ronda_requests",
  {
    id: id(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id),
    clientUserId: uuid("client_user_id")
      .notNull()
      .references(() => users.id),
    status: requestStatusEnum("status").notNull().default("pending"),
    note: text("note"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: ts("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("ronda_requests_company_idx").on(t.companyId, t.status),
    /** One open request per site at a time. */
    uniqueIndex("ronda_requests_one_open_uq")
      .on(t.siteId)
      .where(sql`${t.status} IN ('pending', 'accepted', 'in_progress')`),
  ],
);

export const rondas = pgTable(
  "rondas",
  {
    id: id(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    kind: rondaKindEnum("kind").notNull(),
    routeId: uuid("route_id").references(() => routes.id),
    siteId: uuid("site_id").references(() => sites.id),
    requestId: uuid("request_id").references(() => rondaRequests.id),
    pilotUserId: uuid("pilot_user_id")
      .notNull()
      .references(() => users.id),
    gatewaySn: text("gateway_sn").notNull(),
    aircraftSn: text("aircraft_sn"),
    status: rondaStatusEnum("status").notNull().default("scheduled"),
    /** Path on the media server, e.g. "r/<ronda id>". */
    streamPath: text("stream_path").notNull(),
    startedAt: ts("started_at"),
    endedAt: ts("ended_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("rondas_company_idx").on(t.companyId, t.createdAt),
    index("rondas_gateway_idx").on(t.gatewaySn, t.status),
    uniqueIndex("rondas_request_uq").on(t.requestId),
    check(
      "rondas_kind_target",
      sql`(${t.kind} = 'neighborhood' AND ${t.routeId} IS NOT NULL AND ${t.siteId} IS NULL AND ${t.requestId} IS NULL)
       OR (${t.kind} = 'custom' AND ${t.siteId} IS NOT NULL AND ${t.requestId} IS NOT NULL AND ${t.routeId} IS NULL)`,
    ),
    /** A controller flies one ronda at a time. */
    uniqueIndex("rondas_one_active_per_gateway_uq")
      .on(t.gatewaySn)
      .where(sql`${t.status} IN ('scheduled', 'live', 'live_interrupted')`),
  ],
);

/**
 * Who may watch a ronda, frozen when it starts. Every access check for live,
 * recordings and notifications reads this table, never the current route.
 */
export const rondaAudience = pgTable(
  "ronda_audience",
  {
    rondaId: uuid("ronda_id")
      .notNull()
      .references(() => rondas.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
  },
  (t) => [
    primaryKey({ columns: [t.rondaId, t.userId] }),
    index("ronda_audience_user_idx").on(t.userId),
  ],
);

/** Audit trail of a ronda: state transitions, stream drops, commands. */
export const rondaEvents = pgTable(
  "ronda_events",
  {
    id: id(),
    rondaId: uuid("ronda_id")
      .notNull()
      .references(() => rondas.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ronda_events_ronda_idx").on(t.rondaId, t.at)],
);

export const recordings = pgTable(
  "recordings",
  {
    id: id(),
    rondaId: uuid("ronda_id")
      .notNull()
      .references(() => rondas.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    status: recordingStatusEnum("status").notNull().default("processing"),
    objectKey: text("object_key"),
    durationSeconds: integer("duration_seconds"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    expiresAt: ts("expires_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("recordings_ronda_uq").on(t.rondaId)],
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint)],
);

/**
 * Transactional outbox. A row is written in the same transaction as the state
 * change that caused it; a worker delivers it. dedupeKey makes emission idempotent.
 */
export const outbox = pgTable(
  "outbox",
  {
    id: id(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    type: text("type").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: ts("delivered_at"),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("outbox_dedupe_uq").on(t.dedupeKey),
    index("outbox_pending_idx").on(t.nextAttemptAt).where(sql`${t.deliveredAt} IS NULL`),
  ],
);
