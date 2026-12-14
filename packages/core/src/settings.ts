import type { SecuritySettingsDTO } from '@enova/contracts';
import type { ActorContext } from './context';
import type { Clock } from './ids';
import type { SettingsRepository, UnitOfWork } from './ports';
import { requirePermission } from './authorization';
import { recordAudit } from './audit';

export const DEFAULT_SECURITY: SecuritySettingsDTO = {
  maxLoginAttempts: 5,
  lockoutMinutes: 15,
  idleLockMinutes: 30,
};

export async function readSecurity(repo: SettingsRepository): Promise<SecuritySettingsDTO> {
  const stored = await repo.get<Partial<SecuritySettingsDTO>>('security');
  return { ...DEFAULT_SECURITY, ...(stored ?? {}) };
}

export class SettingsService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
  ) {}

  async getSecurity(ctx: ActorContext): Promise<SecuritySettingsDTO> {
    requirePermission(ctx, 'configuracoes.visualizar');
    return readSecurity(this.uow.read.settings);
  }

  async updateSecurity(ctx: ActorContext, input: SecuritySettingsDTO): Promise<SecuritySettingsDTO> {
    requirePermission(ctx, 'configuracoes.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await readSecurity(repos.settings);
      await repos.settings.set('security', input, { actorId: ctx.userId, deviceId: ctx.deviceId, at });
      await recordAudit(repos, ctx, at, {
        action: 'configuracoes.seguranca',
        entity: 'settings',
        entityId: 'security',
        summary: 'Alterou as configurações de segurança.',
        details: { before, after: input },
      });
      return input;
    });
  }
}
