import { describe, expect, it } from 'vitest';
import { companyInputSchema, isValidCnpj, isValidCpf } from '@enova/contracts';
import { AppError } from '@enova/core';
import { setup, withAdmin } from './helpers';

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof AppError ? e.code : String(e);
  }
};

const base = () =>
  companyInputSchema.parse({
    legalName: 'Enova Informática LTDA',
    tradeName: 'Enova Informática',
    document: '11.222.333/0001-81',
    phone: '(11) 3333-4444',
    whatsapp: '(11) 98888-7777',
    email: 'contato@enovainformatica.com.br',
    cep: '01001-000',
    street: 'Praça da Sé',
    number: '100',
    district: 'Sé',
    city: 'São Paulo',
    state: 'sp',
    brandColor: '#1A963D',
    documentPreferences: { defaultObservations: 'Equipamentos não retirados em 90 dias serão descartados conforme a lei.' },
  });

describe('validações', () => {
  it('confere CPF e CNPJ', () => {
    expect(isValidCpf('529.982.247-25')).toBe(true);
    expect(isValidCpf('111.111.111-11')).toBe(false);
    expect(isValidCnpj('11.222.333/0001-81')).toBe(true);
    expect(isValidCnpj('11.222.333/0001-82')).toBe(false);
  });

  it('recusa documento, UF, CEP, e-mail e cor inválidos', () => {
    const r = companyInputSchema.safeParse({
      legalName: 'X Ltda',
      document: '123',
      state: 'XX',
      cep: '123',
      email: 'nao-e-email',
      brandColor: 'verde',
      documentPreferences: {},
    });
    expect(r.success).toBe(false);
    const paths = r.error!.issues.map((i) => i.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['document', 'state', 'cep', 'email', 'brandColor']));
  });

  it('guarda só os dígitos e normaliza a UF', () => {
    const v = base();
    expect(v.document).toBe('11222333000181');
    expect(v.cep).toBe('01001000');
    expect(v.state).toBe('SP');
  });
});

describe('Dados da Empresa', () => {
  it('somente quem tem permissão altera', async () => {
    const env = setup();
    const { ctx: admin } = await withAdmin(env);
    await env.users.create(admin, {
      name: 'Maria',
      username: 'maria',
      email: null,
      role: 'funcionario',
      password: 'Senha1234',
      permissions: ['configuracoes.visualizar'],
    });
    const s = await env.auth.login({ login: 'maria', password: 'Senha1234', keepConnected: false });
    const { ctx: maria } = await env.auth.resolve(s.token);
    expect(await code(env.company.update(maria, base()))).toBe('FORBIDDEN');
    expect(await code(env.company.get(maria))).toBe('OK');
    expect(await code(env.company.update(admin, base()))).toBe('OK');
  });

  it('registra auditoria com os campos alterados', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await env.company.update(ctx, base());
    await env.company.update(ctx, { ...base(), phone: '1133335555' });
    const audit = await env.audit.list(ctx, { limit: 10, offset: 0, action: 'empresa' });
    expect(audit.items[0]!.summary).toContain('1 campo');
  });

  it('substituir a logo mantém a anterior no histórico', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await env.company.update(ctx, base());
    const first = await env.company.setAsset(ctx, 'logo', 'C:/logo-antiga.png');
    const second = await env.company.setAsset(ctx, 'logo', 'C:/logo-nova.png');
    expect(second.assets.logo!.id).not.toBe(first.assets.logo!.id);
    const rows = env.opened.sqlite.prepare("select active from company_assets where kind = 'logo' order by created_at").all() as {
      active: number;
    }[];
    expect(rows.map((r) => r.active)).toEqual([0, 1]);
    expect(env.files.files.size).toBe(2);
  });

  it('marca exibida antes do login vem dos dados cadastrados', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    expect((await env.company.branding()).companyName).toBeNull();
    await env.company.update(ctx, base());
    await env.company.setAsset(ctx, 'logo', 'C:/logo.png');
    const b = await env.company.branding();
    expect(b.companyName).toBe('Enova Informática');
    expect(b.brandColor).toBe('#1A963D');
    expect(b.logoDataUrl).toMatch(/^data:image\/png;base64,/);
  });
});

