import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-4 bg-[#faf8f5] px-4 pt-6">
        <div className="flex items-center justify-between">
          <div className="h-7 w-32 animate-pulse rounded-lg bg-stone-200/80" />
          <div className="h-9 w-9 animate-pulse rounded-full bg-stone-200/80" />
        </div>
        <div className="flex gap-2">
          <div className="h-8 w-16 animate-pulse rounded-full bg-stone-200/70" />
          <div className="h-8 w-20 animate-pulse rounded-full bg-stone-200/70" />
          <div className="h-8 w-20 animate-pulse rounded-full bg-stone-200/70" />
        </div>
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            {[140, 160].map((height, idx) => (
              <div
                key={idx}
                style={{ height }}
                className="animate-pulse rounded-2xl border border-stone-200/70 bg-white p-3.5 shadow-xs"
              />
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            {[172, 132].map((height, idx) => (
              <div
                key={idx}
                style={{ height }}
                className="animate-pulse rounded-2xl border border-stone-200/70 bg-white p-3.5 shadow-xs"
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    const redirectTarget = `${location.pathname}${location.search}${location.hash}`;
    const loginUrl =
      redirectTarget && redirectTarget !== '/'
        ? `/login?redirect=${encodeURIComponent(redirectTarget)}`
        : '/login';
    return <Navigate to={loginUrl} replace />;
  }

  return <>{children}</>;
}
