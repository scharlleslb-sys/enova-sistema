import { z } from 'zod';
import { DEFAULT_WARRANTY_TERMS } from './aftersales';
import { EVALUATION_FEE_NOTICE } from './orders';
import { DEFAULT_PAYMENT_TERMS } from './payments';
import { isRichText, richTextToPlain, sanitizeRichText } from './richtext';

/*
 * Textos padrão do sistema, editáveis em Configurações › Textos padrão.
 * Sem texto gravado, vale o padrão daqui. Mensagens de WhatsApp aceitam marcadores como {cliente} e {os}.
 */

export interface SystemTextDef {
  label: string;
  group: 'Documentos' | 'Mensagens de WhatsApp';
  /** Texto com formatação (mesmo editor do laudo). Sem isso, texto simples. */
  rich: boolean;
  help: string;
  default: string;
  /** Marcadores aceitos (só mensagens). */
  placeholders?: string[];
}

const OS_VARS = ['{cliente}', '{empresa}', '{os}', '{equipamento}'];

export const SYSTEM_TEXTS = {
  formasPagamento: {
    label: 'Formas de pagamento do orçamento',
    group: 'Documentos',
    rich: true,
    help: 'Sai no PDF do orçamento e na mensagem de orçamento. Cada OS pode ter um texto próprio no orçamento.',
    default: DEFAULT_PAYMENT_TERMS,
  },
  taxaAvaliacao: {
    label: 'Aviso da taxa de avaliação',
    group: 'Documentos',
    rich: true,
    help: 'Sai na via de abertura da OS e na mensagem de abertura.',
    default: `<p>${EVALUATION_FEE_NOTICE}</p>`,
  },
  termoGarantia: {
    label: 'Termo de garantia',
    group: 'Documentos',
    rich: false,
    help: 'Sai no comprovante de garantia e no termo de entrega.',
    default: DEFAULT_WARRANTY_TERMS,
  },
  waAbertura: {
    label: 'Abertura da OS',
    group: 'Mensagens de WhatsApp',
    rich: false,
    help: 'Mensagem pronta do botão WhatsApp da OS.',
    default:
      'Olá, {cliente}! Aqui é da {empresa}.\n\nRecebemos o seu equipamento {equipamento} e abrimos a OS nº {os} em {data_entrada}.\n' +
      'Defeito relatado: {defeito}\n\nAssim que a avaliação ficar pronta, enviamos o orçamento.\n{taxa_avaliacao}',
    placeholders: [...OS_VARS, '{data_entrada}', '{defeito}', '{taxa_avaliacao}'],
  },
  waOrcamento: {
    label: 'Orçamento',
    group: 'Mensagens de WhatsApp',
    rich: false,
    help: 'Mensagem pronta do botão WhatsApp da OS.',
    default:
      'Olá, {cliente}! Aqui é da {empresa}.\n\nO orçamento da OS nº {os} ({equipamento}) ficou pronto:\n{itens}\n\nTotal: {total}\n\n{formas_pagamento}\n\nPodemos seguir com o serviço?',
    placeholders: [...OS_VARS, '{itens}', '{total}', '{formas_pagamento}'],
  },
  waOrcamentoPdf: {
    label: 'Orçamento (com o PDF)',
    group: 'Mensagens de WhatsApp',
    rich: false,
    help: 'Mensagem do envio do orçamento em PDF. O PDF é gerado e a pasta abre para você arrastar o arquivo.',
    default:
      'Olá, {cliente}! Aqui é da {empresa}.\n\nSegue em PDF o orçamento da OS nº {os} ({equipamento}). Total: {total}.\n\nPodemos seguir com o serviço?',
    placeholders: [...OS_VARS, '{total}', '{formas_pagamento}'],
  },
  waAprovacao: {
    label: 'Perguntar sobre a aprovação do orçamento',
    group: 'Mensagens de WhatsApp',
    rich: false,
    help: 'Para lembrar o cliente do orçamento que ainda não foi respondido.',
    default:
      'Olá, {cliente}! Aqui é da {empresa}.\n\nPassando para saber se você conseguiu ver o orçamento da OS nº {os} ({equipamento}), no valor de {total}.\n\n' +
      'Podemos seguir com o serviço? Se tiver qualquer dúvida sobre o orçamento ou as formas de pagamento, é só me chamar por aqui.',
    placeholders: [...OS_VARS, '{total}', '{formas_pagamento}'],
  },
  waRetirada: {
    label: 'Serviço concluído, pode retirar',
    group: 'Mensagens de WhatsApp',
    rich: false,
    help: 'Mensagem pronta do botão WhatsApp da OS. {valor_a_pagar} só aparece quando há saldo.',
    default:
      'Olá, {cliente}! Aqui é da {empresa}.\n\nO serviço da OS nº {os} ({equipamento}) está concluído e o equipamento já pode ser retirado.\n{valor_a_pagar}\n\nObrigado pela preferência!',
    placeholders: [...OS_VARS, '{valor_a_pagar}'],
  },
  waLaudo: {
    label: 'Laudo técnico (com o PDF)',
    group: 'Mensagens de WhatsApp',
    rich: false,
    help: 'Mensagem do envio do laudo. O PDF é gerado e a pasta abre para você arrastar o arquivo.',
    default:
      'Olá, {cliente}! Aqui é da {empresa}.\n\nSegue o laudo técnico da OS nº {os} ({equipamento}), em PDF.\n\nQualquer dúvida, estamos à disposição.',
    placeholders: OS_VARS,
  },
} satisfies Record<string, SystemTextDef>;

export type SystemTextKey = keyof typeof SYSTEM_TEXTS;
export const SYSTEM_TEXT_KEYS = Object.keys(SYSTEM_TEXTS) as SystemTextKey[];
export type SystemTextsDTO = Record<SystemTextKey, string>;

/** Troca os marcadores {nome} pelos valores e tira linhas vazias a mais. */
export function fillTemplate(template: string, vars: Record<string, string | null | undefined>): string {
  return template
    .replace(/\{([a-z_]+)\}/g, (m, k: string) => (k in vars ? (vars[k] ?? '') : m))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const textsSchemas = {
  'texts.get': z.undefined().optional(),
  'texts.set': z
    .object({
      key: z.enum(SYSTEM_TEXT_KEYS as [SystemTextKey, ...SystemTextKey[]]),
      /** null (ou vazio) volta ao texto padrão. */
      value: z
        .string()
        .max(20000)
        .nullable()
        .transform((v) => (v && isRichText(v) ? (richTextToPlain(v) ? sanitizeRichText(v) : null) : v?.trim() || null)),
    })
    .superRefine((v, ctx) => {
      if (v.key === 'termoGarantia' && v.value && v.value.length > 4000)
        ctx.addIssue({ code: 'custom', path: ['value'], message: 'O termo de garantia pode ter até 4.000 caracteres.' });
    }),
} as const;

export interface TextsOutputs {
  'texts.get': { values: SystemTextsDTO; custom: SystemTextKey[] };
  'texts.set': { values: SystemTextsDTO; custom: SystemTextKey[] };
}
