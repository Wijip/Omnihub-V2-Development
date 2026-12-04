import fs from 'fs';
import path from 'path';

export const ALLOWED_RESOLUTION_KEYS = ['144p', '240p', '360p', '480p', '720p', '1080p', '1440p'] as const;
export type ResolutionKey = (typeof ALLOWED_RESOLUTION_KEYS)[number];

export interface ResolutionSettingItem {
  active: boolean;
  width: number;
  height: number;
  videoBitrate: string;
  audioBitrate: string;
  label?: string;
}

export interface ResolutionProfile {
  name: ResolutionKey;
  label: string;
  width: number;
  height: number;
  bitrate: string;
  maxrate: string;
  bufsize: string;
  cq: number;
  audioBitrate: string;
}

export const RESOLUTION_PROFILES: Record<ResolutionKey, ResolutionProfile> = {
  '1440p': { name: '1440p', label: '2K (1440p)', width: 2560, height: 1440, bitrate: '6000k', maxrate: '9000k', bufsize: '12000k', cq: 24, audioBitrate: '192k' },
  '1080p': { name: '1080p', label: '1080p (Full HD)', width: 1920, height: 1080, bitrate: '2500k', maxrate: '3500k', bufsize: '5000k', cq: 26, audioBitrate: '128k' },
  '720p': { name: '720p', label: '720p (HD)', width: 1280, height: 720, bitrate: '1200k', maxrate: '1800k', bufsize: '2500k', cq: 28, audioBitrate: '128k' },
  '480p': { name: '480p', label: '480p (SD)', width: 854, height: 480, bitrate: '600k', maxrate: '900k', bufsize: '1200k', cq: 30, audioBitrate: '96k' },
  '360p': { name: '360p', label: '360p', width: 640, height: 360, bitrate: '350k', maxrate: '500k', bufsize: '700k', cq: 32, audioBitrate: '96k' },
  '240p': { name: '240p', label: '240p', width: 426, height: 240, bitrate: '200k', maxrate: '300k', bufsize: '400k', cq: 34, audioBitrate: '64k' },
  '144p': { name: '144p', label: '144p', width: 256, height: 144, bitrate: '100k', maxrate: '150k', bufsize: '200k', cq: 36, audioBitrate: '64k' },
};

export interface EncodingSettings {
  maxUploadSizeGB: number;
  engine?: 'gpu' | 'cpu';
  storageQuotaGB?: number | null;
  '144p': ResolutionSettingItem;
  '240p': ResolutionSettingItem;
  '360p': ResolutionSettingItem;
  '480p': ResolutionSettingItem;
  '720p': ResolutionSettingItem;
  '1080p': ResolutionSettingItem;
  '1440p': ResolutionSettingItem;
  [key: string]: any;
}

export const DEFAULT_ENCODING_SETTINGS: EncodingSettings = {
  maxUploadSizeGB: 5,
  storageQuotaGB: null,
  '144p': { active: false, width: 256, height: 144, videoBitrate: '300k', audioBitrate: '64k' },
  '240p': { active: false, width: 426, height: 240, videoBitrate: '600k', audioBitrate: '64k' },
  '360p': { active: true, width: 640, height: 360, videoBitrate: '1000k', audioBitrate: '96k' },
  '480p': { active: true, width: 854, height: 480, videoBitrate: '1500k', audioBitrate: '128k' },
  '720p': { active: true, width: 1280, height: 720, videoBitrate: '4000k', audioBitrate: '128k' },
  '1080p': { active: true, width: 1920, height: 1080, videoBitrate: '8000k', audioBitrate: '192k' },
  '1440p': { active: false, width: 2560, height: 1440, videoBitrate: '12000k', audioBitrate: '192k', label: '2K' },
};

export function isValidResolutionKey(key: string): key is ResolutionKey {
  return (ALLOWED_RESOLUTION_KEYS as readonly string[]).includes(key);
}

/**
 * Menggabungkan settings yang dimuat dari disk dengan default terbaru
 * sehingga file lama tanpa `1440p` tetap kompatibel mundur.
 */
