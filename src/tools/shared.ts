/**
 * Schemas e utilitários comuns às tools do Inter: validação do que vem da API, entradas de data,
 * mascaramento de documentos (controle C9) e formatação.
 */
import * as z from "zod/v4";
import { SERVICE_TIMEZONE } from "../constants.js";
import { todayIn } from "../output.js";

/** Data AAAA-MM-DD (com hora opcional) vinda da API: nunca texto livre. */
export const UpstreamDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}([T ][0-9:.]+(Z|[+-]\d{2}:?\d{2})?)?$/);
/** Data e hora vinda da API (aceita também só a data). */
export const UpstreamDateTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}([T ][0-9:.]+(Z|[+-]\d{2}(:?\d{2})?)?)?$/);
/** Códigos/enums da API: qualquer código bem formado (a API pode criar valores novos). */
export const UpstreamCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,59}$/);
/** UUID do Inter (codigoSolicitacao). */
export const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
export const UpstreamUuidSchema = z.string().regex(UUID_REGEX);

/**
 * Valor monetário do Inter: chega como número (detalhe, saldo, sumário) ou como texto
 * (listagem de cobranças e extrato, ex.: "180.0"). Sempre vira número com 2 casas.
 */
export const UpstreamMoneySchema = z
  .union([z.number().finite(), z.string().regex(/^-?\d{1,13}(\.\d{1,6})?$/)])
  .transform(value => Math.round(Number(value) * 100) / 100);

/** Entrada: data AAAA-MM-DD. */
export const dateInput = z.iso.date();

/** Código da cobrança no Inter (UUID). */
export const codigoSolicitacaoInput = z
  .string()
  .regex(UUID_REGEX, { error: "o código da cobrança é um UUID, ex.: 183e982a-34e5-4bc0-9643-def5432a0123" })
  .describe("Código da cobrança no Inter (codigoSolicitacao, UUID). Obtenha com inter_listar_cobrancas.");

export function today(): string {
  return todayIn(SERVICE_TIMEZONE);
}

/** Diferença em dias entre duas datas AAAA-MM-DD (fim - início). */
export function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
}

/** Desloca uma data AAAA-MM-DD em N dias. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Valida um período: início <= fim, tamanho máximo e (opcional) sem datas futuras.
 * Devolve a mensagem de erro (para o modelo corrigir) ou undefined.
 */
export function periodProblem(start: string, end: string, maxDays: number, options: { allowFuture?: boolean } = {}): string | undefined {
  if (end < start) return `A data final (${end}) é anterior à inicial (${start}).`;
  const span = daysBetween(start, end);
  if (span > maxDays) return `O período tem ${span} dias; o máximo é ${maxDays}. Divida a consulta em períodos menores.`;
  if (!options.allowFuture && end > today()) return `A data final (${end}) está no futuro. Use no máximo a data de hoje (${today()}).`;
  return undefined;
}

/**
 * Mascara CPF nas listagens (LGPD, controle C9): ***.456.789-** . CNPJ fica completo (empresa).
 * Qualquer outro formato vira "***".
 */
export function maskDocument(doc: string | null | undefined): string | null {
  if (!doc) return null;
  const digits = doc.replace(/\D/g, "");
  if (digits.length === 11) return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  if (digits.length === 14) return formatDocument(digits);
  return "***";
}

/** Formata CPF/CNPJ completo (só no detalhe de um registro). */
export function formatDocument(doc: string | null | undefined): string | null {
  if (!doc) return null;
  const d = doc.replace(/\D/g, "");
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return "***";
}

/** AAAA-MM-DD -> DD/MM/AAAA (exibição em pt-BR). */
export function br(date: string | null | undefined): string {
  if (!date) return "-";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "-";
}

/** Situações oficiais da cobrança, com rótulo em português para o usuário. */
export const SITUACOES = ["RECEBIDO", "A_RECEBER", "MARCADO_RECEBIDO", "ATRASADO", "CANCELADO", "EXPIRADO", "FALHA_EMISSAO", "EM_PROCESSAMENTO", "PROTESTO"] as const;

const ROTULOS: Record<string, string> = {
  RECEBIDO: "Recebido",
  A_RECEBER: "A receber",
  MARCADO_RECEBIDO: "Marcado como recebido",
  ATRASADO: "Vencido (a receber)",
  CANCELADO: "Cancelado",
  EXPIRADO: "Expirado",
  FALHA_EMISSAO: "Falha na emissão",
  EM_PROCESSAMENTO: "Em processamento",
  PROTESTO: "Em protesto"
};

export function situacaoLabel(code: string): string {
  return ROTULOS[code] ?? code;
}

/** CRC16-CCITT-FALSE (polinômio 0x1021, inicial 0xFFFF), usado no BR Code do Pix. */
export function crc16(text: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(text, "utf8")) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/**
 * Pix copia e cola (BR Code EMV): começa em "000201", termina em "6304" + CRC16 válido, só ASCII
 * imprimível e sem crase (é exibido como código). Qualquer outra coisa é recusada (auditoria M-02).
 */
export function isValidBrCode(payload: string): boolean {
  if (!/^000201[\x20-\x5F\x61-\x7E]{8,600}$/.test(payload)) return false;
  const match = /6304([0-9A-Fa-f]{4})$/.exec(payload);
  if (!match) return false;
  return crc16(payload.slice(0, -4)) === (match[1] ?? "").toUpperCase();
}

/** Dígitos verificadores de CPF (11) ou CNPJ (14 dígitos numéricos). Recusa sequências repetidas. */
export function isValidCpfCnpj(doc: string): boolean {
  if (!/^(\d{11}|\d{14})$/.test(doc) || /^(\d)\1+$/.test(doc)) return false;
  const digits = [...doc].map(Number);
  const check = (len: number, weights: number[]): number => {
    const sum = weights.reduce((acc, w, i) => acc + (digits[i] ?? 0) * w, 0);
    const rest = sum % 11;
    return len === 11 ? (rest < 2 ? 0 : 11 - rest) : rest < 2 ? 0 : 11 - rest;
  };
  if (doc.length === 11) {
    const d1 = check(11, [10, 9, 8, 7, 6, 5, 4, 3, 2]);
    const d2 = check(11, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
    return d1 === digits[9] && d2 === digits[10];
  }
  const d1 = check(14, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = check(14, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d1 === digits[12] && d2 === digits[13];
}

/** Operações de escrita em curso neste processo, por chave (ex.: "cobranca:<código>", "emitir:<SEU NÚMERO>"). */
const travas = new Set<string>();

/**
 * Executa fn só se não houver outra operação com a mesma chave em andamento neste processo. Vive no módulo
 * (não no registro das tools) para valer entre tools diferentes e entre instâncias do servidor no mesmo processo.
 * Devolve undefined sem executar quando a chave está ocupada.
 */
export async function comTrava<T>(chave: string, fn: () => Promise<T>): Promise<{ executou: true; valor: T } | { executou: false }> {
  if (travas.has(chave)) return { executou: false };
  travas.add(chave);
  try {
    return { executou: true, valor: await fn() };
  } finally {
    travas.delete(chave);
  }
}
