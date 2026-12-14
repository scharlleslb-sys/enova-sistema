import { describe, expect, it } from 'vitest';
import {
  companyInputSchema,
  customerInputSchema,
  equipmentInputSchema,
  inspectionInputSchema,
  schemas,
  type Permission,
} from '@enova/contracts';
import { AppError } from '@enova/core';
import { setup, withAdmin, type Env } from './helpers';

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof AppError ? e.code : String(e);
  }
};

const joao = (extra: Record<string, unknown> = {}) =>
  customerInputSchema.parse({
    kind: 'pf',
    name: 'João da Silva',
    document: '529.982.247-25',
    phone: '(11) 98765-4321',
    email: 'joao@exemplo.com',
    cep: '01001-000',
    city: 'São Paulo',
    state: 'sp',
    ...extra,
  });

const newCustomer = (env: Env, ctx: Parameters<Env['customers']['create']>[0], data = joao(), confirm = false) =>
  env.customers.create(ctx, schemas['customers.create'].parse({ data, confirmDuplicates: confirm }));

const notebook = (customerId: string, extra: Record<string, unknown> = {}) =>
  equipmentInputSchema.parse({
    customerId,
    type: 'notebook',
    brand: 'Dell',
    model: 'Inspiron 15',
    serialNumber: 'ABC123',
    cpu: 'i5',
    ram: '8 GB',
    gpu: 'MX',
    ...extra,
  });

async function employee(env: Env, admin: Parameters<Env['customers']['create']>[0], permissions: Permission[]) {
  await env.users.create(admin, { name: 'Maria', username: 'maria', email: null, role: 'funcionario', password: 'Senha1234', permissions });
  const s = await env.auth.login({ login: 'maria', password: 'Senha1234', keepConnected: false });
  return (await env.auth.resolve(s.token)).ctx;
}

describe('validações de cliente e equipamento', () => {
  it('confere CPF para pessoa física e CNPJ para jurídica', () => {
    expect(customerInputSchema.safeParse({ kind: 'pf', name: 'Ana', document: '111.111.111-11' }).success).toBe(false);
    expect(customerInputSchema.safeParse({ kind: 'pj', name: 'Loja X', document: '529.982.247-25' }).success).toBe(false);
    expect(customerInputSchema.safeParse({ kind: 'pj', name: 'Loja X', document: '11.222.333/0001-81' }).success).toBe(true);
    expect(customerInputSchema.safeParse({ kind: 'pf', name: 'Ana', phone: '1199' }).success).toBe(false);
  });

  it('guarda só dígitos e descarta campos que não pertencem ao tipo do equipamento', () => {
    const c = joao();
    expect(c.document).toBe('52998224725');
    expect(c.phone).toBe('11987654321');
    const e = notebook('0190f5c2-0000-7000-8000-000000000000');
    expect(e.gpu).toBeNull(); // notebook comum não tem placa de vídeo dedicada no cadastro
    expect(e.cpu).toBe('i5');
    const console = equipmentInputSchema.parse({
      customerId: '0190f5c2-0000-7000-8000-000000000000',
      type: 'console',
      brand: 'Sony',
      cpu: 'x',
      storage: '1 TB',
    });
    expect(console.cpu).toBeNull();
    expect(console.storage).toBe('1 TB');
  });

  it('exige alguma identificação no equipamento', () => {
    expect(equipmentInputSchema.safeParse({ customerId: '0190f5c2-0000-7000-8000-000000000000', type: 'outro' }).success).toBe(false);
  });

  it('avaliação: "Outros" precisa de descrição e itens não se repetem', () => {
    const id = '0190f5c2-0000-7000-8000-000000000000';
    expect(inspectionInputSchema.safeParse({ equipmentId: id, generalCondition: 'bom', items: [{ key: 'outros' }] }).success).toBe(false);
    expect(
      inspectionInputSchema.safeParse({ equipmentId: id, generalCondition: 'bom', items: [{ key: 'riscos' }, { key: 'riscos' }] }).success,
    ).toBe(false);
    expect(inspectionInputSchema.safeParse({ equipmentId: id, items: [] }).success).toBe(false); // estado geral obrigatório
  });
});

