import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Permission, SessionDTO, SystemStatusDTO } from '@enova/contracts';
import { call } from './api';

interface SessionState {
  loading: boolean;
  status: SystemStatusDTO | null;
  session: SessionDTO | null;
  refresh(): Promise<void>;
  setSession(s: SessionDTO | null): void;
  can(p: Permission): boolean;
}

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<SystemStatusDTO | null>(null);
  const [session, setSession] = useState<SessionDTO | null>(null);

  const refresh = useCallback(async () => {
    const [st, me] = await Promise.all([call('system.status'), call('auth.me')]);
    setStatus(st);
    setSession(me);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const onChange = () => void refresh();
    window.addEventListener('enova:session-changed', onChange);
    return () => window.removeEventListener('enova:session-changed', onChange);
  }, [refresh]);

  const can = useCallback((p: Permission) => !!session?.permissions.includes(p), [session]);

  return <Ctx.Provider value={{ loading, status, session, refresh, setSession, can }}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error('SessionProvider ausente');
  return v;
}
