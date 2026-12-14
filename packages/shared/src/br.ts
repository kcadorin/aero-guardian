/** Brazilian document and address helpers. Pure functions, no I/O. */

export function onlyDigits(value: string): string {
  return value.replace(/\D/g, "");
}

function cpfCheckDigit(digits: string, length: number): number {
  let sum = 0;
  for (let i = 0; i < length; i++) {
    sum += Number(digits[i]) * (length + 1 - i);
  }
  const rest = (sum * 10) % 11;
  return rest === 10 ? 0 : rest;
}

/** Validates a CPF by its two check digits. Accepts masked or raw input. */
export function isValidCpf(value: string): boolean {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(cpf)) return false;
  return cpfCheckDigit(cpf, 9) === Number(cpf[9]) && cpfCheckDigit(cpf, 10) === Number(cpf[10]);
}

export function formatCpf(value: string): string {
  const cpf = onlyDigits(value);
  return cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
}

/** Shows only the last two digits, for display in UIs and logs. */
export function maskCpf(value: string): string {
  const cpf = onlyDigits(value);
  return `***.***.***-${cpf.slice(-2)}`;
}

export function isValidCep(value: string): boolean {
  return /^\d{8}$/.test(onlyDigits(value));
}

export function formatCep(value: string): string {
  return onlyDigits(value).replace(/^(\d{5})(\d{3})$/, "$1-$2");
}

export const BR_STATES = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
] as const;
export type BrState = (typeof BR_STATES)[number];
