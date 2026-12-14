import { describe, expect, it } from "vitest";
import { formatCep, formatCpf, isValidCep, isValidCpf, maskCpf } from "./br.js";
import { clientSignupSchema, cpfSchema } from "./schemas.js";

describe("CPF", () => {
  it("accepts valid CPFs, masked or raw", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("52998224725")).toBe(true);
    expect(isValidCpf("111.444.777-35")).toBe(true);
  });

  it("rejects wrong check digits, wrong length and repeated digits", () => {
    expect(isValidCpf("529.982.247-26")).toBe(false);
    expect(isValidCpf("5299822472")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false);
    expect(isValidCpf("")).toBe(false);
  });

  it("formats and masks", () => {
    expect(formatCpf("52998224725")).toBe("529.982.247-25");
    expect(maskCpf("52998224725")).toBe("***.***.***-25");
  });

  it("schema normalizes to digits", () => {
    expect(cpfSchema.parse("529.982.247-25")).toBe("52998224725");
    expect(cpfSchema.safeParse("123").success).toBe(false);
  });
});

describe("CEP", () => {
  it("validates and formats", () => {
    expect(isValidCep("01310-100")).toBe(true);
    expect(isValidCep("0131010")).toBe(false);
    expect(formatCep("01310100")).toBe("01310-100");
  });
});

describe("clientSignupSchema", () => {
  const base = {
    inviteToken: "x".repeat(32),
    name: "Maria da Silva",
    password: "uma-senha-longa",
    cpf: "529.982.247-25",
    phone: "(11) 91234-5678",
    address: {
      cep: "01310-100",
      street: "Av. Paulista",
      number: "1000",
      district: "Bela Vista",
      city: "São Paulo",
      state: "SP",
    },
    acceptTermsVersion: "2026-11",
    acceptSharedImagery: true,
  };

  it("parses and normalizes a full signup", () => {
    const out = clientSignupSchema.parse(base);
    expect(out.cpf).toBe("52998224725");
    expect(out.phone).toBe("11912345678");
    expect(out.address.cep).toBe("01310100");
  });

  it("rejects an invalid state", () => {
    const bad = { ...base, address: { ...base.address, state: "XX" } };
    expect(clientSignupSchema.safeParse(bad).success).toBe(false);
  });
});
