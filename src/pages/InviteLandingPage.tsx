import { Link, useParams } from 'react-router-dom';
import { SparklePinIcon } from '../components/Icons';
import { useAuth } from '../contexts/AuthContext';

export function InviteLandingPage() {
  const { code } = useParams<{ code: string }>();
  const { user } = useAuth();

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[#faf8f5] px-5 py-10 text-stone-900">
      <div className="w-full max-w-sm rounded-3xl border border-stone-200/90 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50 text-orange-500">
          <SparklePinIcon className="h-6 w-6" />
        </div>

        <h1 className="mt-4 text-lg font-extrabold tracking-tight text-stone-900">收到揪團邀請！</h1>
        <p className="mt-1.5 text-xs leading-relaxed text-stone-500">
          邀請落點預覽與一鍵加入流程將於下一階段補齊（呼叫 <code className="rounded bg-stone-100 px-1 py-0.5 text-[11px]">preview_event_by_code</code> 與 <code className="rounded bg-stone-100 px-1 py-0.5 text-[11px]">join_event_by_code</code>）。
        </p>

        <div className="mt-4 rounded-2xl bg-stone-50 px-4 py-3">
          <p className="text-[11px] font-medium text-stone-400">邀請代碼</p>
          <p className="mt-0.5 font-mono text-base font-bold tracking-widest text-stone-800">
            {code ?? '—'}
          </p>
        </div>

        <div className="mt-5 flex flex-col gap-2">
          {user ? (
            <Link
              to="/"
              className="w-full rounded-2xl bg-stone-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-stone-800"
            >
              回到大公布欄
            </Link>
          ) : (
            <Link
              to={`/login?redirect=${encodeURIComponent(`/invite/${code ?? ''}`)}`}
              className="w-full rounded-2xl bg-orange-500 px-4 py-3 text-sm font-semibold text-white transition hover:bg-orange-600"
            >
              先登入 Google 帳號
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
