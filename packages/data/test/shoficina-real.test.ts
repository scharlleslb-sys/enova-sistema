import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cashForecast } from '@enova/core';
import { importShOficina, previewShOficina, readShOficina, registerShFile } from '../src';
import { setup, withAdmin } from './helpers';

/*
 * Roda só com o backup real (dados de clientes não vão para o repositório):
 * SH_DIR=/caminho/da/pasta/extraida npx vitest run test/shoficina-real.test.ts
 */
const dir = process.env.SH_DIR;
const mdbPath = dir ? join(dir, 'C:/SHARMAQ/SHOficina/Dados.MDB') : '';

describe.skipIf(!dir || !existsSync(mdbPath))('importação do backup real do SHOficina', () => {
  it('importa, não duplica ao repetir e deixa as OS encerradas quitadas', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const files = readdirSync(join(dir!, 'Fotos')).map((name) => ({ name, data: readFileSync(join(dir!, 'Fotos', name)) }));
    const snap = readShOficina(readFileSync(mdbPath), files);
    const preview = previewShOficina(env.opened.db, snap);
    expect(preview.existing.orders).toBe(0);
    const ictx = { userId: ctx.userId, userName: ctx.userName, deviceId: env.deviceId, now: new Date('2026-12-15T15:00:00Z') };
    const t0 = Date.now();
    const res = importShOficina(env.opened, snap, ictx);
    console.log(
      'tempo',
      Date.now() - t0,
      'ms',
      JSON.stringify(res.created),
      JSON.stringify(res.skipped),
      res.warnings,
      res.fileTasks.length,
    );
    for (const task of res.fileTasks)
      registerShFile(
        env.opened.db,
        task,
        { relativePath: `x/${task.file.name}`, mimeType: 'image/jpeg', sizeBytes: task.file.data.length, sha256: 'x' },
        ictx,
      );
    const again = importShOficina(env.opened, snap, ictx);
    expect(again.created).toEqual([]);
    expect(again.fileTasks).toEqual([]);

    const forecast = await env.uow.run((repos) => cashForecast(repos));
    console.log('previsão', JSON.stringify(forecast.items.map((i) => [i.orderNumber, i.balanceCents])));
    expect(forecast.items.map((i) => i.orderNumber)).toEqual(expect.arrayContaining([572, 587]));
    // Nenhuma OS encerrada fica com saldo: todas as que aparecem na previsão estão em aberto.
    const open = new Set(previewShOficina(env.opened.db, snap).openOrders.map((o) => o.number));
    for (const i of forecast.items) expect(open.has(i.orderNumber)).toBe(true);
    const ov = await env.finance.overview(ctx, { from: '2025-01-01', to: '2025-12-31' } as never);
    console.log('2025', JSON.stringify(ov).slice(0, 600));
  }, 120_000);
});