describe('clientes', () => {
  it('cadastra, pesquisa por nome sem acento, documento e telefone', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await newCustomer(env, ctx);
    await newCustomer(env, ctx, joao({ name: 'Ana Pereira', document: null, phone: '1133334444', email: null }));
    const s = (query: string) => env.customers.list(ctx, { query, limit: 50, offset: 0 }).then((r) => r.items.map((i) => i.name));
    expect(await s('joao')).toEqual(['João da Silva']);
    expect(await s('SILVA')).toEqual(['João da Silva']);
    expect(await s('529.982')).toEqual(['João da Silva']);
    expect(await s('3333-4444')).toEqual(['Ana Pereira']);
    expect(await s('')).toEqual(['Ana Pereira', 'João da Silva']);
  });

  it('bloqueia CPF repetido e pede confirmação para telefone ou nome iguais', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await newCustomer(env, ctx);
    // mesmo CPF: nunca
    expect(await code(newCustomer(env, ctx, joao({ name: 'Outro Nome', phone: null, email: null }), true))).toBe('CONFLICT');
    // mesmo telefone: pede confirmação
    const parente = joao({ name: 'Maria da Silva', document: null, email: null });
    try {
      await newCustomer(env, ctx, parente);
      throw new Error('deveria pedir confirmação');
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      const d = (e as AppError).details as { kind: string; duplicates: { name: string; reasons: string[] }[] };
      expect(d.kind).toBe('possible_duplicates');
      expect(d.duplicates[0]).toMatchObject({ name: 'João da Silva', reasons: ['telefone'] });
    }
    // confirmado: grava
    expect(await code(newCustomer(env, ctx, parente, true))).toBe('OK');
    // mesmo nome sem acento também é sinalizado
    const dups = await env.customers.findDuplicates(ctx, schemas['customers.findDuplicates'].parse({ name: 'joao da silva' }));
    expect(dups.map((d) => d.reasons)).toEqual([['nome']]);
  });

  it('edita com controle de versão e registra os campos alterados no histórico', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const c = await newCustomer(env, ctx);
    const upd = (version: number, data = joao({ phone: '11911112222' })) =>
      env.customers.update(ctx, schemas['customers.update'].parse({ id: c.id, version, data }));
    const saved = await upd(c.version);
    expect(saved.phone).toBe('11911112222');
    expect(saved.version).toBe(2);
    // alguém salvou antes: versão antiga é recusada
    expect(await code(upd(1))).toBe('CONFLICT');
    const h = await env.customers.history(ctx, c.id);
    expect(h[0]!.summary).toBe('Alterou telefone do cliente João da Silva.');
    expect(h.at(-1)!.summary).toBe('Cadastrou o cliente João da Silva.');
    const changes = env.opened.sqlite.prepare("select count(*) n from change_log where entity='customers' and entity_id=?").get(c.id) as {
      n: number;
    };
    expect(changes.n).toBe(2);
  });

  it('não exclui cliente com equipamento; exclusão é lógica', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const c = await newCustomer(env, ctx);
    const e = await env.equipment.create(ctx, notebook(c.id));
    expect(await code(env.customers.remove(ctx, c.id))).toBe('INVALID_STATE');
    await env.equipment.remove(ctx, e.id);
    expect(await code(env.customers.remove(ctx, c.id))).toBe('OK');
    expect(await code(env.customers.get(ctx, c.id))).toBe('NOT_FOUND');
    const row = env.opened.sqlite.prepare('select deleted_at from customers where id=?').get(c.id) as { deleted_at: string };
    expect(row.deleted_at).toBeTruthy();
    // o documento fica livre para um novo cadastro
    expect(await code(newCustomer(env, ctx))).toBe('OK');
  });

  it('respeita as permissões no backend', async () => {
    const env = setup();
    const { ctx: admin } = await withAdmin(env);
    const c = await newCustomer(env, admin);
    const maria = await employee(env, admin, ['clientes.visualizar']);
    expect(await code(env.customers.list(maria, undefined))).toBe('OK');
    expect(await code(newCustomer(env, maria, joao({ name: 'Novo', document: null, phone: null, email: null })))).toBe('FORBIDDEN');
    expect(await code(env.customers.remove(maria, c.id))).toBe('FORBIDDEN');
    expect(await code(env.equipment.create(maria, notebook(c.id)))).toBe('FORBIDDEN');
    // sem permissão de equipamentos, a ficha do cliente não lista os equipamentos
    await env.equipment.create(admin, notebook(c.id));
    const detail = await env.customers.get(maria, c.id);
    expect(detail.equipment).toEqual([]);
    expect(detail.customer.equipmentCount).toBe(1);
  });
});

