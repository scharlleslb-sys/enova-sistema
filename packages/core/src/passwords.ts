import { hash, verify } from '@node-rs/argon2';

// Argon2id (algorithm 2) com parâmetros recomendados pela OWASP.
const OPTIONS = { algorithm: 2 as const, memoryCost: 19456, timeCost: 2, parallelism: 1 };

export async function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(hashed: string, password: string): Promise<boolean> {
  try {
    return await verify(hashed, password);
  } catch {
    return false;
  }
}

/** Hash usado para comparar senhas de usuários inexistentes e evitar diferença de tempo. */
let dummyHash: Promise<string> | null = null;
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword('enova-dummy-password-1');
  return dummyHash;
}
