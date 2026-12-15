import { describe, expect, it } from 'vitest';
import { fillTemplate, richTextToWhatsApp, schemas, SYSTEM_TEXTS } from '@enova/contracts';
import { AppError } from '@enova/core';
import { setup, withAdmin } from './helpers';

describe('textos padrão', () => {
  it('lê o original, grava personalizado, volta ao original e registra na auditoria', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    let t = await env.texts.get(ctx);
    expect(t.values.formasPagamento).toBe(SYSTEM_TEXTS.formasPagamento.default);
    expect(t.custom).toEqual([]);

    t = await env.texts.set(
      ctx,
      schemas['texts.set'].parse({ key: 'taxaAvaliacao', value: '<p><strong>Taxa</strong> de R$ 80</p><script>x</script>' }),
    );
    expect(t.values.taxaAvaliacao).toBe('<p><strong>Taxa</strong> de R$ 80</p>x');
    expect(t.custom).toEqual(['taxaAvaliacao']);

    // termo de garantia usa a mesma chave da tela de Garantias
    await env.texts.set(ctx, schemas['texts.set'].parse({ key: 'termoGarantia', value: 'Garantia de 90 dias para o serviço.' }));
    expect((await env.aftersales.terms(ctx)).terms).toBe('Garantia de 90 dias para o serviço.');

    t = await env.texts.set(ctx, schemas['texts.set'].parse({ key: 'taxaAvaliacao', value: null }));
    expect(t.values.taxaAvaliacao).toBe(SYSTEM_TEXTS.taxaAvaliacao.default);
    expect(t.custom).toEqual(['termoGarantia']);
  });

  it('só quem pode editar configurações altera', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const semPermissao = { ...ctx, role: 'funcionario', permissions: new Set<never>() } as unknown as typeof ctx;
    await expect(env.texts.set(semPermissao, schemas['texts.set'].parse({ key: 'waAbertura', value: 'Oi' }))).rejects.toBeInstanceOf(
      AppError,
    );
  });

  it('marcadores das mensagens e formatação para WhatsApp', () => {
    expect(
      fillTemplate('Olá, {cliente}! OS {os}.\n{valor_a_pagar}\n\n\nFim {desconhecido}', { cliente: 'Ana', os: '5', valor_a_pagar: '' }),
    ).toBe('Olá, Ana! OS 5.\n\nFim {desconhecido}');
    expect(richTextToWhatsApp(SYSTEM_TEXTS.formasPagamento.default)).toBe(
      '*Formas de Pagamento — Enova Informática*\n• À vista: PIX ou dinheiro.\n• Cartão de débito ou crédito (até 12x): Com acréscimo das taxas da maquininha.\n' +
        '*Condições de Pagamento:*\n• Apenas mão de obra: Pago na retirada/entrega do equipamento (ou antecipado, se preferir).\n' +
        '• Serviços com troca de peças: O valor das peças deve ser pago antecipadamente para realizarmos a compra.\n' +
        '• Pagamento total no cartão (peças + serviço): O valor integral deve ser pago antecipadamente para darmos andamento ao pedido das peças.',
    );
  });
});
