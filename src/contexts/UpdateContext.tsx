import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  cancelInAppApkDownload,
  checkLatestAndroidRelease,
  getInstalledAppVersion,
  installCachedApk,
  isAndroidNativeApp,
  openExternalUrl,
  openInstallPermissionSettings,
  startInAppApkUpdate,
  type DownloadProgressEvent,
  type InstalledAppVersion,
  type ReleaseUpdateInfo,
} from '../lib/appUpdater';

const DISMISSED_VERSION_STORAGE_KEY = 'nanisuru:dismissed-update-version';

export type UpdateDialogPhase =
  | 'prompt'
  | 'downloading'
  | 'needs_permission'
  | 'installer_launched'
  | 'error';

export type ManualCheckOutcome =
  | { kind: 'update_available'; latest: ReleaseUpdateInfo }
  | { kind: 'up_to_date'; currentVersion: string; latestVersion: string }
  | { kind: 'error'; message: string };

interface UpdateContextValue {
  installed: InstalledAppVersion;
  checking: boolean;
  availableUpdate: ReleaseUpdateInfo | null;
  lastCheckedAt: Date | null;
  dialogOpen: boolean;
  dialogPhase: UpdateDialogPhase;
  progress: DownloadProgressEvent | null;
  errorMessage: string | null;
  checkForUpdates: (options?: { manual?: boolean }) => Promise<ManualCheckOutcome | null>;
  openUpdateDialog: () => void;
  dismissUpdateDialog: () => void;
  startDownloadAndInstall: () => Promise<void>;
  cancelDownload: () => Promise<void>;
  requestPermissionAndInstall: () => Promise<void>;
  retryInstallCachedApk: () => Promise<void>;
  openFallbackDownload: () => Promise<void>;
}

const UpdateContext = createContext<UpdateContextValue | null>(null);