export function mergeWithDefaultEncodingSettings(loaded: any): EncodingSettings {
  const merged: any = {
    maxUploadSizeGB: typeof loaded?.maxUploadSizeGB === 'number' && loaded.maxUploadSizeGB > 0
      ? loaded.maxUploadSizeGB
      : DEFAULT_ENCODING_SETTINGS.maxUploadSizeGB,
  };
  if (loaded?.engine === 'gpu' || loaded?.engine === 'cpu') {
    merged.engine = loaded.engine;
  }
  merged.storageQuotaGB =
    typeof loaded?.storageQuotaGB === 'number' && loaded.storageQuotaGB > 0
      ? loaded.storageQuotaGB
      : null;
  for (const key of ALLOWED_RESOLUTION_KEYS) {
    const def = DEFAULT_ENCODING_SETTINGS[key];
    const inc = loaded?.[key];
    merged[key] = {
      ...def,
      ...(inc && typeof inc === 'object' ? inc : {}),
      active: typeof inc?.active === 'boolean' ? inc.active : def.active,
    };
  }
  return merged as EncodingSettings;
}

export function getActiveResolutionsMap(settings: EncodingSettings): Record<ResolutionKey, boolean> {
  const map: any = {};
  for (const key of ALLOWED_RESOLUTION_KEYS) {
    map[key] = Boolean(settings?.[key]?.active);
  }
  return map as Record<ResolutionKey, boolean>;
}

/**
 * Validasi whitelist kunci resolusi & memastikan minimal 1 resolusi aktif.
 */
export function validateResolutionsInput(
  resolutions: unknown
): { valid: boolean; normalized?: Partial<Record<ResolutionKey, boolean>>; error?: string } {
  if (!resolutions || typeof resolutions !== 'object' || Array.isArray(resolutions)) {
    return { valid: false, error: 'Format resolusi harus berupa objek key-boolean.' };
  }

  const entries = Object.entries(resolutions as Record<string, unknown>);
  if (entries.length === 0) {
    return { valid: false, error: 'Minimal 1 resolusi encoding harus aktif.' };
  }

  const normalized: Partial<Record<ResolutionKey, boolean>> = {};
  for (const [key, val] of entries) {
    if (!isValidResolutionKey(key)) {
      return {
        valid: false,
        error: `Resolusi tidak valid: "${key}". Resolusi yang diizinkan: ${ALLOWED_RESOLUTION_KEYS.join(', ')}.`,
      };
    }
    if (typeof val !== 'boolean') {
      return { valid: false, error: `Nilai resolusi "${key}" harus berupa boolean.` };
    }
    normalized[key] = val;
  }

  return { valid: true, normalized };
}

export function applyResolutionsUpdate(
  settings: EncodingSettings,
  resolutions: Partial<Record<ResolutionKey, boolean>>
): { ok: boolean; error?: string } {
  const simulatedActive: Record<string, boolean> = getActiveResolutionsMap(settings);
  for (const [key, active] of Object.entries(resolutions)) {
    if (isValidResolutionKey(key) && typeof active === 'boolean') {
      simulatedActive[key] = active;
    }
  }

  const anyActive = ALLOWED_RESOLUTION_KEYS.some((k) => simulatedActive[k] === true);
  if (!anyActive) {
    return { ok: false, error: 'Minimal 1 resolusi encoding harus tetap aktif.' };
  }

  for (const key of ALLOWED_RESOLUTION_KEYS) {
    if (typeof resolutions[key] === 'boolean') {
      settings[key].active = resolutions[key]!;
    }
  }
  return { ok: true };
}

