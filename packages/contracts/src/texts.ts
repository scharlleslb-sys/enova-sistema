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

/** Condições da via de abertura da OS (texto da Enova). */
export const DEFAULT_OPENING_CONDITIONS =
  '<p><strong>Condições para deixar o equipamento</strong></p><ol><li><p>Equipamento recebido para fins de análise, orçamento e reparo.</p></li><li><p>Defeitos ocultos ou não relatados são de inteira responsabilidade do cliente.</p></li><li><p>Não nos responsabilizamos por perda/quantidade de arquivos em HD, SSD ou outro tipo de mídia de dados.</p></li><li><p>Não nos responsabilizamos por defeitos informando ao cliente e não autorizados na Ordem de Serviço.</p></li><li><p>Para outros defeitos apresentados após reparo aprovado ou troca de peças, sem responsabilidade de detecção prévia, será necessário novo orçamento ou orçamento complementar para finalização do serviço.</p></li><li><p>Trazer fonte/carregador/bateria/equipamento para realização de testes ao retirar.</p></li><li><p>É responsabilidade do cliente caso alguma tecla do teclado falhe após higienização, é rotineiro falhar quando o acúmulo de sujeira interna é intenso.</p></li></ol><p><strong>Condições de execução</strong></p><ol><li><p>Equipamento (s) avaliado (s) com orçamento não aprovado será cobrado R$ 70,00 cem reais em dinheiro, pelo diagnóstico / tempo dedicado.</p></li><li><p>Em casos de reparos de placas é possível que o equipamento venha a parar de funcionar totalmente, tendo em vista a possibilidade de existir defeitos ocultos, peças sensíveis que podem parar de funcionar por tempo de uso ou defeito de série.</p></li><li><p>Cobramos taxa de R$ 5,00 AO DIA pela permanência do equipamento em nossas dependências. O valor é cobrado somente após 2 (dois) dias úteis quando recebido o aviso de disponibilidade para retirada do equipamento.</p></li><li><p>Após 90 dias será considerado abandono do equipamento e a assistência poderá descartá-lo, vendê-lo ou dar-lhe outra destinação.</p></li><li><p>Eu, {cliente}, CPF: {cpf}, transfiro o direito de posse deste equipamento à SCHARLLES LITTIG BUNGENSTAB – ENOVA INFORMÁTICA caso não retire este aparelho dentro do prazo de 90 dias após o aviso de disponibilidade, WhatsApp/SMS.</p></li><li><p>A entrega de equipamento (s) é realizada somente com a ORDEM DE SERVIÇO em mãos assinada pela Enova Informática ou com autorização via e-mail p/ contato@enovainformatica.com.br contendo dados do autorizado: Nome, RG, CPF e telefone.</p></li><li><p>No ato da entrega e retirada, o equipamento deverá ser verificado pelo cliente quanto ao estado de conservação, funcionamento e acessórios. Não serão aceitas reclamações posteriores à retirada por falta de acessórios, arranhões ou outros defeitos.</p></li><li><p>A garantia dos reparos é de 90 dias. Em casos de oxidações por líquido ou formatação, constatado falha ocasionada por uso incorreto do cliente também não possui garantia.</p></li><li><p>ALERTAMOS ainda que não atendemos e nem fazemos reparos de nenhum fabricante no prazo de garantia, logo após a abertura do equipamento este poderá perder sua garantia junto ao fabricante/revenda/seguradora.</p></li></ol><p>Ao deixar seu equipamento nesta Assistência Técnica o cliente aceita as normas do estabelecimento descritas nos itens anteriores.</p>';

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
  condicoesAbertura: {
    label: 'Condições da via de abertura',
    group: 'Documentos',
    rich: true,
    help: 'Sai na via de abertura da OS, depois do aviso da taxa de avaliação. {cliente} e {cpf} são trocados pelo nome e CPF/CNPJ do cliente (sem CPF, sai uma linha para preencher).',
    default: DEFAULT_OPENING_CONDITIONS,
    placeholders: ['{cliente}', '{cpf}'],
  },
  parecerReparado: {
    label: 'Parecer técnico de entrega (equipamento reparado)',
    group: 'Documentos',
    rich: false,
    help: 'Vem escrito na janela de entrega da OS e sai no termo de entrega. Dá para mudar na hora.',
    default: 'Declaro estar recebendo materiais constantes nesta Ordem de Serviço devidamente reparados.',
  },
  parecerRecusado: {
    label: 'Parecer técnico de entrega (orçamento reprovado)',
    group: 'Documentos',
    rich: false,
    help: 'Vem escrito quando a OS é recusada e o equipamento é devolvido sem reparo. Sai no termo de devolução.',
    default: 'Declaro estar recebendo materiais constantes nesta Ordem de Serviço exatamente como entreguei para orçamento.',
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
      'Olá, {cliente}! Aqui é da {empresa}.\n\nPassando para saber se você conseguiu ver o orçamento da OS nº {os} ({equipamento}).\n\n' +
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
