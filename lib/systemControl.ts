import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { Server } from 'socket.io';
import db, { closeDB } from '../src/lib/db';
import { getDatabaseHealth, formatDbBytes } from './databaseHealth';
import { pruneWatchSessionBudgets, getWatchSessionBudgetCount } from './watchTimeGuard';

export interface SystemControlContext {
  server?: http.Server;
  io?: Server;
  nms?: any;
  activeTranscodingJobs?: Map<any, any>;
  transcodeQueue?: any[];
  encodingProgressMap?: Map<string, number>;
  getAppPort?: () => number;
  getRtmpPort?: () => number;
  getNmsHttpPort?: () => number;
  getServerStartedAt?: () => string;
  getGpuProfile?: () => any;
  getHasNVENC?: () => boolean;
  getLiveState?: () => { isStreamActive: boolean; currentStreamKey: string | null; currentLiveVideoId: number | null };
  runArchiveCleanup?: () => Promise<number | void>;
  reconcileQueueZombies?: () => Promise<any>;
  rootDir?: string;
  activeTimers?: NodeJS.Timeout[];
}

let systemContext: SystemControlContext = {};
let isShuttingDown = false;

/**
 * Mendaftarkan dependensi server runtime ke System Control Center.
 */
export function registerSystemControlContext(ctx: SystemControlContext): void {
  systemContext = { ...systemContext, ...ctx };
}

export function getSystemControlContext(): SystemControlContext {
  return systemContext;
}

/**
 * Mengetahui apakah server sedang dalam proses graceful draining / shutdown.
 */
export function isDraining(): boolean {
  return Boolean(isShuttingDown || (global as any).isShuttingDown);
}

export interface SystemCheckResult {
  timestamp: string;
  status: 'healthy' | 'warning' | 'degraded';
  database: {
    connected: boolean;
    latencyMs: number;
    message: string;
    schemaName?: string;
    engineVersion?: string | null;
    totalBytes?: number;
    formattedSize?: string;
    tableCount?: number;
  };
  server: {
    startedAt: string;
    uptimeSeconds: number;
    ports: {
      app: number;
      rtmp: number;
      nmsHttp: number;
    };
    socketClients: number;
    isMaintenance: boolean;
    isShuttingDown: boolean;
  };
  media: {
    isStreamActive: boolean;
    streamKey: string | null;
    activeTranscodes: number;
    queuedTranscodes: number;
    gpu: {
      detected: boolean;
      name: string;
      hasNVENC: boolean;
    };
  };
  memoryAndCaches: {
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
    watchSessionBudgetsCount: number;
    encodingProgressMapCount: number;
  };
  temporaryStorage: {
    chunksCount: number;
    chunksBytes: number;
    logFilesCount: number;
    logFilesBytes: number;
    totalTempBytes: number;
    totalTempMb: string;
  };
}

/**
 * FASE 1.2: Mesin Diagnostik Sistem Terstruktur
 */
