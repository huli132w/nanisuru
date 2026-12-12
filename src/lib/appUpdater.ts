import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

const DEFAULT_GITHUB_REPO = 'huli132w/nanisuru';
const GITHUB_API_BASE = 'https://api.github.com/repos';

export interface DownloadProgressEvent {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}

interface ApkUpdaterPlugin {
  canInstallPackages(): Promise<{ granted: boolean }>;
  openInstallPermissionSettings(): Promise<{ granted: boolean }>;
  downloadAndInstall(options: {
    url: string;
    fileName?: string;
  }): Promise<{ status: 'installer_launched' | 'needs_permission' | 'cancelled'; fileName?: string }>;
  installDownloadedApk(): Promise<{ status: 'installer_launched' | 'needs_permission' }>;
  cancelDownload(): Promise<{ cancelled: boolean }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: DownloadProgressEvent) => void,
  ): Promise<PluginListenerHandle>;
}

const ApkUpdater = registerPlugin<ApkUpdaterPlugin>('ApkUpdater');

export interface InstalledAppVersion {
  version: string;
  build: string;
  isNativeAndroid: boolean;
}

export interface ReleaseUpdateInfo {
  tagName: string;
  version: string;
  releaseName: string;
  notes: string;
  publishedAt: string | null;
  releasePageUrl: string;
  apkUrl: string | null;
  apkFileName: string | null;
  apkSizeBytes: number | null;
}

export interface UpdateCheckResult {
  currentVersion: string;
  currentBuild: string;
  latest: ReleaseUpdateInfo;
  hasUpdate: boolean;
}

interface GitHubReleaseAsset {
  name?: string;
  size?: number;
  browser_download_url?: string;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  assets?: GitHubReleaseAsset[];
}

export function isAndroidNativeApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function getGitHubRepo(): string {
  const configured = import.meta.env.VITE_GITHUB_REPO?.trim();
  return configured && configured.includes('/') ? configured : DEFAULT_GITHUB_REPO;
}

export function getReleasesPageUrl(): string {
  return `https://github.com/${getGitHubRepo()}/releases/latest`;
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^[vV]/, '');
}

interface ParsedSemver {
  parts: number[];
  prerelease: string | null;
}

function parseSemver(raw: string): ParsedSemver | null {
  const normalized = normalizeVersion(raw);
  const match = normalized.match(/^(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/);
  if (!match) {
    return null;
  }
  const parts = match[1].split('.').map((segment) => Number.parseInt(segment, 10));
  if (parts.some((n) => Number.isNaN(n))) {
    return null;
  }
  return {
    parts,
    prerelease: match[2] ?? null,
  };
}

/**
 * Returns > 0 if versionA > versionB, < 0 if versionA < versionB, 0 if equal.
 */
export function compareVersions(versionA: string, versionB: string): number {
  const a = parseSemver(versionA);
  const b = parseSemver(versionB);

  if (!a || !b) {
    return normalizeVersion(versionA).localeCompare(normalizeVersion(versionB), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  }

  const maxLen = Math.max(a.parts.length, b.parts.length);
  for (let i = 0; i < maxLen; i += 1) {
    const left = a.parts[i] ?? 0;
    const right = b.parts[i] ?? 0;
    if (left !== right) {
      return left - right;
    }
  }

  if (a.prerelease === b.prerelease) {
    return 0;
  }
  if (a.prerelease === null) {
    return 1;
  }
  if (b.prerelease === null) {
    return -1;
  }
  return a.prerelease.localeCompare(b.prerelease, undefined, { numeric: true });
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) {
    return '';
  }
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  const kb = bytes / 1024;
  return `${Math.max(1, Math.round(kb))} KB`;
}

export async function getInstalledAppVersion(): Promise<InstalledAppVersion> {
  if (!isAndroidNativeApp()) {
    return {
      version: 'Web / PWA',
      build: '',
      isNativeAndroid: false,
    };
  }

  try {
    const info = await App.getInfo();
    return {
      version: normalizeVersion(info.version || '0.0.0'),
      build: info.build || '',
      isNativeAndroid: true,
    };
  } catch {
    return {
      version: '0.0.0',
      build: '',
      isNativeAndroid: true,
    };
  }
}

export async function checkLatestAndroidRelease(): Promise<UpdateCheckResult> {
  const installed = await getInstalledAppVersion();
  const repo = getGitHubRepo();

  const response = await fetch(`${GITHUB_API_BASE}/${repo}/releases/latest`, {
    headers: {
      Accept: 'application/vnd.github+json',
    },
    cache: 'no-store',
  });

  if (response.status === 404) {
    throw new Error('目前尚未發佈正式版本。');
  }
  if (response.status === 403) {
    throw new Error('檢查更新次數暫時達到上限，請稍後再試或直接前往 Releases 頁面。');
  }
  if (!response.ok) {
    throw new Error(`無法取得最新版本資訊（HTTP ${response.status}）。`);
  }

  const data = (await response.json()) as GitHubReleaseResponse;
  const tagName = data.tag_name?.trim() || '';
  if (!tagName) {
    throw new Error('GitHub 發佈資料格式不完整。');
  }

  const latestVersion = normalizeVersion(tagName);
  const apkAsset = (data.assets ?? []).find(
    (asset) =>
      typeof asset.name === 'string' &&
      asset.name.toLowerCase().endsWith('.apk') &&
      typeof asset.browser_download_url === 'string' &&
      asset.browser_download_url.startsWith('https://'),
  );

  const latest: ReleaseUpdateInfo = {
    tagName,
    version: latestVersion,
    releaseName: data.name?.trim() || `Nanisuru ${tagName}`,
    notes: data.body?.trim() || '',
    publishedAt: data.published_at ?? null,
    releasePageUrl: data.html_url?.trim() || getReleasesPageUrl(),
    apkUrl: apkAsset?.browser_download_url ?? null,
    apkFileName: apkAsset?.name ?? null,
    apkSizeBytes: typeof apkAsset?.size === 'number' ? apkAsset.size : null,
  };

  const hasUpdate = installed.isNativeAndroid
    ? compareVersions(latest.version, installed.version) > 0
    : false;

  return {
    currentVersion: installed.version,
    currentBuild: installed.build,
    latest,
    hasUpdate,
  };
}

export async function startInAppApkUpdate(
  apkUrl: string,
  fileName?: string | null,
  onProgress?: (event: DownloadProgressEvent) => void,
): Promise<'installer_launched' | 'needs_permission' | 'cancelled'> {
  let listener: PluginListenerHandle | null = null;
  if (onProgress) {
    listener = await ApkUpdater.addListener('downloadProgress', onProgress);
  }

  try {
    const result = await ApkUpdater.downloadAndInstall({
      url: apkUrl,
      fileName: fileName ?? undefined,
    });
    return result.status;
  } finally {
    if (listener) {
      await listener.remove();
    }
  }
}

export async function openInstallPermissionSettings(): Promise<boolean> {
  const result = await ApkUpdater.openInstallPermissionSettings();
  return result.granted;
}

export async function installCachedApk(): Promise<'installer_launched' | 'needs_permission'> {
  const result = await ApkUpdater.installDownloadedApk();
  return result.status;
}

export async function cancelInAppApkDownload(): Promise<void> {
  await ApkUpdater.cancelDownload();
}

export async function openExternalUrl(url: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await Browser.open({ url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
