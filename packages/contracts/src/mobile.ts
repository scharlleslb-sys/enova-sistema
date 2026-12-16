import { z } from 'zod';

/** Acesso pelo celular: o ENOVA do computador atende o navegador do celular pelo Wi-Fi da loja. */
export const MOBILE_DEFAULT_PORT = 8455;

export interface MobileAccessDTO {
  enabled: boolean;
  port: number;
  /** Endereços para digitar no celular (um por placa de rede do computador). */
  urls: string[];
  running: boolean;
  /** Motivo de o acesso não estar funcionando (porta ocupada, por exemplo). */
  error: string | null;
}

export const mobileSchemas = {
  'mobile.status': z.object({}).optional(),
  'mobile.configure': z.object({
    enabled: z.boolean(),
    port: z.number().int().min(1024, 'Use uma porta entre 1024 e 65535.').max(65535, 'Use uma porta entre 1024 e 65535.'),
  }),
} as const;

export interface MobileOutputs {
  'mobile.status': MobileAccessDTO;
  'mobile.configure': MobileAccessDTO;
}

/** Operações que o celular pode chamar. Todo o resto fica só no computador. */
export const MOBILE_OPERATIONS = [
  'system.status',
  'auth.login',
  'auth.me',
  'auth.logout',
  'company.get',
  'orders.list',
  'orders.counts',
  'orders.get',
  'orders.open',
  'orders.openForEquipment',
  'orders.changeStatus',
  'orders.updateTexts',
  'customers.list',
  'customers.get',
  'customers.create',
  'customers.findDuplicates',
  'equipment.create',
  'equipment.get',
  'photos.image',
] as const;
