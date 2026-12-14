import { useState } from 'react';
import { onlyDigits, type CepDTO } from '@enova/contracts';
import { call } from './api';
import { notify } from './notify';

/** Busca de endereço pelo CEP (ViaCEP). Sem internet, avisa para preencher manualmente. */
export function useCep() {
  const [loading, setLoading] = useState(false);
  const lookup = async (cep: string): Promise<CepDTO | null> => {
    const digits = onlyDigits(cep);
    if (digits.length !== 8) {
      notify.warn('Informe os 8 dígitos do CEP.');
      return null;
    }
    setLoading(true);
    try {
      const r = await call('cep.lookup', { cep: digits });
      notify.ok('Endereço preenchido pelo CEP. Confira e informe o número.');
      return r;
    } catch (e) {
      notify.error(e);
      return null;
    } finally {
      setLoading(false);
    }
  };
  return { lookup, loading };
}
