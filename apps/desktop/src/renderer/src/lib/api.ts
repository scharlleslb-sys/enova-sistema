import type { ErrorPayload, OperationInput, OperationName, OperationOutput, Result } from '@enova/contracts';

export class ApiError extends Error {
  constructor(public readonly payload: ErrorPayload) {
    super(payload.message);
  }
  get code() {
    return this.payload.code;
  }
}

/** Chama uma operação do sistema. Lança ApiError com a mensagem pronta para o usuário. */
export async function call<N extends OperationName>(name: N, input?: OperationInput<N>): Promise<OperationOutput<N>> {
  const r = (await window.enova.call(name, input)) as Result<OperationOutput<N>>;
  if (!r.ok) {
    if (r.error.code === 'UNAUTHENTICATED' || r.error.code === 'LOCKED') window.dispatchEvent(new CustomEvent('enova:session-changed'));
    throw new ApiError(r.error);
  }
  return r.data;
}

export async function desktop<T>(name: string, arg?: unknown): Promise<T> {
  const r = (await window.enova.desktop(name, arg)) as Result<T>;
  if (!r.ok) throw new ApiError(r.error);
  return r.data;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return 'Ocorreu um erro inesperado.';
}