function getDismissedVersion(): string | null {
  try {
    return window.sessionStorage.getItem(DISMISSED_VERSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function setDismissedVersion(version: string): void {
  try {
    window.sessionStorage.setItem(DISMISSED_VERSION_STORAGE_KEY, version);
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [installed, setInstalled] = useState<InstalledAppVersion>(() => ({
    version: isAndroidNativeApp() ? '' : 'Web / PWA',
    build: '',
    isNativeAndroid: isAndroidNativeApp(),
  }));
  const [checking, setChecking] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<ReleaseUpdateInfo | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogPhase, setDialogPhase] = useState<UpdateDialogPhase>('prompt');
  const [progress, setProgress] = useState<DownloadProgressEvent | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const checkingRef = useRef(false);
  const autoCheckedRef = useRef(false);

  useEffect(() => {
    let active = true;
    void getInstalledAppVersion().then((info) => {
      if (active) {
        setInstalled(info);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const checkForUpdates = useCallback(
    async (options?: { manual?: boolean }): Promise<ManualCheckOutcome | null> => {
      const manual = Boolean(options?.manual);
      if (!isAndroidNativeApp()) {
        return null;
      }
      if (checkingRef.current) {
        return null;
      }

      checkingRef.current = true;
      setChecking(true);
      try {
        const result = await checkLatestAndroidRelease();
        setInstalled({
          version: result.currentVersion,
          build: result.currentBuild,
          isNativeAndroid: true,
        });
        setLastCheckedAt(new Date());

        if (result.hasUpdate) {
          setAvailableUpdate(result.latest);
          const dismissed = getDismissedVersion();
          if (manual || dismissed !== result.latest.version) {
            setDialogPhase('prompt');
            setProgress(null);
            setErrorMessage(null);
            setDialogOpen(true);
          }
          return { kind: 'update_available', latest: result.latest };
        }

        setAvailableUpdate(null);
        return {
          kind: 'up_to_date',
          currentVersion: result.currentVersion,
          latestVersion: result.latest.version,
        };
      } catch (err) {
        const message =
          err instanceof Error && err.message.trim()
            ? err.message
            : '檢查更新時發生錯誤，請確認網路連線後再試。';
        return { kind: 'error', message };
      } finally {
        checkingRef.current = false;
        setChecking(false);
      }
    },
    [],
  );

  // Silent startup check on Android native app.
  useEffect(() => {
    if (!isAndroidNativeApp() || autoCheckedRef.current) {
      return;
    }
    autoCheckedRef.current = true;
    const timer = window.setTimeout(() => {
      void checkForUpdates({ manual: false });
    }, 1200);

    return () => {
      window.clearTimeout(timer);
    };
  }, [checkForUpdates]);

  const openUpdateDialog = useCallback(() => {
    if (!availableUpdate) {
      return;
    }
    setDialogPhase('prompt');
    setProgress(null);
    setErrorMessage(null);
    setDialogOpen(true);
  }, [availableUpdate]);

  const dismissUpdateDialog = useCallback(() => {
    if (dialogPhase === 'downloading') {
      return;
    }
    if (availableUpdate) {
      setDismissedVersion(availableUpdate.version);
    }
    setDialogOpen(false);
  }, [availableUpdate, dialogPhase]);

  const startDownloadAndInstall = useCallback(async () => {
    if (!availableUpdate) {
      return;
    }
    if (!availableUpdate.apkUrl) {
      setErrorMessage('此版本尚未附上 APK 檔案，請稍候幾分鐘再試，或改由 GitHub Releases 下載。');
      setDialogPhase('error');
      return;
    }

    setErrorMessage(null);
    setProgress({
      downloadedBytes: 0,
      totalBytes: availableUpdate.apkSizeBytes ?? -1,
      percent: 0,
    });
    setDialogPhase('downloading');

    try {
      const status = await startInAppApkUpdate(
        availableUpdate.apkUrl,
        availableUpdate.apkFileName,
        (event) => {
          setProgress(event);
        },
      );

      if (status === 'cancelled') {
        setDialogPhase('prompt');
        setProgress(null);
        return;
      }

      if (status === 'needs_permission') {
        setDialogPhase('needs_permission');
        return;
      }

      setDialogPhase('installer_launched');
    } catch (err) {
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : '下載或安裝更新時發生錯誤，請再試一次。';
      setErrorMessage(message);
      setDialogPhase('error');
    }
  }, [availableUpdate]);

  const cancelDownload = useCallback(async () => {
    try {
      await cancelInAppApkDownload();
    } catch {
      // Ignore cancellation errors if stream already closed.
    }
    setDialogPhase('prompt');
    setProgress(null);
  }, []);

  const retryInstallCachedApk = useCallback(async () => {
    setErrorMessage(null);
    try {
      const status = await installCachedApk();
      if (status === 'needs_permission') {
        setDialogPhase('needs_permission');
        return;
      }
      setDialogPhase('installer_launched');
    } catch (err) {
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : '無法開啟系統安裝畫面，請重新下載更新。';
      setErrorMessage(message);
      setDialogPhase('error');
    }
  }, []);

  const requestPermissionAndInstall = useCallback(async () => {
    setErrorMessage(null);
    try {
      const granted = await openInstallPermissionSettings();
      if (!granted) {
        setErrorMessage('尚未開啟「允許安裝未知應用程式」權限，請開啟後再試一次。');
        return;
      }
      await retryInstallCachedApk();
    } catch (err) {
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : '無法開啟權限設定頁，請至系統設定中允許 Nanisuru 安裝應用程式。';
      setErrorMessage(message);
      setDialogPhase('error');
    }
  }, [retryInstallCachedApk]);

  const openFallbackDownload = useCallback(async () => {
    if (!availableUpdate) {
      return;
    }
    await openExternalUrl(availableUpdate.apkUrl ?? availableUpdate.releasePageUrl);
  }, [availableUpdate]);

  const value = useMemo<UpdateContextValue>(
    () => ({
      installed,
      checking,
      availableUpdate,
      lastCheckedAt,
      dialogOpen,
      dialogPhase,
      progress,
      errorMessage,
      checkForUpdates,
      openUpdateDialog,
      dismissUpdateDialog,
      startDownloadAndInstall,
      cancelDownload,
      requestPermissionAndInstall,
      retryInstallCachedApk,
      openFallbackDownload,
    }),
    [
      installed,
      checking,
      availableUpdate,
      lastCheckedAt,
      dialogOpen,
      dialogPhase,
      progress,
      errorMessage,
      checkForUpdates,
      openUpdateDialog,
      dismissUpdateDialog,
      startDownloadAndInstall,
      cancelDownload,
      requestPermissionAndInstall,
      retryInstallCachedApk,
      openFallbackDownload,
    ],
  );

  return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>;
}

export function useAppUpdate(): UpdateContextValue {
  const ctx = useContext(UpdateContext);
  if (!ctx) {
    throw new Error('useAppUpdate must be used inside UpdateProvider');
  }
  return ctx;
}
