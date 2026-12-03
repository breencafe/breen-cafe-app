import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { FinanceDecision, FinanceStatus, financeDecision } from '@/lib/financeAccess';
import type { FinanceMe } from '@/lib/types';
import { useAuth } from './Auth';

interface Ctx { status: FinanceStatus; me: FinanceMe | null; decision: FinanceDecision; error: string | null; retry: () => void }
const C = createContext<Ctx>({ status: 'idle', me: null, decision: 'denied', error: null, retry: () => {} });
export const useFinanceAccess = () => useContext(C);

/** Asks the database "may this person use Finance?" for every signed-in staff member. Nothing is cached: a revoked permission applies at the next check. */
export function FinanceAccessProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [status, setStatus] = useState<FinanceStatus>('idle');
  const [me, setMe] = useState<FinanceMe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const uid = user?.id; const role = user?.role;

  useEffect(() => {
    if (!uid || !role || role === 'client') { setStatus('idle'); setMe(null); setError(null); return; }
    let alive = true;
    setStatus('loading');
    api.financeMe()
      .then((r) => { if (alive) { setMe(r); setStatus('ready'); setError(null); } })
      .catch((e) => { if (alive) { setMe(null); setStatus('error'); setError(e instanceof Error ? e.message : 'Could not check Finance access'); } });
    return () => { alive = false; };
  }, [uid, role, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const value = useMemo(() => ({ status, me, error, retry, decision: financeDecision(role, status, me) }), [status, me, error, retry, role]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
