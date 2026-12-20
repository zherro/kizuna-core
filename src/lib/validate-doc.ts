/**
 * CPF validation (11 digits, check digits algorithm).
 */
export function validateCpf(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  if (digits.length !== 11) return false;
  // Reject all-same-digit sequences
  if (/^(\d)\1{10}$/.test(digits)) return false;

  const calc = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) {
      sum += Number(digits[i]) * (len + 1 - i);
    }
    const remainder = (sum * 10) % 11;
    return remainder === 10 || remainder === 11 ? 0 : remainder;
  };

  return calc(9) === Number(digits[9]) && calc(10) === Number(digits[10]);
}

/**
 * Canonical CNPJ: only letters and digits, uppercase. This is the form to store and compare.
 */
export function normalizeCnpj(value: string): string {
  return value.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

/**
 * `XX.XXX.XXX/XXXX-00` while typing. The 12 first positions take letters or digits; the 2 check
 * digits only digits.
 */
export function maskCnpj(value: string): string {
  const n = normalizeCnpj(value);
  const v = n.slice(0, 12) + n.slice(12).replace(/\D/g, '').slice(0, 2);
  let out = v.slice(0, 2);
  if (v.length > 2) out += `.${v.slice(2, 5)}`;
  if (v.length > 5) out += `.${v.slice(5, 8)}`;
  if (v.length > 8) out += `/${v.slice(8, 12)}`;
  if (v.length > 12) out += `-${v.slice(12)}`;
  return out;
}

/**
 * CNPJ validation: numeric or alphanumeric (IN RFB 2.229/2024, issued from July 2026).
 * 12 positions of 0-9/A-Z + 2 numeric check digits, modulo 11 where each character is worth its
 * ASCII code minus 48 (so digits keep their value and numeric CNPJs validate as before).
 */
export function validateCnpj(value: string): boolean {
  const cnpj = normalizeCnpj(value);
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj)) return false;
  if (/^(\d)\1{13}$/.test(cnpj)) return false;

  const calc = (len: number) => {
    const weights =
      len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < len; i++) {
      sum += (cnpj.charCodeAt(i) - 48) * weights[i];
    }
    const remainder = sum % 11;
    return remainder < 2 ? 0 : 11 - remainder;
  };

  return calc(12) === Number(cnpj[12]) && calc(13) === Number(cnpj[13]);
}

/**
 * Validates CPF or CNPJ based on document type.
 */
export function validateDocument(type: 'cpf' | 'cnpj', number: string): boolean {
  if (type === 'cpf') return validateCpf(number);
  if (type === 'cnpj') return validateCnpj(number);
  return false;
}
