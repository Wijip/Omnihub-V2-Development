import fs from 'fs';
import path from 'path';

export const STORAGE_HEALTH_CACHE_TTL_MS = 45_000;
const SAFETY_RESERVE_BYTES = 512 * 1024 * 1024; // 512 MB safety reserve on physical disk
const ONE_GB = 1024 * 1024 * 1024;

export const OMNIHUB_MEDIA_FOLDERS = [
  'processed',
  'uploads',
  'thumbnails',
  'chunks',
  'recordings',
  'deleted',
  'logs',
] as const;

export type StorageHealthStatus = 'healthy' | 'warning_low_space' | 'over_quota';

export interface FolderUsageItem {
  name: string;
  bytes: number;
}

export interface StorageHealthReport {
  status: StorageHealthStatus;
  diskTotalBytes: number;
  diskUsedBytes: number;
  diskFreeBytes: number;
  appUsedBytes: number;
  storageQuotaGB: number | null;
  quotaBytes: number | null;
  effectiveCapacityBytes: number;
  effectiveFreeBytes: number;
  usagePercent: number;
  freePercent: number;
  folders: FolderUsageItem[];
  checkedAt: string;
  cached: boolean;
  cacheTtlSeconds: number;
}

let cachedStorage: { report: StorageHealthReport; quotaKey: string; expiresAt: number } | null = null;

export function invalidateStorageCache(): void {
  cachedStorage = null;
}

async function getDirectorySizeBytes(dirPath: string): Promise<number> {
  try {
    await fs.promises.access(dirPath);
  } catch {
    return 0;
  }

  let total = 0;
  const entries = await fs.promises.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += await getDirectorySizeBytes(fullPath);
    } else if (entry.isFile()) {
      const st = await fs.promises.stat(fullPath).catch(() => null);
      if (st) total += st.size;
    }
  }
  return total;
}

export function computeStorageMetrics(params: {
  diskTotalBytes: number;
  diskFreeBytes: number;
  appUsedBytes: number;
  storageQuotaGB: number | null;
  folders: FolderUsageItem[];
  checkedAt?: string;
}): StorageHealthReport {
  const diskTotalBytes = Math.max(0, params.diskTotalBytes);
  const diskFreeBytes = Math.max(0, params.diskFreeBytes);
  const diskUsedBytes = Math.max(0, diskTotalBytes - diskFreeBytes);
  const appUsedBytes = Math.max(0, params.appUsedBytes);
  const storageQuotaGB =
    typeof params.storageQuotaGB === 'number' && params.storageQuotaGB > 0
      ? params.storageQuotaGB
      : null;

  const quotaBytes = storageQuotaGB !== null ? Math.round(storageQuotaGB * ONE_GB) : null;

  let effectiveCapacityBytes = diskTotalBytes;
  let effectiveFreeBytes = diskFreeBytes;
  let usagePercent = 0;

  if (quotaBytes !== null) {
    effectiveCapacityBytes = quotaBytes;
    const quotaRemaining = Math.max(0, quotaBytes - appUsedBytes);
    const reserve = Math.min(SAFETY_RESERVE_BYTES, Math.floor(diskFreeBytes * 0.1));
    const diskRemaining = Math.max(0, diskFreeBytes - reserve);
    effectiveFreeBytes = Math.min(quotaRemaining, diskRemaining);
    usagePercent = quotaBytes > 0 ? (appUsedBytes / quotaBytes) * 100 : 100;
  } else {
    effectiveCapacityBytes = diskTotalBytes;
    effectiveFreeBytes = diskFreeBytes;
    usagePercent = diskTotalBytes > 0 ? (diskUsedBytes / diskTotalBytes) * 100 : 0;
  }

  const freePercent =
    effectiveCapacityBytes > 0
      ? Math.max(0, Math.min(100, (effectiveFreeBytes / effectiveCapacityBytes) * 100))
      : 0;

  let status: StorageHealthStatus = 'healthy';
  if (usagePercent >= 100 || effectiveFreeBytes <= 0) {
    status = 'over_quota';
  } else if (freePercent <= 5) {
    status = 'warning_low_space';
  }

  return {
    status,
    diskTotalBytes,
    diskUsedBytes,
    diskFreeBytes,
    appUsedBytes,
    storageQuotaGB,
    quotaBytes,
    effectiveCapacityBytes,
    effectiveFreeBytes,
    usagePercent: Number(usagePercent.toFixed(2)),
    freePercent: Number(freePercent.toFixed(2)),
    folders: params.folders,
    checkedAt: params.checkedAt || new Date().toISOString(),
    cached: false,
    cacheTtlSeconds: Math.round(STORAGE_HEALTH_CACHE_TTL_MS / 1000),
  };
}

export async function getStorageHealth(options: {
  forceRefresh?: boolean;
  storageQuotaGB?: number | null;
  rootDir?: string;
} = {}): Promise<StorageHealthReport> {
  const rootDir = options.rootDir || process.cwd();
  const quotaVal = options.storageQuotaGB ?? null;
  const quotaKey = String(quotaVal);
  const now = Date.now();

  if (
    !options.forceRefresh &&
    cachedStorage &&
    cachedStorage.quotaKey === quotaKey &&
    now < cachedStorage.expiresAt
  ) {
    return {
      ...cachedStorage.report,
      cached: true,
    };
  }

  let diskTotalBytes = 0;
  let diskFreeBytes = 0;
  try {
    const statFs = await fs.promises.statfs(rootDir);
    diskTotalBytes = Number(statFs.bsize) * Number(statFs.blocks);
    diskFreeBytes = Number(statFs.bsize) * Number(statFs.bavail);
  } catch (err) {
    console.warn('[STORAGE MONITOR] Failed to read fs.statfs:', err);
  }

  const folderSizes = await Promise.all(
    OMNIHUB_MEDIA_FOLDERS.map(async (folder) => ({
      name: folder,
      bytes: await getDirectorySizeBytes(path.join(rootDir, folder)),
    }))
  );

  const appUsedBytes = folderSizes.reduce((acc, item) => acc + item.bytes, 0);

  const report = computeStorageMetrics({
    diskTotalBytes,
    diskFreeBytes,
    appUsedBytes,
    storageQuotaGB: quotaVal,
    folders: folderSizes,
  });

  cachedStorage = {
    report,
    quotaKey,
    expiresAt: Date.now() + STORAGE_HEALTH_CACHE_TTL_MS,
  };

  return report;
}
