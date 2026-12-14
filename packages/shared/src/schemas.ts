import { z } from "zod";
import { BR_STATES, isValidCep, isValidCpf, onlyDigits } from "./br.js";

export const ROLES = ["platform_admin", "company_admin", "pilot", "client"] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

export const RONDA_KINDS = ["neighborhood", "custom"] as const;
export const rondaKindSchema = z.enum(RONDA_KINDS);
export type RondaKind = z.infer<typeof rondaKindSchema>;

export const RONDA_STATUSES = [
  "scheduled",
  "live",
  "live_interrupted",
  "ended",
  "recording_ready",
  "cancelled",
] as const;
export const rondaStatusSchema = z.enum(RONDA_STATUSES);
export type RondaStatus = z.infer<typeof rondaStatusSchema>;

export const REQUEST_STATUSES = [
  "pending",
  "accepted",
  "in_progress",
  "done",
  "declined",
  "cancelled",
] as const;
export const requestStatusSchema = z.enum(REQUEST_STATUSES);
export type RequestStatus = z.infer<typeof requestStatusSchema>;

export const cpfSchema = z
  .string()
  .transform(onlyDigits)
  .refine(isValidCpf, { message: "CPF inválido" });

export const cepSchema = z
  .string()
  .transform(onlyDigits)
  .refine(isValidCep, { message: "CEP inválido" });

export const phoneSchema = z
  .string()
  .transform(onlyDigits)
  .refine((v) => v.length === 10 || v.length === 11, { message: "Telefone inválido" });

export const addressSchema = z.object({
  cep: cepSchema,
  street: z.string().trim().min(1).max(200),
  number: z.string().trim().min(1).max(20),
  complement: z.string().trim().max(100).optional(),
  district: z.string().trim().min(1).max(100),
  city: z.string().trim().min(1).max(100),
  state: z.enum(BR_STATES),
});
export type Address = z.infer<typeof addressSchema>;

export const passwordSchema = z.string().min(10).max(200);

export const loginSchema = z.object({
  email: z.email().transform((v) => v.toLowerCase()),
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** Payload a client submits when completing an invitation. */
export const clientSignupSchema = z.object({
  inviteToken: z.string().min(20),
  name: z.string().trim().min(3).max(150),
  password: passwordSchema,
  cpf: cpfSchema,
  phone: phoneSchema,
  address: addressSchema,
  acceptTermsVersion: z.string().min(1),
  /** Required to join a neighborhood route: imagery is shared among its clients. */
  acceptSharedImagery: z.boolean(),
});
export type ClientSignupInput = z.infer<typeof clientSignupSchema>;