describe('equipamentos', () => {
  it('vários equipamentos por cliente, pesquisa e transferência registrada nos dois históricos', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const a = await newCustomer(env, ctx);
    const b = await newCustomer(env, ctx, joao({ name: 'Beatriz Souza', document: null, phone: null, email: null }));
    const e1 = await env.equipment.create(ctx, notebook(a.id));
    await env.equipment.create(
      ctx,
      equipmentInputSchema.parse({ customerId: a.id, type: 'console', brand: 'Sony', model: 'PlayStation 5' }),
    );
    expect((await env.customers.get(ctx, a.id)).equipment).toHaveLength(2);
    expect((await env.equipment.list(ctx, { query: 'abc123', limit: 50, offset: 0 })).items.map((i) => i.id)).toEqual([e1.id]);
    expect((await env.equipment.list(ctx, { query: 'beatriz', limit: 50, offset: 0 })).total).toBe(0);
    expect((await env.equipment.list(ctx, { type: 'console', limit: 50, offset: 0 })).total).toBe(1);

    await env.equipment.update(ctx, schemas['equipment.update'].parse({ id: e1.id, version: e1.version, data: notebook(b.id) }));
    expect((await env.equipment.get(ctx, e1.id)).equipment.customerName).toBe('Beatriz Souza');
    expect((await env.customers.history(ctx, a.id)).map((h) => h.summary)).toContain(
      'Equipamento Notebook Dell Inspiron 15 transferido para Beatriz Souza.',
    );
    expect((await env.customers.history(ctx, b.id)).map((h) => h.summary)).toContain(
      'Transferiu o equipamento Notebook Dell Inspiron 15 de João da Silva para Beatriz Souza.',
    );
  });

  it('avaliação visual grava só o observado e entra no histórico', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const c = await newCustomer(env, ctx);
    const e = await env.equipment.create(ctx, notebook(c.id));
    await env.equipment.addInspection(
      ctx,
      inspectionInputSchema.parse({
        equipmentId: e.id,
        generalCondition: 'regular',
        items: [{ key: 'riscos', note: 'tampa' }, { key: 'parafusos' }],
        accessories: [{ key: 'carregador', note: 'original Dell' }],
      }),
    );
    const d = await env.equipment.get(ctx, e.id);
    expect(d.inspections).toHaveLength(1);
    expect(d.inspections[0]).toMatchObject({
      generalCondition: 'regular',
      items: [
        { key: 'riscos', note: 'tampa' },
        { key: 'parafusos', note: null },
      ],
      accessories: [{ key: 'carregador', note: 'original Dell' }],
      inspectedByName: 'Administrador',
    });
    expect((await env.equipment.history(ctx, e.id))[0]!.summary).toBe(
      'Registrou avaliação visual de Notebook Dell Inspiron 15: estado regular; observado: riscos, parafusos ausentes.',
    );
  });

  it('fotos: adicionar, descrever, substituir preservando a anterior, excluir e relatório', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const c = await newCustomer(env, ctx);
    const e = await env.equipment.create(ctx, notebook(c.id));
    const added = await env.equipment.addPhotos(
      ctx,
      schemas['photos.add'].parse({ equipmentId: e.id, filePaths: ['/a.jpg', '/b.jpg'], category: 'tela', description: 'Tela trincada' }),
    );
    expect(added).toHaveLength(2);
    expect(added[0]!.thumbDataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect([...env.files.files.keys()].filter((k) => k.startsWith(`Fotografias/Equipamentos/${e.id}/`))).toHaveLength(4); // foto + miniatura

    await env.equipment.updatePhoto(
      ctx,
      schemas['photos.update'].parse({ id: added[0]!.id, category: 'avarias', description: 'Canto quebrado' }),
    );
    const replaced = await env.equipment.replacePhoto(ctx, { id: added[1]!.id, filePath: '/c.jpg' });
    expect(replaced.category).toBe('tela');
    const old = env.opened.sqlite.prepare('select deleted_at from photos where id=?').get(added[1]!.id) as { deleted_at: string };
    expect(old.deleted_at).toBeTruthy();
    expect(env.files.files.has(`Fotografias/Equipamentos/${e.id}/${added[1]!.id}.jpg`)).toBe(true); // arquivo antigo preservado

    const detail = await env.equipment.get(ctx, e.id);
    expect(detail.photos.map((p) => [p.category, p.description])).toEqual([
      ['avarias', 'Canto quebrado'],
      ['tela', 'Tela trincada'],
    ]);
    expect(detail.equipment.photoCount).toBe(2);
    expect((await env.equipment.photoImage(ctx, replaced.id)).dataUrl).toMatch(/^data:image\/jpeg/);

    expect(await code(env.equipment.photoReport(ctx, e.id))).toBe('INVALID_STATE'); // sem Dados da Empresa
    await env.company.update(ctx, companyInputSchema.parse({ legalName: 'Enova Informática LTDA', documentPreferences: {} }));
    const issued = await env.equipment.photoReport(ctx, e.id);
    expect(issued.relativePath).toMatch(/^Relatorios\/\d{4}\/relatorio-fotografico-/);
    expect(env.pdf.last).toContain('Relatório fotográfico');
    expect(env.pdf.last).toContain('Canto quebrado');
    expect(env.pdf.last).toContain('João da Silva');

    await env.equipment.removePhoto(ctx, replaced.id);
    expect((await env.equipment.get(ctx, e.id)).photos).toHaveLength(1);
  });

  it('relatório sem fotos é recusado; foto inválida não grava nada', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const c = await newCustomer(env, ctx);
    const e = await env.equipment.create(ctx, notebook(c.id));
    expect(await code(env.equipment.photoReport(ctx, e.id))).toBe('INVALID_STATE');
    await expect(
      env.equipment.addPhotos(
        ctx,
        schemas['photos.add'].parse({ equipmentId: e.id, filePaths: ['/ok.jpg', '/x.txt'], category: 'outros' }),
      ),
    ).rejects.toThrow();
    expect((await env.equipment.get(ctx, e.id)).photos).toHaveLength(0);
  });

  it('excluir equipamento exclui as fotos logicamente e mantém os arquivos', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const c = await newCustomer(env, ctx);
    const e = await env.equipment.create(ctx, notebook(c.id));
    await env.equipment.addPhotos(ctx, schemas['photos.add'].parse({ equipmentId: e.id, filePaths: ['/a.jpg'], category: 'completo' }));
    await env.equipment.remove(ctx, e.id);
    const n = env.opened.sqlite.prepare('select count(*) n from photos where equipment_id=? and deleted_at is not null').get(e.id) as {
      n: number;
    };
    expect(n.n).toBe(1);
    expect((await env.customers.history(ctx, c.id))[0]!.summary).toBe(
      'Excluiu o equipamento Notebook Dell Inspiron 15 de João da Silva (e 1 foto(s)).',
    );
  });
});
