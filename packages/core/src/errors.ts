import type { ErrorCode, ErrorPayload } from '@enova/contracts';

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }

  toPayload(): ErrorPayload {
    return { code: this.code, message: this.message, details: this.details };
  }
}

export const errors = {
  validation: (message: string, details?: unknown) => new AppError('VALIDATION', message, details),
  unauthenticated: (message = 'Sessão expirada. Entre novamente.') => new AppError('UNAUTHENTICATED', message),
  forbidden: (message = 'Você não tem permissão para esta operação.') => new AppError('FORBIDDEN', message),
  notFound: (what: string) => new AppError('NOT_FOUND', `${what} não encontrado.`),
  conflict: (message: string) => new AppError('CONFLICT', message),
  locked: (message: string, details?: unknown) => new AppError('LOCKED', message, details),
  invalidState: (message: string) => new AppError('INVALID_STATE', message),
};