export async function runSystemCheck(): Promise<SystemCheckResult> {
  const timestamp = new Date().toISOString();

  // 1. Tes koneksi, latensi & ukuran database non-sensitif (Fase 7)
  const dbHealth = await getDatabaseHealth({ forceRefresh: true });
  const dbConnected = dbHealth.connected;
  const dbLatencyMs = dbHealth.latencyMs ?? 0;
  const dbMessage = dbConnected
    ? `Connected (${dbHealth.schemaName} • ${formatDbBytes(dbHealth.size.totalBytes)} • ${dbHealth.size.tableCount} tables)`
    : (dbHealth.error || 'Database connection error');

  // 2. Metrik Server & Ports
  const startedAt = systemContext.getServerStartedAt?.() || (global as any).SERVER_STARTED_AT || timestamp;
  const uptimeSeconds = Math.floor(process.uptime());
  const appPort = systemContext.getAppPort?.() || (global as any).currentAppPort || 3000;
  const rtmpPort = systemContext.getRtmpPort?.() || (global as any).currentRtmpPort || 1935;
  const nmsHttpPort = systemContext.getNmsHttpPort?.() || (global as any).currentNmsHttpPort || 8005;

  let socketClients = 0;
  if (systemContext.io) {
    try {
      socketClients = systemContext.io.engine?.clientsCount || systemContext.io.sockets?.sockets?.size || 0;
    } catch {
      socketClients = 0;
    }
  }

  // 3. Media & Pipeline
  const liveState = systemContext.getLiveState?.() || {
    isStreamActive: Boolean((global as any).isStreamActive),
    currentStreamKey: (global as any).currentStreamKey || null,
    currentLiveVideoId: (global as any).currentLiveVideoId || null,
  };
  const activeTranscodes = systemContext.activeTranscodingJobs?.size || 0;
  const queuedTranscodes = systemContext.transcodeQueue?.length || 0;
  const gpuProfile = systemContext.getGpuProfile?.() || (global as any).gpuProfile || { detected: false, name: 'None' };
  const hasNVENC = Boolean(systemContext.getHasNVENC?.() ?? (global as any).hasNVENC ?? gpuProfile.detected);

  // 4. Memory & Cache
  const mem = process.memoryUsage();
  const rssMb = Math.round((mem.rss / (1024 * 1024)) * 10) / 10;
  const heapUsedMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;
  const heapTotalMb = Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10;
  const watchSessionBudgetsCount = getWatchSessionBudgetCount();
  const encodingProgressMapCount = systemContext.encodingProgressMap?.size || 0;

  // 5. Temporary Storage Scan
  const rootDir = systemContext.rootDir || process.cwd();
  const chunkDirsToScan = [
    path.join(rootDir, 'chunks'),
    path.join(rootDir, 'uploads', 'chunks')
  ];
  const logsDir = path.join(rootDir, 'logs');

  let chunksCount = 0;
  let chunksBytes = 0;
  for (const chunksDir of chunkDirsToScan) {
    if (fs.existsSync(chunksDir)) {
      try {
        const files = fs.readdirSync(chunksDir);
        for (const file of files) {
          const filePath = path.join(chunksDir, file);
          try {
            const st = fs.statSync(filePath);
            if (st.isFile()) {
              chunksCount++;
              chunksBytes += st.size;
            }
          } catch {}
        }
      } catch {}
    }
  }

  let logFilesCount = 0;
  let logFilesBytes = 0;
  const scanLogFiles = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    try {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        if (file.endsWith('.log') || file.startsWith('ffmpeg-')) {
          const filePath = path.join(dir, file);
          try {
            const st = fs.statSync(filePath);
            if (st.isFile()) {
              logFilesCount++;
              logFilesBytes += st.size;
            }
          } catch {}
        }
      }
    } catch {}
  };

  scanLogFiles(rootDir);
  scanLogFiles(logsDir);

  const totalTempBytes = chunksBytes + logFilesBytes;
  const totalTempMb = (totalTempBytes / (1024 * 1024)).toFixed(2) + ' MB';

  // Overall Health Status
  let status: 'healthy' | 'warning' | 'degraded' = 'healthy';
  if (!dbConnected) {
    status = 'degraded';
  } else if (dbLatencyMs > 250 || heapUsedMb > 1024) {
    status = 'warning';
  }

  return {
    timestamp,
    status,
    database: {
      connected: dbConnected,
      latencyMs: dbLatencyMs,
      message: dbMessage,
      schemaName: dbHealth.schemaName,
      engineVersion: dbHealth.engineVersion,
      totalBytes: dbHealth.size.totalBytes,
      formattedSize: formatDbBytes(dbHealth.size.totalBytes),
      tableCount: dbHealth.size.tableCount,
    },
    server: {
      startedAt,
      uptimeSeconds,
      ports: {
        app: appPort,
        rtmp: rtmpPort,
        nmsHttp: nmsHttpPort,
      },
      socketClients,
      isMaintenance: Boolean((global as any).isMaintenance),
      isShuttingDown: Boolean((global as any).isShuttingDown || isShuttingDown),
    },
    media: {
      isStreamActive: liveState.isStreamActive,
      streamKey: liveState.currentStreamKey,
      activeTranscodes,
      queuedTranscodes,
      gpu: {
        detected: Boolean(gpuProfile.detected),
        name: gpuProfile.name || 'CPU Mode',
        hasNVENC,
      },
    },
    memoryAndCaches: {
      rssMb,
      heapUsedMb,
      heapTotalMb,
      watchSessionBudgetsCount,
      encodingProgressMapCount,
    },
    temporaryStorage: {
      chunksCount,
      chunksBytes,
      logFilesCount,
      logFilesBytes,
      totalTempBytes,
      totalTempMb,
    },
  };
}

