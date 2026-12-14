import { v7 as uuidv7 } from 'uuid';

/** Identificadores UUID v7: únicos entre dispositivos e ordenáveis pelo tempo. */
export const newId = (): string => uuidv7();

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };
