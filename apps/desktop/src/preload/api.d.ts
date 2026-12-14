import type { Result } from '@enova/contracts';

declare global {
  interface Window {
    enova: {
      call(name: string, input?: unknown): Promise<Result<unknown>>;
      desktop(name: string, arg?: unknown): Promise<Result<unknown>>;
    };
  }
}
export {};
