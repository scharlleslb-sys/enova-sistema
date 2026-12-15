import { SYSTEM_TEXT_KEYS, SYSTEM_TEXTS, type ParsedInput, type SystemTextKey, type SystemTextsDTO } from '@enova/contracts';
import type { ActorContext } from './context';
import type { Clock } from './ids';
import type { SettingsRepository, UnitOfWork } from './ports';
import { requirePermission } from './authorization';
import { recordAudit } from './audit';

/** Onde cada texto fica gravado. O termo de garantia usa a chave que já existia (Etapa 9). */
const storageKey = (k: SystemTextKey) => (k === 'termoGarantia' ? 'warranty.terms' : `texts.${k}`);

/** Texto em uso: o gravado em Configurações ou o padrão. */
export async function readText(repo: SettingsRepository, key: SystemTextKey): Promise<string> {
  return (await repo.get<string>(storageKey(key))) || SYSTEM_TEXTS[key].default;
}

async function readAll(repo: SettingsRepository) {
  const values = {} as SystemTextsDTO;
  const custom: SystemTextKey[] = [];
  for (const k of SYSTEM_TEXT_KEYS) {
    const v = await repo.get<string>(storageKey(k));
    values[k] = v || SYSTEM_TEXTS[k].default;
    if (v && v !== SYSTEM_TEXTS[k].default) custom.push(k);
  }
  return { values, custom };
}

export class TextsService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
  ) {}

  /** Qualquer usuário logado lê (as mensagens de WhatsApp usam). */
  async get(_ctx: ActorContext) {
    return readAll(this.uow.read.settings);
  }

  async set(ctx: ActorContext, input: ParsedInput<'texts.set'>) {
    requirePermission(ctx, 'configuracoes.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await readText(repos.settings, input.key);
      const value = input.value && input.value !== SYSTEM_TEXTS[input.key].default ? input.value : null;
      await repos.settings.set(storageKey(input.key), value, { actorId: ctx.userId, deviceId: ctx.deviceId, at });
      const after = value ?? SYSTEM_TEXTS[input.key].default;
      if (before !== after)
        await recordAudit(repos, ctx, at, {
          action: 'configuracoes.textos',
          entity: 'settings',
          entityId: storageKey(input.key),
          summary: value
            ? `Alterou o texto padrão "${SYSTEM_TEXTS[input.key].label}".`
            : `Voltou ao texto original "${SYSTEM_TEXTS[input.key].label}".`,
          details: { before, after },
        });
      return readAll(repos.settings);
    });
  }
}
