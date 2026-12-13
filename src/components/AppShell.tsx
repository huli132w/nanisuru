import { NavLink, Outlet } from 'react-router-dom';
import { useAppUpdate } from '../contexts/UpdateContext';
import { BulletinIcon, FriendsIcon, SettingsIcon } from './Icons';

const NAV_ITEMS = [
  { to: '/', label: '公布欄', icon: BulletinIcon, end: true },
  { to: '/friends', label: '好友', icon: FriendsIcon, end: false },
  { to: '/settings', label: '設定', icon: SettingsIcon, end: false },
] as const;

export function AppShell() {
  const { availableUpdate } = useAppUpdate();

  return (
    <div className="min-h-dvh bg-[#faf8f5] text-stone-900">
      <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col pb-[calc(4.5rem+env(safe-area-inset-bottom))]">
        <Outlet />
      </div>

      <nav
        aria-label="主導覽"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white pb-safe"
      >
        <div className="mx-auto grid max-w-xl grid-cols-3">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `group flex flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-medium transition-colors ${
                  isActive ? 'text-orange-600' : 'text-stone-500 hover:text-stone-800'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={`relative flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                      isActive ? 'bg-orange-100/90 text-orange-600' : 'group-hover:bg-stone-100'
                    }`}
                  >
                    <Icon className="h-[19px] w-[19px]" />
                    {to === '/settings' && availableUpdate && (
                      <span
                        aria-label="有可用更新"
                        className="absolute top-1 right-2.5 h-2 w-2 rounded-full bg-orange-500 ring-2 ring-white"
                      />
                    )}
                  </span>
                  <span>{label}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
