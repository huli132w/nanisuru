import { FriendsIcon } from '../components/Icons';

export function FriendsPage() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-20 border-b border-stone-200/75 bg-[#faf8f5]/92 px-4 py-4 backdrop-blur-md">
        <h1 className="text-lg font-extrabold tracking-tight text-stone-900">好友圈</h1>
        <p className="text-[11px] text-stone-500">熟人私密圈名單管理</p>
      </header>

      <main className="flex flex-1 flex-col justify-center px-4 py-8">
        <section className="rounded-3xl border border-dashed border-stone-300 bg-white/80 px-6 py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50 text-orange-500">
            <FriendsIcon className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-base font-bold text-stone-800">好友管理頁建置中</h2>
          <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-stone-500">
            下一階段將補齊輸入好友代碼加好友、待確認好友邀請審核，以及快速邀約熟人名單功能。
          </p>
        </section>
      </main>
    </div>
  );
}