export function loadUnifiedEncodingSettings(
  encodingSettingsPath: string,
  omnihubConfigPath: string
): EncodingSettings {
  let rawEncoding: any = {};
  if (fs.existsSync(encodingSettingsPath)) {
    try {
      rawEncoding = JSON.parse(fs.readFileSync(encodingSettingsPath, 'utf-8'));
    } catch {
      console.error('[SYSTEM] Failed to parse encoding-settings.json, using defaults.');
    }
  }

  const unified = mergeWithDefaultEncodingSettings(rawEncoding);

  // Jika omnihub.config.json belum ada atau belum punya 1440p, sinkronkan dari unified
  // Namun jika encoding-settings.json belum ada dan omnihub.config.json ada, hormati omnihub.config.json
  if (!fs.existsSync(encodingSettingsPath) && fs.existsSync(omnihubConfigPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(omnihubConfigPath, 'utf-8'));
      if (cfg?.resolutions && typeof cfg.resolutions === 'object') {
        const resCheck = validateResolutionsInput(
          Object.fromEntries(
            Object.entries(cfg.resolutions).filter(([k]) => isValidResolutionKey(k))
          )
        );
        if (resCheck.valid) {
          applyResolutionsUpdate(unified, resCheck.normalized);
        }
      }
    } catch {
      /* ignore */
    }
  }

  syncEncodingAndConfigFiles(unified, encodingSettingsPath, omnihubConfigPath);
  return unified;
}

export function syncEncodingAndConfigFiles(
  settings: EncodingSettings,
  encodingSettingsPath: string,
  omnihubConfigPath: string
): void {
  fs.writeFileSync(encodingSettingsPath, JSON.stringify(settings, null, 2));
  const configObj = {
    resolutions: getActiveResolutionsMap(settings),
  };
  fs.writeFileSync(omnihubConfigPath, JSON.stringify(configObj, null, 2));
}

/**
 * Memilih daftar resolusi aktif yang akan di-encode sesuai orientasi sumber
 * tanpa melakukan upscaling paksa, dengan fallback aman ke resolusi aktif terkecil.
 */
export function selectTargetResolutions(
  settings: EncodingSettings,
  effectiveWidth: number,
  effectiveHeight: number
): Array<[ResolutionKey, ResolutionSettingItem]> {
  const activeEntries = ALLOWED_RESOLUTION_KEYS
    .filter((key) => Boolean(settings?.[key]?.active))
    .map((key) => [key, settings[key]] as [ResolutionKey, ResolutionSettingItem]);

  if (activeEntries.length === 0) return [];

  const sourceMinDim = Math.min(effectiveWidth, effectiveHeight);
  if (sourceMinDim <= 0) {
    return activeEntries;
  }

  const filtered = activeEntries.filter(([, cfg]) => cfg.height <= sourceMinDim + 16);
  if (filtered.length > 0) {
    return filtered;
  }

  // Fallback aman ke resolusi aktif terkecil jika seluruh target aktif melebihi resolusi sumber
  const smallest = [...activeEntries].sort((a, b) => a[1].height - b[1].height)[0];
  return smallest ? [smallest] : [];
}

export function getTargetDimensions(profile: ResolutionProfile, isVertical: boolean): { targetW: number; targetH: number } {
  return {
    targetW: isVertical ? profile.height : profile.width,
    targetH: isVertical ? profile.width : profile.height,
  };
}

/**
 * Menghasilkan konten Master HLS Playlist (#EXT-X-STREAM-INF) lengkap dengan bandwidth & dimensi (termasuk 2K).
 */
export function buildMasterHlsPlaylist(
  resolutions: Array<[ResolutionKey, ResolutionSettingItem]>,
  videoId: number | string,
  isVertical: boolean
): string {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3'];
  const sorted = [...resolutions].sort((a, b) => b[1].height - a[1].height);

  for (const [resKey] of sorted) {
    const profile = RESOLUTION_PROFILES[resKey] || RESOLUTION_PROFILES['720p'];
    const { targetW, targetH } = getTargetDimensions(profile, isVertical);
    const vBps = parseInt(profile.bitrate.replace(/[^0-9]/g, ''), 10) * 1000 || 1200000;
    const aBps = parseInt(profile.audioBitrate.replace(/[^0-9]/g, ''), 10) * 1000 || 128000;
    const bandwidth = vBps + aBps;

    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${targetW}x${targetH},NAME="${profile.label}"`);
    lines.push(`/processed/processed-${videoId}-${resKey}.mp4`);
  }

  return lines.join('\n') + '\n';
}

export function parseResolutionHeight(res: string | number): number {
  const num = parseInt(String(res).replace(/[^0-9]/g, ''), 10);
  return isNaN(num) ? 0 : num;
}
