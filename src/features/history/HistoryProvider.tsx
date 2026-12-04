import { createContext, useContext, useState, type ReactNode } from 'react';

import { getSupabase } from '@/lib/supabase/client';
import { createSupabaseRpc } from '@/lib/supabase/rpc';

import { createHistoryService, type HistoryService } from './history-service';

const HistoryServiceContext = createContext<HistoryService | null>(null);

/** Entrega un servicio ya creado. `AppHistoryProvider` crea el real; las pruebas, uno falso. */
export function HistoryServiceProvider({
  service,
  children,
}: {
  service: HistoryService;
  children: ReactNode;
}) {
  return (
    <HistoryServiceContext.Provider value={service}>{children}</HistoryServiceContext.Provider>
  );
}

export function useHistoryService(): HistoryService {
  const service = useContext(HistoryServiceContext);
  if (!service) {
    throw new Error('useHistoryService solo se puede usar dentro de HistoryServiceProvider');
  }
  return service;
}

/** El servicio de la app. El cliente se busca al llamar, no al montar. */
export function AppHistoryProvider({ children }: { children: ReactNode }) {
  const [service] = useState(() =>
    createHistoryService((name, args) => createSupabaseRpc(getSupabase().client)(name, args)),
  );
  return <HistoryServiceProvider service={service}>{children}</HistoryServiceProvider>;
}