describe('documentos emitidos', () => {
  it('exige Dados da Empresa antes de emitir', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    expect(await code(env.documents.issue(ctx, { docType: 'teste', folder: 'Documentos', title: 'Teste', bodyHtml: '<p>x</p>' }))).toBe(
      'INVALID_STATE',
    );
  });

  it('guarda cópia congelada da empresa: alterações futuras não mudam o documento', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await env.company.update(ctx, base());
    await env.company.setAsset(ctx, 'logo', 'C:/logo-2026.png');
    const doc = await env.documents.issue(ctx, {
      docType: 'os',
      folder: 'OrdensServico',
      title: 'Ordem de Serviço',
      subtitle: 'Nº 1',
      bodyHtml: '<p>corpo</p>',
    });

    await env.company.update(ctx, { ...base(), tradeName: 'Enova Nova Marca', phone: '1140000000' });
    await env.company.setAsset(ctx, 'logo', 'C:/logo-2027.png');

    const stored = await env.uow.read.documents.findById(doc.id);
    const snap = stored!.companySnapshot as typeof doc.snapshot;
    expect(snap.profile.tradeName).toBe('Enova Informática');
    expect(snap.profile.phone).toBe('1133334444');
    expect(snap.assets.logo!.relativePath).toBe(doc.snapshot.assets.logo!.relativePath);
    // O PDF gerado continua no arquivo, com o mesmo hash registrado.
    expect(env.files.files.has(doc.relativePath)).toBe(true);
    // E o arquivo da logo antiga não foi apagado, então o documento pode ser reproduzido.
    expect(env.files.files.has(doc.snapshot.assets.logo!.relativePath)).toBe(true);
  });

  it('o modelo usa logo, dados, observações e assinaturas conforme as preferências', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await env.company.update(ctx, base());
    await env.company.setAsset(ctx, 'logo', 'C:/logo.png');
    await env.documents.preview(ctx);
    const html = env.pdf.last;
    expect(html).toContain('Enova Informática');
    expect(html).toContain('CNPJ 11.222.333/0001-81');
    expect(html).toContain('(11) 98888-7777');
    expect(html).toContain('data:image/png;base64');
    expect(html).toContain('descartados conforme a lei');
    expect(html).toContain('Assinatura do cliente');

    await env.company.update(ctx, {
      ...base(),
      documentPreferences: { ...base().documentPreferences, logoInHeader: false, customerSignature: false, companyDataPosition: 'rodape' },
    });
    await env.documents.preview(ctx);
    expect(env.pdf.last).not.toContain('alt="Logo"');
    expect(env.pdf.last).not.toContain('Assinatura do cliente');
  });

  it('escapa textos para não quebrar o documento', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await env.company.update(ctx, { ...base(), tradeName: '<script>alert(1)</script>' });
    await env.documents.preview(ctx);
    expect(env.pdf.last).not.toContain('<script>');
  });
});

describe('dashboard', () => {
  it('mostra alertas reais e nenhum indicador sem dados', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const s = await env.dashboard.summary(ctx);
    expect(s.alerts.map((a) => a.title)).toEqual(['Dados da Empresa não cadastrados', 'Nenhum backup feito']);
    expect(s.sections.find((x) => x.key === 'financeiro')!.available).toBe(true); // financeiro entregue na Etapa 8
    expect(s.finance).toMatchObject({ receivedTodayCents: 0, payableCents: 0, overduePayableCount: 0 });
    await env.company.update(ctx, base());
    expect((await env.dashboard.summary(ctx)).alerts.map((a) => a.title)).toContain('Logo não cadastrada');
  });

  it('funcionário sem permissão não vê alertas administrativos', async () => {
    const env = setup();
    const { ctx: admin } = await withAdmin(env);
    await env.users.create(admin, {
      name: 'Maria',
      username: 'maria',
      email: null,
      role: 'funcionario',
      password: 'Senha1234',
      permissions: [],
    });
    const s = await env.auth.login({ login: 'maria', password: 'Senha1234', keepConnected: false });
    const { ctx } = await env.auth.resolve(s.token);
    expect((await env.dashboard.summary(ctx)).alerts).toEqual([]);
  });
});
