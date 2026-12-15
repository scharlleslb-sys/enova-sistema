import { describe, expect, it } from 'vitest';
import {
  companyInputSchema,
  customerInputSchema,
  equipmentInputSchema,
  richTextToHtml,
  richTextToPlain,
  sanitizeRichText,
  schemas,
} from '@enova/contracts';
import { setup, withAdmin } from './helpers';

describe('laudo técnico com formatação', () => {
  it('mantém só negrito, itálico, sublinhado, listas e tamanhos permitidos', () => {
    const dirty =
      '<p>Placa <strong>queimada</strong> <em>perto</em> <u>do</u> <span style="font-size: 18px; color: red">CI</span><script>alert(1)</script><img src=x onerror=alert(1)></p><p onclick="x()">ok <span style="font-size: 99px">grande</span></p>';
    expect(sanitizeRichText(dirty)).toBe(
      '<p>Placa <strong>queimada</strong> <em>perto</em> <u>do</u> <span style="font-size: 18px">CI</span>alert(1)</p><p>ok <span>grande</span></p>',
    );
    // cor da letra, realce e alinhamento: só valores seguros
    expect(
      sanitizeRichText(
        '<p style="text-align: center; position: fixed">A <span style="color: #c92a2a; font-size: 16px">vermelho</span> <mark data-color="#d3f9d8" style="background-color: #d3f9d8; color: inherit">verde</mark> <span style="color: url(javascript:x)">x</span> <mark style="background-color: expression(1)">y</mark></p>',
      ),
    ).toBe(
      '<p style="text-align: center">A <span style="font-size: 16px; color: #c92a2a">vermelho</span> <mark style="background-color: #d3f9d8; color: inherit">verde</mark> <span>x</span> <mark style="background-color: #fff3bf; color: inherit">y</mark></p>',
    );
    expect(richTextToPlain('<p>Linha <strong>1</strong></p><ul><li>a &amp; b</li></ul>')).toBe('Linha 1\na & b');
    // texto antigo (simples) continua funcionando
    expect(richTextToHtml('a < b\nc')).toBe('a &lt; b<br/>c');
    // editor vazio vira "sem laudo"
    const id = '0190f5c2-0000-7000-8000-000000000000';
    expect(
      schemas['orders.updateTexts'].parse({ id, version: 1, reportedDefect: 'Não liga', diagnosis: '<p></p>', notes: null }).diagnosis,
    ).toBeNull();
  });

  it('no PDF a avaliação visual vem antes do laudo, com a formatação', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await env.company.update(ctx, companyInputSchema.parse({ legalName: 'Enova Informática LTDA', documentPreferences: {} }));
    const c = await env.customers.create(ctx, schemas['customers.create'].parse({ data: customerInputSchema.parse({ name: 'Ana' }) }));
    const e = await env.equipment.create(ctx, equipmentInputSchema.parse({ customerId: c.id, type: 'notebook', brand: 'Dell' }));
    const os = await env.orders.open(
      ctx,
      schemas['orders.open'].parse({
        customerId: c.id,
        equipmentId: e.id,
        reportedDefect: 'Não liga.',
        inspection: { generalCondition: 'bom', items: [], accessories: [] },
      }),
    );
    const saved = await env.orders.updateTexts(
      ctx,
      schemas['orders.updateTexts'].parse({
        id: os.id,
        version: os.version,
        reportedDefect: 'Não liga.',
        diagnosis: '<p>Curto no <strong>CI de carga</strong>.</p>',
        notes: null,
      }),
    );
    expect(saved.diagnosis).toBe('<p>Curto no <strong>CI de carga</strong>.</p>');
    const d = await env.orders.get(ctx, os.id);
    expect(d.events.find((x) => x.kind === 'diagnostico')?.after).toBe('Curto no CI de carga.');
    await env.orders.print(ctx, os.id);
    const html = env.pdf.last!;
    expect(html).toContain('<strong>CI de carga</strong>');
    expect(html.indexOf('Avaliação visual e estado físico')).toBeLessThan(html.indexOf('Laudo técnico'));

    // Laudo técnico em PDF próprio
    const f1 = await env.orders.printReport(ctx, os.id);
    // Nome do arquivo: Laudo-OS-<nº>-<primeiro nome>; de novo ganha "-2"
    expect(f1.relativePath).toMatch(new RegExp(`^Laudos/\\d{4}/Laudo-OS-${os.number}-Ana\\.pdf$`));
    expect((await env.orders.printReport(ctx, os.id)).relativePath).toMatch(new RegExp(`Laudo-OS-${os.number}-Ana-2\\.pdf$`));
    const laudo = env.pdf.last!;
    expect(laudo).not.toContain('Serviços previstos');
    expect(laudo).not.toContain('Peças e produtos');
    expect(laudo).toContain('<strong>CI de carga</strong>');
    expect(laudo).toContain('OS nº <strong>' + os.number + '</strong>');
    expect(laudo.indexOf('Avaliação visual e estado físico')).toBeLessThan(laudo.indexOf('Laudo técnico</h3>'));
    const after = await env.orders.get(ctx, os.id);
    expect(after.events.some((x) => x.summary === `Emitiu o PDF do laudo técnico da OS nº ${os.number}.`)).toBe(true);
  });

  it('não gera o laudo em PDF sem laudo escrito', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const c = await env.customers.create(ctx, schemas['customers.create'].parse({ data: customerInputSchema.parse({ name: 'Bia' }) }));
    const e = await env.equipment.create(ctx, equipmentInputSchema.parse({ customerId: c.id, type: 'notebook', brand: 'Dell' }));
    const os = await env.orders.open(
      ctx,
      schemas['orders.open'].parse({
        customerId: c.id,
        equipmentId: e.id,
        reportedDefect: 'Não liga.',
        inspection: { generalCondition: 'bom', items: [], accessories: [] },
      }),
    );
    await expect(env.orders.printReport(ctx, os.id)).rejects.toThrow('Escreva e salve o laudo técnico');
  });
});

describe('acessórios: bateria', () => {
  it('aceita bateria interna, externa ou sem bateria, mas só uma', () => {
    const id = '0190f5c2-0000-7000-8000-000000000000';
    const base = { equipmentId: id, generalCondition: 'bom', items: [] };
    expect(
      schemas['inspections.create'].safeParse({ ...base, accessories: [{ key: 'bateria_interna' }, { key: 'carregador' }] }).success,
    ).toBe(true);
    expect(schemas['inspections.create'].safeParse({ ...base, accessories: [{ key: 'sem_bateria' }] }).success).toBe(true);
    const r = schemas['inspections.create'].safeParse({ ...base, accessories: [{ key: 'bateria_interna' }, { key: 'bateria_externa' }] });
    expect(r.success).toBe(false);
  });
});