export interface CleanupOptions {
  dryRun?: boolean;
  chunkMaxAgeMs?: number; // default 2 jam
  logMaxAgeMs?: number;   // default 24 jam
}

export interface CleanupResult {
  dryRun: boolean;
  cleanedAt: string;
  memory: {
    watchSessionsPruned: number;
    staleProgressEntriesRemoved: number;
  };
  queue?: {
    queueZombiesReconciled: number;
  };
  disk: {
    chunksRemoved: number;
    chunksBytesFreed: number;
    logFilesRemoved: number;
    logBytesFreed: number;
    archiveVideosCleaned: number;
    totalBytesFreed: number;
    totalMegabytesFreed: string;
  };
  details: string[];
}

/**
 * FASE 1.3: Mesin Pembersihan Cache & File Temp Aman
 */
export async function runSystemCleanup(options: CleanupOptions = {}): Promise<CleanupResult> {
  const dryRun = Boolean(options.dryRun);
  const cleanedAt = new Date().toISOString();
  const chunkMaxAgeMs = options.chunkMaxAgeMs ?? 2 * 60 * 60 * 1000; // 2 jam
  const logMaxAgeMs = options.logMaxAgeMs ?? 24 * 60 * 60 * 1000;    // 24 jam
  const details: string[] = [];

  // 1. In-Memory Cache Cleanup
  // a) Watch session budgets
  const watchSessionsPruned = dryRun ? 0 : pruneWatchSessionBudgets(60 * 60 * 1000);
  details.push(`In-Memory Watch Sessions: ${watchSessionsPruned} entri kadaluarsa dibersihkan.`);

  // b) Stale Progress Map
  let staleProgressEntriesRemoved = 0;
  if (systemContext.encodingProgressMap) {
    const activeUploadOrVideoIds = new Set<string>();
    if (systemContext.activeTranscodingJobs) {
      for (const [vidId, job] of systemContext.activeTranscodingJobs.entries()) {
        activeUploadOrVideoIds.add(String(vidId));
        if (job.uploadId) activeUploadOrVideoIds.add(String(job.uploadId));
      }
    }
    if (systemContext.transcodeQueue) {
      for (const job of systemContext.transcodeQueue) {
        if (job.videoId) activeUploadOrVideoIds.add(String(job.videoId));
        if (job.uploadId) activeUploadOrVideoIds.add(String(job.uploadId));
      }
    }

    for (const key of systemContext.encodingProgressMap.keys()) {
      if (!activeUploadOrVideoIds.has(String(key))) {
        staleProgressEntriesRemoved++;
        if (!dryRun) {
          systemContext.encodingProgressMap.delete(key);
        }
      }
    }
    details.push(`Encoding Progress Map: ${staleProgressEntriesRemoved} entri stale dibersihkan.`);
  }

  // 2. Disk Cleanup (Strict Whitelist: chunks/ & ffmpeg-*.log)
  const rootDir = systemContext.rootDir || process.cwd();
  const chunkDirsToScan = [
    path.join(rootDir, 'chunks'),
    path.join(rootDir, 'uploads', 'chunks')
  ];
  const now = Date.now();

  let chunksRemoved = 0;
  let chunksBytesFreed = 0;

  for (const chunksDir of chunkDirsToScan) {
    if (fs.existsSync(chunksDir)) {
      try {
        const files = fs.readdirSync(chunksDir);
        for (const file of files) {
          const filePath = path.join(chunksDir, file);
          try {
            const st = fs.statSync(filePath);
            if (st.isFile() && (now - st.mtimeMs > chunkMaxAgeMs)) {
              chunksRemoved++;
              chunksBytesFreed += st.size;
              if (!dryRun) {
                fs.unlinkSync(filePath);
              }
            }
          } catch {}
        }
      } catch (err: any) {
        details.push(`Peringatan saat scan chunks ${chunksDir}: ${err.message}`);
      }
    }
  }
  details.push(`Temporary Chunks: ${chunksRemoved} berkas (${(chunksBytesFreed / (1024 * 1024)).toFixed(2)} MB) dibebaskan.`);

  let logFilesRemoved = 0;
  let logBytesFreed = 0;

  const cleanLogDir = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    try {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        if (file.startsWith('ffmpeg-') || (dir !== rootDir && file.endsWith('.log'))) {
          const filePath = path.join(dir, file);
          try {
            const st = fs.statSync(filePath);
            if (st.isFile() && (now - st.mtimeMs > logMaxAgeMs)) {
              logFilesRemoved++;
              logBytesFreed += st.size;
              if (!dryRun) {
                fs.unlinkSync(filePath);
              }
            }
          } catch {}
        }
      }
    } catch (err: any) {
      details.push(`Peringatan saat scan log ${dir}: ${err.message}`);
    }
  };

  cleanLogDir(rootDir);
  cleanLogDir(path.join(rootDir, 'logs'));
  details.push(`Log Files: ${logFilesRemoved} berkas (${(logBytesFreed / (1024 * 1024)).toFixed(2)} MB) dibebaskan.`);

  // 3. Database Soft-Deleted Archive Cleanup
  let archiveVideosCleaned = 0;
  if (!dryRun && typeof systemContext.runArchiveCleanup === 'function') {
    try {
      const res = await systemContext.runArchiveCleanup();
      if (typeof res === 'number') archiveVideosCleaned = res;
      details.push(`Database Archive Cleanup selesai.`);
    } catch (err: any) {
      details.push(`Peringatan saat archive cleanup: ${err.message}`);
    }
  }

  // 4. Queue Zombie & Stalled Task Reconciliation (Fase 5)
  let queueZombiesReconciled = 0;
  if (!dryRun && typeof systemContext.reconcileQueueZombies === 'function') {
    try {
      const res = await systemContext.reconcileQueueZombies();
      if (res && typeof res.reconciledCount === 'number') {
        queueZombiesReconciled = res.reconciledCount;
        if (Array.isArray(res.details)) {
          details.push(...res.details);
        }
      }
    } catch (err: any) {
      details.push(`Peringatan saat rekonsiliasi queue zombies: ${err.message}`);
    }
  }

  const totalBytesFreed = chunksBytesFreed + logBytesFreed;
  const totalMegabytesFreed = (totalBytesFreed / (1024 * 1024)).toFixed(2) + ' MB';

  return {
    dryRun,
    cleanedAt,
    memory: {
      watchSessionsPruned,
      staleProgressEntriesRemoved,
    },
    queue: {
      queueZombiesReconciled,
    },
    disk: {
      chunksRemoved,
      chunksBytesFreed,
      logFilesRemoved,
      logBytesFreed,
      archiveVideosCleaned,
      totalBytesFreed,
      totalMegabytesFreed,
    },
    details,
  };
}

