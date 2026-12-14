/** Utilitários brasileiros: CPF, telefone, máscara de documento. Sem dependências. */

export function onlyDigits(value: string): string {
  return value.replace(/\D+/g, '');
}

export function isValidCpf(input: string): boolean {
  const cpf = onlyDigits(input);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const calc = (len: number): number => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(cpf[i]) * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return calc(9) === Number(cpf[9]) && calc(10) === Number(cpf[10]);
}

/** 123.456.789-09 -> ***.456.789-** */
export function maskDocument(doc: string): string {
  const d = onlyDigits(doc);
  if (d.length === 11) return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
  if (d.length === 14) return `**.${d.slice(2, 5)}.${d.slice(5, 8)}/****-**`;
  return '***';
}

/** Normaliza telefone para E.164 brasileiro (+55DDDNÚMERO). Retorna null se inválido. */
export function normalizePhone(input: string): string | null {
  let d = onlyDigits(input);
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  if (d.length === 11 && d[2] !== '9') return null;
  return `+55${d}`;
}
