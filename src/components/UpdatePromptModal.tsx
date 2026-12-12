import { useEffect } from 'react';
import { useAppUpdate } from '../contexts/UpdateContext';
import { formatBytes } from '../lib/appUpdater';
import { DownloadIcon, XIcon } from './Icons';

export function UpdatePromptModal() {
  const {
    installed,
    availableUpdate,
    dialogOpen,
    dialogPhase,
    progress,
    errorMessage,
    dismissUpdateDialog,
    startDownloadAndInstall,
    cancelDownload,
    requestPermissionAndInstall,
    retryInstallCachedApk,
    openFallbackDownload,
  } = useAppUpdate();

  useEffect(() => {
    if (!dialogOpen) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && dialogPhase !== 'downloading') {
        dismissUpdateDialog();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [dialogOpen, dialogPhase, dismissUpdateDialog]);

  if (!dialogOpen || !availableUpdate) {
    return null;
  }

  const apkSizeLabel = formatBytes(availableUpdate.apkSizeBytes);
  const progressPercent =
    progress && progress.percent >= 0 ? Math.min(100, Math.max(0, progress.percent)) : null;
  const downloadedLabel = progress ? formatBytes(progress.downloadedBytes) : '';
  const totalLabel =
    progress && progress.totalBytes > 0 ? formatBytes(progress.totalBytes) : apkSizeLabel;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 px-4 py-6 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-update-modal-title"
      onClick={() => {
        if (dialogPhase !== 'downloading') {
          dismissUpdateDialog();
        }
      }}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-3xl border border-stone-200/90 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-stone-100 bg-orange-50/70 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-orange-500 text-white shadow-xs">
              <DownloadIcon className="h-5 w-5" />
            </span>
            <div>
              <h2
                id="app-update-modal-title"
                className="text-base font-extrabold tracking-tight text-stone-900"
              >
                {dialogPhase === 'downloading'
                  ? '正在下載新版本'
                  : dialogPhase === 'needs_permission'
                    ? '需要安裝權限'
                    : dialogPhase === 'installer_launched'
                      ? '準備安裝更新'
                      : dialogPhase === 'error'
                        ? '更新發生問題'
                        : '發現新版本'}
              </h2>
              <p className="mt-0.5 text-xs font-medium text-stone-600">
                v{installed.version || '0.0.0'} →{' '}
                <span className="font-bold text-orange-700">v{availableUpdate.version}</span>
                {apkSizeLabel ? ` · ${apkSizeLabel}` : ''}
              </p>
            </div>
          </div>

          {dialogPhase !== 'downloading' && (
            <button
              type="button"
              onClick={dismissUpdateDialog}
              aria-label="關閉視窗"
              className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-stone-500 transition hover:bg-white/80 hover:text-stone-800"
            >
              <XIcon className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="space-y-4 px-5 py-4">
          {dialogPhase === 'prompt' && (
            <>
              <p className="text-sm leading-relaxed text-stone-700">
                有新的 Nanisuru 版本可供更新，是否要立即下載並安裝？直接覆蓋更新不會清除登入狀態與資料。
              </p>

              {availableUpdate.notes && (
                <div className="rounded-2xl border border-stone-200/80 bg-stone-50 p-3">
                  <p className="text-[11px] font-bold text-stone-500">更新內容</p>
                  <div className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-stone-700">
                    {availableUpdate.notes}
                  </div>
                </div>
              )}

              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={dismissUpdateDialog}
                  className="inline-flex cursor-pointer items-center justify-center rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-semibold text-stone-600 transition hover:bg-stone-100"
                >
                  稍後再說
                </button>
                <button
                  type="button"
                  onClick={() => void startDownloadAndInstall()}
                  className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-2xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-orange-600 active:scale-[0.98]"
                >
                  <DownloadIcon className="h-4 w-4" />
                  <span>立即更新</span>
                </button>
              </div>
            </>
          )}

          {dialogPhase === 'downloading' && (
            <>
              <p className="text-xs leading-relaxed text-stone-600">
                正在從 GitHub Releases 下載安裝檔，完成後會自動開啟 Android 安裝視窗，請保持網路連線。
              </p>

              <div className="space-y-2">
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-stone-100">
                  <div
                    className={`h-full rounded-full bg-orange-500 transition-all duration-150 ${
                      progressPercent === null ? 'w-1/2 animate-pulse' : ''
                    }`}
                    style={
                      progressPercent !== null ? { width: `${progressPercent}%` } : undefined
                    }
                  />
                </div>
                <div className="flex items-center justify-between text-xs font-medium text-stone-600">
                  <span>
                    {downloadedLabel
                      ? totalLabel
                        ? `${downloadedLabel} / ${totalLabel}`
                        : downloadedLabel
                      : '準備下載中…'}
                  </span>
                  <span className="font-bold text-orange-600">
                    {progressPercent !== null ? `${progressPercent}%` : '下載中…'}
                  </span>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => void cancelDownload()}
                  className="inline-flex cursor-pointer items-center justify-center rounded-2xl border border-stone-200 bg-white px-4 py-2 text-xs font-semibold text-stone-600 transition hover:bg-stone-100"
                >
                  取消下載
                </button>
              </div>
            </>
          )}

          {dialogPhase === 'needs_permission' && (
            <>
              <p className="text-sm leading-relaxed text-stone-700">
                安裝檔已下載完成！首次透過 App 內更新需要授權 Android 允許 <strong>Nanisuru</strong>{' '}
                安裝應用程式，開啟後返回即可直接安裝。
              </p>

              {errorMessage && (
                <p
                  role="alert"
                  className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800"
                >
                  {errorMessage}
                </p>
              )}

              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={dismissUpdateDialog}
                  className="inline-flex cursor-pointer items-center justify-center rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-semibold text-stone-600 transition hover:bg-stone-100"
                >
                  稍後安裝
                </button>
                <button
                  type="button"
                  onClick={() => void requestPermissionAndInstall()}
                  className="inline-flex cursor-pointer items-center justify-center rounded-2xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-orange-600 active:scale-[0.98]"
                >
                  前往開啟權限
                </button>
              </div>
            </>
          )}

          {dialogPhase === 'installer_launched' && (
            <>
              <p className="text-sm leading-relaxed text-stone-700">
                已開啟系統安裝視窗，請在畫面中點擊 <strong>「更新」</strong> 完成升級。若不小心關閉安裝視窗，可點下方按鈕重新開啟。
              </p>

              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={dismissUpdateDialog}
                  className="inline-flex cursor-pointer items-center justify-center rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-semibold text-stone-600 transition hover:bg-stone-100"
                >
                  關閉
                </button>
                <button
                  type="button"
                  onClick={() => void retryInstallCachedApk()}
                  className="inline-flex cursor-pointer items-center justify-center rounded-2xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-orange-600 active:scale-[0.98]"
                >
                  重新開啟安裝視窗
                </button>
              </div>
            </>
          )}

          {dialogPhase === 'error' && (
            <>
              <p
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs leading-relaxed font-medium text-rose-700"
              >
                {errorMessage || '下載更新失敗，請稍後再試。'}
              </p>

              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => void openFallbackDownload()}
                  className="inline-flex cursor-pointer items-center justify-center rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-100"
                >
                  改用瀏覽器下載
                </button>
                <button
                  type="button"
                  onClick={() => void startDownloadAndInstall()}
                  className="inline-flex cursor-pointer items-center justify-center rounded-2xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-orange-600 active:scale-[0.98]"
                >
                  重新下載
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
