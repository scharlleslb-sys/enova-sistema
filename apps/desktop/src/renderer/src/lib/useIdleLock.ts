import { useEffect } from 'react';
import { call } from './api';

/** Bloqueia a tela após o tempo configurado sem uso do teclado ou mouse. */
export function useIdleLock(minutes: number, onLocked: () => void) {
  useEffect(() => {
    if (!minutes) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(
        async () => {
          await call('auth.lock').catch(() => undefined);
          onLocked();
        },
        minutes * 60 * 1000,
      );
    };
    const events = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [minutes, onLocked]);
}