export interface ShutdownOptions {
  mode: 'restart' | 'shutdown';
  timeoutMs?: number;
  reason?: string;
}

/**
 * FASE 1.4: Proper Graceful Lifecycle Shutdown & Restart
 * Exit code 42 = Restart (ditangkap run_dev.bat loop)
 * Exit code 0  = Shutdown bersih
 */
export async function performGracefulShutdown(options: ShutdownOptions): Promise<void> {
  const { mode, timeoutMs = 4000, reason = 'Operator request' } = options;

  if (isShuttingDown) {
    console.log(`[LIFECYCLE] Shutdown sedang berlangsung (${mode}). Mengabaikan pemicu duplikat.`);
    return;
  }

  isShuttingDown = true;
  (global as any).isShuttingDown = true;
  (global as any).isMaintenance = true;

  console.log(`\n========================================================`);
  console.log(` [LIFECYCLE] Memulai Prosedur Graceful ${mode.toUpperCase()}`);
  console.log(` Alasan: ${reason} | Target Exit Code: ${mode === 'restart' ? 42 : 0}`);
  console.log(`========================================================`);

  // 1. Broadcast event lifecycle ke seluruh klien aktif
  if (systemContext.io) {
    try {
      systemContext.io.emit('system-lifecycle', {
        event: mode,
        status: 'draining',
        message: mode === 'restart' ? 'Server sedang memulai ulang...' : 'Server sedang dinonaktifkan...',
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      console.warn('[LIFECYCLE] Gagal broadcast socket:', err.message);
    }
  }

  // 2. Hentikan timer & background schedulers
  if (systemContext.activeTimers && Array.isArray(systemContext.activeTimers)) {
    for (const timer of systemContext.activeTimers) {
      try {
        clearInterval(timer);
        clearTimeout(timer);
      } catch {}
    }
  }

  // 3. NodeMediaServer drain/stop
  if (systemContext.nms) {
    try {
      if (typeof systemContext.nms.stop === 'function') {
        systemContext.nms.stop();
        console.log('[LIFECYCLE] NodeMediaServer dihentikan aman.');
      }
    } catch (err: any) {
      console.warn('[LIFECYCLE] Peringatan penutupan NodeMediaServer:', err.message);
    }
  }

  // 4. Socket.IO drain/close
  if (systemContext.io) {
    try {
      systemContext.io.close();
      console.log('[LIFECYCLE] Socket.IO server ditutup.');
    } catch (err: any) {
      console.warn('[LIFECYCLE] Peringatan penutupan Socket.IO:', err.message);
    }
  }

  // 5. HTTP Server close
  if (systemContext.server) {
    try {
      await new Promise<void>((resolve) => {
        systemContext.server!.close(() => {
          console.log('[LIFECYCLE] HTTP Server berhasil ditutup.');
          resolve();
        });
        setTimeout(resolve, Math.min(timeoutMs, 2000));
      });
    } catch (err: any) {
      console.warn('[LIFECYCLE] Peringatan penutupan HTTP Server:', err.message);
    }
  }

  // 6. Database Pool Clean Closure
  try {
    await closeDB();
  } catch (err: any) {
    console.warn('[LIFECYCLE] Peringatan penutupan MySQL Pool:', err.message);
  }

  const exitCode = mode === 'restart' ? 42 : 0;
  console.log(`[LIFECYCLE] Seluruh subsistem selesai ditutup. Keluar dengan kode: ${exitCode}\n`);

  if (process.env.NODE_ENV === 'test') {
    console.log(`[TEST] Skipping actual process.exit(${exitCode}) in test mode.`);
    return;
  }

  setTimeout(() => {
    process.exit(exitCode);
  }, 100);
}

/**
 * Mendaftarkan sinyal OS (SIGINT, SIGTERM) agar shutdown berjalan proper.
 */
export function registerSignalHandlers(): void {
  const handleSignal = (sig: string) => {
    console.log(`\n[SIGNAL] Sinyal ${sig} diterima.`);
    performGracefulShutdown({ mode: 'shutdown', reason: `OS Signal ${sig}` }).catch(() => {
      process.exit(0);
    });
  };

  process.once('SIGINT', () => handleSignal('SIGINT'));
  process.once('SIGTERM', () => handleSignal('SIGTERM'));
}
