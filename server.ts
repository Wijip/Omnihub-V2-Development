import { spawn, execSync, execFile } from "node:child_process";
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';

dotenv.config({ override: true });
dotenv.config({ path: '.env.local', override: true });

const getAiApiKey = () => process.env.GEMINI_API_KEY || '';
let cachedAiInstance: GoogleGenAI | null = null;
let lastApiKey: string = '';
const getAiInstance = () => {
  const key = getAiApiKey().trim();
  if (!key) return null;
  if (!cachedAiInstance || lastApiKey !== key) {
    cachedAiInstance = new GoogleGenAI({ apiKey: key });
    lastApiKey = key;
  }
  return cachedAiInstance;
};
const aiApiKey = getAiApiKey();
const aiInstance = getAiInstance();
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { Server } from 'socket.io';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ALLOWED_RESOLUTION_KEYS,
  RESOLUTION_PROFILES,
  type ResolutionKey,
  type EncodingSettings,
  loadUnifiedEncodingSettings,
  syncEncodingAndConfigFiles,
  getActiveResolutionsMap,
  validateResolutionsInput,
  applyResolutionsUpdate,
  selectTargetResolutions,
  getTargetDimensions,
  buildMasterHlsPlaylist,
  parseResolutionHeight,
  isValidResolutionKey,
} from './lib/encodingConfig';
import { getDatabaseHealth, formatDbBytes } from './lib/databaseHealth';
import { getStorageHealth, invalidateStorageCache } from './lib/storageMonitor';
import { formatStorageSize } from './src/lib/utils';

// --- SYSTEM RESOURCE TELEMETRY HELPERS ---
function getCpuSnapshot() {
  const cpus = os.cpus();
  let idle = 0, total = 0;
  for (const cpu of cpus) {
    for (const type in cpu.times) {
      total += (cpu.times as any)[type];
    }
    idle += cpu.times.idle;
  }
  return { idle, total, time: Date.now() };
}

let lastCpuSample = getCpuSnapshot();
let lastCalculatedCpu = 12;

function getCpuUsagePercent(): number {
  const current = getCpuSnapshot();
  const timeDiff = current.time - lastCpuSample.time;
  if (timeDiff >= 300) {
    const idleDiff = current.idle - lastCpuSample.idle;
    const totalDiff = current.total - lastCpuSample.total;
    if (totalDiff > 0) {
      lastCalculatedCpu = Math.max(0, Math.min(100, Math.round((1 - (idleDiff / totalDiff)) * 100)));
    }
    lastCpuSample = current;
  }
  return lastCalculatedCpu;
}

function getMemoryUsagePercent(): number {
  const total = os.totalmem();
  const free = os.freemem();
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round(((total - free) / total) * 100)));
}

// --- DEKLARASI Wajib ESM __DIRNAME (TAHAP 44.3) ---
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// @ts-ignore
import NodeMediaServer from 'node-media-server';
import { initDashboard, logBox } from './lib/dashboard';
import { WATCH_TIME_ENGINE, validateHeartbeatPayload, claimWatchSessionIncrement } from './lib/watchTimeGuard';
import {
  registerSystemControlContext,
  runSystemCheck,
  runSystemCleanup,
  performGracefulShutdown,
  registerSignalHandlers
} from './lib/systemControl';

const SERVER_STARTED_AT = new Date().toISOString();

// --- DYNAMIC PORT TRACKERS (HTTP, SOCKET.IO & RTMP) ---
let currentAppPort = 3000;
let currentRtmpPort = 1935;
let currentNmsHttpPort = 8005;

// --- STATE LIVE STREAM TRACKER (TAHAP 43/44.4) ---
let isStreamActive = false;
let currentStreamKey = '';
let currentLiveVideoId: number | null = null;
let currentLiveConfig = {
  title: 'Live Stream Siaran Langsung',
  description: 'Siaran langsung dari OmniHub Live Studio',
  userId: 1
};

// --- PEMBAJAKAN CONSOLE LOG UNTUK DASHBOARD (STAGE 1.13 SILENT STDOUT) ---
const originalLog = console.log;
const originalError = console.error;
const originalWarn = console.warn;

console.log = (...args) => {
  if (typeof logBox !== 'undefined' && logBox && typeof logBox.log === 'function') {
    const msg = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
    logBox.log(msg);
  } else {
    originalLog(...args);
  }
};

console.error = (...args) => {
  if (typeof logBox !== 'undefined' && logBox && typeof logBox.log === 'function') {
    const msg = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
    logBox.log(`[ERROR] ${msg}`);
  } else {
    originalError(...args);
  }
};

console.warn = (...args) => {
  if (typeof logBox !== 'undefined' && logBox && typeof logBox.log === 'function') {
    const msg = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
    logBox.log(`[WARN] ${msg}`);
  } else {
    originalWarn(...args);
  }
};
// ----------------------------------------------

import multer from 'multer';
import ffmpeg from 'fluent-ffmpeg';
import PQueue from 'p-queue';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { createServer as createViteServer } from 'vite';
import db, { initDB } from './src/lib/db';
import { Readable, Transform } from 'node:stream';

process.on('uncaughtException', (err) => { console.error('CRASH PREVENTED:', err); });
process.on('unhandledRejection', (reason) => { console.error('PROMISE REJECTION PREVENTED:', reason); });

// --- Binar Manipulation Helpers ---
const XOR_KEY = 0xAF;
const OBFUSCATE_SIZE = 100;

// Mengubah 100 byte pertama secara in-place tanpa memuat seluruh file ke RAM
export function obfuscateFileInPlace(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  const fd = fs.openSync(filePath, 'r+');
  const buffer = Buffer.alloc(OBFUSCATE_SIZE);

  // Baca hanya byte pertama
  const bytesRead = fs.readSync(fd, buffer, 0, OBFUSCATE_SIZE, 0);

  // Lakukan XOR hanya pada byte yang berhasil dibaca
  for (let i = 0; i < bytesRead; i++) {
    buffer[i] = buffer[i] ^ XOR_KEY;
  }

  // Tulis kembali byte yang sudah diubah ke posisi paling awal (offset 0)
  fs.writeSync(fd, buffer, 0, bytesRead, 0);
  fs.closeSync(fd);
}

// Stream Decryptor ringan untuk menangani streaming file video s/d 20 GB
export function createRestoredStream(filePath: string, startOffset: number = 0, endOffset?: number) {
  let isHeaderProcessed = false;

  const decryptor = new Transform({
    transform(chunk, encoding, callback) {
      if (!isHeaderProcessed) {
        isHeaderProcessed = true;
        if (startOffset < OBFUSCATE_SIZE) {
          const overlap = OBFUSCATE_SIZE - startOffset;
          const headerSize = Math.min(overlap, chunk.length);
          for (let i = 0; i < headerSize; i++) {
            chunk[i] = chunk[i] ^ XOR_KEY;
          }
        }
      }
      this.push(chunk);
      callback();
    }
  });

  const options: any = { start: startOffset };
  if (endOffset !== undefined) options.end = endOffset;

  const targetStream = fs.createReadStream(filePath, options);
  targetStream.on('error', (err) => {
    console.error(`[STREAM FAIL] createRestoredStream error reading ${filePath}: ${err.message}`);
  });
  return targetStream.pipe(decryptor);
}
// ---------------------------------

// ============================================================================
// 1. KONFIGURASI FFMPEG & DIREKTORI
// ============================================================================
// Menggunakan global 'process' bawaan Node.js untuk menghindari error ES Module
const FFMPEG_PATH = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE_PATH = process.env.FFPROBE_PATH || 'ffprobe';

ffmpeg.setFfmpegPath(FFMPEG_PATH);
ffmpeg.setFfprobePath(FFPROBE_PATH);

const UPLOAD_DIR = path.join(process.cwd(), 'uploads');
const THUMBNAIL_DIR = path.join(process.cwd(), 'thumbnails');
const PROCESSED_DIR = path.join(process.cwd(), 'processed');
const CHUNK_DIR = path.join(process.cwd(), 'chunks');
const LOG_DIR = path.join(process.cwd(), 'logs');

// Pastikan semua direktori eksis
[UPLOAD_DIR, THUMBNAIL_DIR, PROCESSED_DIR, CHUNK_DIR, LOG_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

const JWT_SECRET = process.env.JWT_SECRET || 'OmniHub_Super_Secret_Key_2026_!@#_Permanent_Lock';
const hasNVENC = true;

// ============================================================================
// 1.5 KONFIGURASI MULTI-RESOLUTION TRANCODING (ADMIN MANAGED & UNIFIED)
// ============================================================================
const ENCODING_SETTINGS_FILE = path.join(process.cwd(), 'encoding-settings.json');
const CONFIG_PATH = path.join(process.cwd(), 'omnihub.config.json');
let encodingSettings: EncodingSettings = loadUnifiedEncodingSettings(ENCODING_SETTINGS_FILE, CONFIG_PATH);

const DISABLED_USERS_FILE = path.join(process.cwd(), 'disabled-users.json');
let disabledUsers: number[] = [];

if (fs.existsSync(DISABLED_USERS_FILE)) {
  try {
    disabledUsers = JSON.parse(fs.readFileSync(DISABLED_USERS_FILE, 'utf-8'));
  } catch (e) {
    console.error('[SYSTEM] Failed to parse disabled-users.json, using defaults.');
  }
} else {
  fs.writeFileSync(DISABLED_USERS_FILE, JSON.stringify(disabledUsers, null, 2));
}

// ============================================================================
// 2. INISIALISASI SERVER & ANTREAN FIFO
// ============================================================================
export const app = express();

// --- NON-INVASIVE SYSTEM STABILITY NETWORK ENGINE (TAHAP 55.3) ---
let totalBytesRx = 0;
let totalBytesTx = 0;

let rxBytesInCurrentWindow = 0;
let txBytesInCurrentWindow = 0;

let currentRxBitsPerSec = 0;
let currentTxBitsPerSec = 0;

let lastSpeedCheckTime = performance.now();

// Middleware Non-Invasive (Aman dari Stream Lock & Freeze)
app.use((req, res, next) => {
  const socket = req.socket;
  const initialRx = socket ? socket.bytesRead : 0;
  const initialTx = socket ? socket.bytesWritten : 0;

  // Catat byte delta hanya ketika request/response selesai
  res.on('finish', () => {
    if (socket) {
      const deltaRx = Math.max(0, socket.bytesRead - initialRx);
      const deltaTx = Math.max(0, socket.bytesWritten - initialTx);

      if (deltaRx > 0) {
        totalBytesRx += deltaRx;
        rxBytesInCurrentWindow += deltaRx;
      }
      if (deltaTx > 0) {
        totalBytesTx += deltaTx;
        txBytesInCurrentWindow += deltaTx;
      }
    }
  });

  next();
});

// --- PRECISION TIMER & SMART FORMATTERS (TAHAP 55.3) ---
setInterval(() => {
  const now = performance.now();
  const timeDeltaSec = Math.max(0.001, (now - lastSpeedCheckTime) / 1000); // Selisih waktu aktual dalam detik
  lastSpeedCheckTime = now;

  // Hitung Bits Per Second (Bytes * 8 / Δt)
  currentRxBitsPerSec = (rxBytesInCurrentWindow * 8) / timeDeltaSec;
  currentTxBitsPerSec = (txBytesInCurrentWindow * 8) / timeDeltaSec;

  // Reset jendela penghitung
  rxBytesInCurrentWindow = 0;
  txBytesInCurrentWindow = 0;

  // Export to global for dashboard
  (global as any).currentRxBitsPerSec = currentRxBitsPerSec;
  (global as any).currentTxBitsPerSec = currentTxBitsPerSec;
  (global as any).totalBytesRx = totalBytesRx;
  (global as any).totalBytesTx = totalBytesTx;
}, 1000);

// Endpoint GET profil arsitektur & kapabilitas GPU (Ampere vs Maxwell / GTX 900 series)
app.get('/api/admin/gpu-profile', (req, res) => {
  res.json(gpuProfile);
});

// ============================================================================
// HARDWARE DETECTION & DYNAMIC GPU ACCELERATION PROFILER
// Kompatibilitas Lintas Generasi: Maxwell (GTX 900 series, CC 5.0/5.2) s/d Ampere/Ada (RTX 30/40 series)
// ============================================================================
export interface GpuHardwareProfile {
  detected: boolean;
  name: string;
  computeCapability: number;
  driverVersion: string;
  totalMemoryMb: number;
  architecture: 'Maxwell' | 'Pascal' | 'Turing' | 'Ampere' | 'Ada' | 'Unknown';
  supportsTemporalAQ: boolean;
  recommendedPreset: string;
}

export function detectGpuHardwareProfile(): GpuHardwareProfile {
  try {
    const rawOutput = execSync(
      'nvidia-smi --query-gpu=name,compute_cap,driver_version,memory.total --format=csv,noheader,nounits',
      { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();

    if (!rawOutput) throw new Error('nvidia-smi returned empty output');

    const lines = rawOutput.split(/\r?\n/).filter(line => line.trim().length > 0);
    const [name, capStr, driver, memStr] = lines[0].split(',').map(s => s.trim());
    const computeCap = parseFloat(capStr) || 0;
    const totalMemoryMb = parseInt(memStr, 10) || 0;

    let architecture: GpuHardwareProfile['architecture'] = 'Unknown';
    if (computeCap >= 8.9) architecture = 'Ada';
    else if (computeCap >= 8.0) architecture = 'Ampere';
    else if (computeCap >= 7.5) architecture = 'Turing';
    else if (computeCap >= 6.0) architecture = 'Pascal';
    else if (computeCap >= 5.0) architecture = 'Maxwell';

    // Maxwell (GTX 900 series, CC 5.0 / 5.2) TIDAK mendukung Temporal AQ (-temporal_aq 1).
    // Memberikan flag -temporal_aq 1 ke Maxwell akan menyebabkan crash 'Temporal AQ is not supported on this hardware!'.
    // Pascal (CC 6.0+) dan generasi yang lebih baru mendukung Temporal AQ secara native.
    const supportsTemporalAQ = computeCap >= 6.0;

    // Preset compatibility:
    // Preset 'p4' diperkenalkan pada NVENC SDK 10 (Turing/Ampere). Driver / ffmpeg pada GTX 900 series (Maxwell)
    // memerlukan preset universal 'medium' agar encoding berjalan mulus tanpa penolakan opsi.
    const recommendedPreset = computeCap >= 6.0 ? 'p4' : 'medium';

    const profile: GpuHardwareProfile = {
      detected: true,
      name,
      computeCapability: computeCap,
      driverVersion: driver,
      totalMemoryMb,
      architecture,
      supportsTemporalAQ,
      recommendedPreset
    };

    console.log(`[GPU PROBE] ✅ Terdeteksi GPU: ${name} (${architecture}, Compute CC ${computeCap}, VRAM: ${totalMemoryMb} MB, Driver: ${driver})`);
    console.log(`[GPU PROBE] ⚙️ Konfigurasi NVENC: Temporal AQ=${supportsTemporalAQ ? 'Aktif' : 'Nonaktif (Maxwell Safe)'}, Preset=${recommendedPreset}`);

    return profile;
  } catch (err: any) {
    console.warn('[GPU PROBE] ⚠️ Gagal mendeteksi GPU NVIDIA via nvidia-smi. Menggunakan profil kompatibilitas universal aman.', err?.message || err);
    return {
      detected: false,
      name: 'Unknown / Fallback',
      computeCapability: 0,
      driverVersion: 'Unknown',
      totalMemoryMb: 0,
      architecture: 'Unknown',
      supportsTemporalAQ: false,
      recommendedPreset: 'medium'
    };
  }
}

export const gpuProfile = detectGpuHardwareProfile();
// ------------------------------------------
const server = http.createServer(app);
// Setting up socket.io
const io = new Server(server, { cors: { origin: '*' } });

// ============================================================================
// FAIR-SHARE MULTI-TENANT GPU TRANSCODING SCHEDULER (MAX 2 GLOBAL, MAX 1/USER)
// ============================================================================
interface TranscodeJob {
  videoId: number;
  userId: number;
  inputPath: string;
  originalFilename: string;
  uploadId?: string;
  isObfuscated?: boolean;
  startedAt?: number;
  lastProgressAt?: number;
  progress?: number;
  ffmpegCommand?: any;
}

// Konfigurasi Antrean Cerdas:
// Maksimal 2 proses GPU paralel global (Sangat aman untuk RTX 3050 Laptop & GTX 950 4GB VRAM)
// Maksimal 1 proses per pengguna (Menjamin keadilan agar user lain tidak terblokir oleh bulk upload)
const MAX_GLOBAL_CONCURRENT_TRANSCODES = 2;
const MAX_PER_USER_CONCURRENT_TRANSCODES = 1;

export const transcodeQueue: TranscodeJob[] = [];
export const activeTranscodingJobs = new Map<number, TranscodeJob>(); // videoId -> TranscodeJob
const activeUsersTranscoding = new Map<number, number>(); // userId -> count of active jobs
const activeServerTimers: NodeJS.Timeout[] = [];

const isVideoActiveOrQueued = (videoId: number): boolean => {
  return activeTranscodingJobs.has(videoId) || transcodeQueue.some(job => job.videoId === videoId);
};

const getActiveUserTranscodeCount = (userId: number): number => {
  return activeUsersTranscoding.get(userId) || 0;
};

let currentTranscodingVideoId: number | null = null;

// Dispatcher Antrean Berkeadilan (Fair-Share Dispatcher)
const dispatchNextTranscodeJobs = () => {
  while (activeTranscodingJobs.size < MAX_GLOBAL_CONCURRENT_TRANSCODES && transcodeQueue.length > 0) {
    // Cari job pertama dalam antrean yang user-nya belum mencapai batas kuota per-user
    const eligibleIndex = transcodeQueue.findIndex(job => {
      const userActiveCount = getActiveUserTranscodeCount(job.userId);
      return userActiveCount < MAX_PER_USER_CONCURRENT_TRANSCODES;
    });

    if (eligibleIndex === -1) {
      // Seluruh job yang tersisa di antrean adalah milik user yang sedang aktif di slot GPU
      // Job-job ini akan menunggu giliran setelah job aktif mereka selesai
      break;
    }

    // Ambil job yang lolos syarat fair-share
    const [job] = transcodeQueue.splice(eligibleIndex, 1);

    // Daftarkan sebagai job aktif dengan timestamp & progres awal (Fase 5.3)
    const now = Date.now();
    job.startedAt = now;
    job.lastProgressAt = now;
    job.progress = 0;

    activeTranscodingJobs.set(job.videoId, job);
    activeUsersTranscoding.set(job.userId, getActiveUserTranscodeCount(job.userId) + 1);
    currentTranscodingVideoId = job.videoId;

    console.log(`[FAIR-SHARE SCHEDULER] 🚀 Menjalankan Transcoding VideoID: ${job.videoId} untuk UserID: ${job.userId} (Slot GPU Aktif: ${activeTranscodingJobs.size}/${MAX_GLOBAL_CONCURRENT_TRANSCODES}, Sisa Antrean: ${transcodeQueue.length})`);

    // Eksekusi transcoding secara asinkron agar slot berikutnya dapat segera terisi jika memenuhi syarat
    (async () => {
      try {
        await processVideo(job.videoId, job.inputPath, job.originalFilename, job.uploadId, job.isObfuscated ?? true);
      } catch (err) {
        console.error(`[FAIR-SHARE SCHEDULER ERROR] Gagal proses VideoID: ${job.videoId}:`, err);
      } finally {
        // Lepaskan slot GPU & kurangi counter aktif pengguna
        activeTranscodingJobs.delete(job.videoId);
        const currentCount = getActiveUserTranscodeCount(job.userId);
        if (currentCount <= 1) {
          activeUsersTranscoding.delete(job.userId);
        } else {
          activeUsersTranscoding.set(job.userId, currentCount - 1);
        }

        currentTranscodingVideoId = activeTranscodingJobs.keys().next().value || null;
        console.log(`[FAIR-SHARE SCHEDULER] 🏁 VideoID: ${job.videoId} selesai. Slot GPU Bebas: ${MAX_GLOBAL_CONCURRENT_TRANSCODES - activeTranscodingJobs.size}/${MAX_GLOBAL_CONCURRENT_TRANSCODES}. Memeriksa antrean berikutnya...`);

        // Trigger dispatcher untuk mengambil job berikutnya
        dispatchNextTranscodeJobs();
      }
    })();
  }
};

// --- QUEUE WATCHDOG (FASE 5.3) ---
const TRANSCODE_STALL_TIMEOUT_MS = 5 * 60 * 1000; // 5 menit tanpa progres update

export function checkQueueWatchdog() {
  const now = Date.now();
  for (const [vidId, job] of activeTranscodingJobs.entries()) {
    const lastActive = job.lastProgressAt || job.startedAt || now;
    if (now - lastActive > TRANSCODE_STALL_TIMEOUT_MS) {
      console.warn(`[QUEUE WATCHDOG] ⚠️ Transcoding job Video ID ${vidId} (${job.originalFilename}) macet (> 5 menit tanpa progres). Menghentikan worker...`);
      if (job.ffmpegCommand && typeof job.ffmpegCommand.kill === 'function') {
        try {
          job.ffmpegCommand.kill('SIGKILL');
        } catch { }
      }
      activeTranscodingJobs.delete(vidId);
      const currentCount = getActiveUserTranscodeCount(job.userId);
      if (currentCount <= 1) {
        activeUsersTranscoding.delete(job.userId);
      } else {
        activeUsersTranscoding.set(job.userId, currentCount - 1);
      }
      db.query("UPDATE Videos SET status = 'failed' WHERE id = ?", [vidId]).catch(console.error);
      encodingProgressMap.delete(String(vidId));
      if (job.uploadId) encodingProgressMap.delete(String(job.uploadId));
      io.emit(`video-progress-${vidId}`, { status: 'failed', progress: 0, error: 'Transcoding timeout (stalled)' });
      dispatchNextTranscodeJobs();
    }
  }
}

// Jalankan watchdog setiap 60 detik (unref agar tidak menahan proses test/exit)
const watchdogInterval = setInterval(checkQueueWatchdog, 60000);
watchdogInterval.unref();
activeServerTimers.push(watchdogInterval);

const queueTranscodeJob = (job: TranscodeJob) => {
  if (isVideoActiveOrQueued(job.videoId)) {
    console.log(`[FAIR-SHARE SCHEDULER] VideoID ${job.videoId} sudah ada di antrean atau sedang aktif.`);
    return;
  }
  transcodeQueue.push(job);
  console.log(`[FAIR-SHARE SCHEDULER] 📥 Menambahkan VideoID ${job.videoId} (UserID: ${job.userId}) ke antrean. Total antrean: ${transcodeQueue.length}`);
  dispatchNextTranscodeJobs();
};

// Aliases untuk backward compatibility jika ada modul/stats yang merujuk variabel lama
const isTranscodingActive = () => activeTranscodingJobs.size > 0;
const ffmpegTranscodeQueue = transcodeQueue;
const processNextInFFmpegQueue = dispatchNextTranscodeJobs;

app.use(express.json());

// --- INJEKSI MAINTENANCE MIDDLEWARE (TAHAP 29) ---
app.use((req, res, next) => {
  if ((global as any).isMaintenance) {
    return res.status(503).json({ error: true, message: 'Sistem sedang dalam perawatan.' });
  }
  next();
});
// ------------------------------------------------

const gracefulShutdown = () => {
  performGracefulShutdown({ mode: 'shutdown', reason: 'Manual or legacy shutdown call' }).catch(() => {
    process.exit(0);
  });
};

// Daftarkan ke dalam global scope agar bisa dijangkau oleh komponen dashboard CLI & TUI
(global as any).gracefulShutdown = gracefulShutdown;
(global as any).performGracefulShutdown = performGracefulShutdown;
registerSignalHandlers();

// --- DATABASE AUTO-INITIALIZATION (SELF-HEALING) ---
async function initializeDatabase(retryCount = 0) {
  try {
    // Pemanasan: Coba lakukan query ringan untuk memastikan Pool benar-benar siap
    await db.query('SELECT 1');

    if (retryCount === 0) console.log('[DB INIT] Memulai pengecekan struktur tabel otomatis...');

    // 1. Pembuatan Tabel Channels
    await db.query(`
      CREATE TABLE IF NOT EXISTS Channels (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        channel_name VARCHAR(255) NOT NULL,
        description TEXT NULL,
        avatar_url VARCHAR(255) NULL,
        banner_url VARCHAR(255) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_channels_user_id FOREIGN KEY (user_id) REFERENCES Users(id) ON DELETE CASCADE
      )
    `);

    // 1.5 Pembuatan Tabel Arsip (videos_deleted)
    await db.query(`
      CREATE TABLE IF NOT EXISTS videos_deleted (
        archive_id INT AUTO_INCREMENT PRIMARY KEY,
        original_video_id INT NOT NULL,
        uploader_id INT NOT NULL,
        title VARCHAR(255),
        archive_path VARCHAR(255),
        deleted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NULL
      )
    `);

    // 1.6 Pembuatan Tabel Tiket Reset Password
    await db.query(`
      CREATE TABLE IF NOT EXISTS password_resets (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        ticket_code VARCHAR(20) UNIQUE NOT NULL,
        status ENUM('pending', 'approved', 'used', 'expired') DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NULL,
        CONSTRAINT fk_pwd_reset_user FOREIGN KEY (user_id) REFERENCES Users(id) ON DELETE CASCADE
      )
    `);

    // 1.7 Penambahan Kolom Foto Profil (Auto-Migration)
    try {
      const [avatarCheck]: any = await db.query("SHOW COLUMNS FROM Users LIKE 'avatar_url'");
      if (avatarCheck.length === 0) {
        await db.query("ALTER TABLE Users ADD COLUMN avatar_url VARCHAR(255) NULL");
        console.log("[DB] Kolom 'avatar_url' berhasil ditambahkan ke tabel Users.");
      }
    } catch (err) {
      console.error("[DB ERROR] Gagal mengecek kolom avatar_url:", err);
    }

    // 2. Sinkronisasi Data Akun ke Channels
    const [syncResult]: any = await db.query(`
      INSERT INTO Channels (user_id, channel_name)
      SELECT 
        id, 
        CONCAT(firstName, ' ', lastName) 
      FROM Users 
      WHERE NOT EXISTS (SELECT 1 FROM Channels WHERE user_id = Users.id)
    `);

    if (syncResult && syncResult.affectedRows > 0) {
      console.log(`[DB INIT] Berhasil menyinkronkan ${syncResult.affectedRows} akun baru ke tabel Channels.`);
    }

    if (retryCount > 0) {
      console.log('[DB INIT] Pengecekan tertunda berhasil dieksekusi setelah database siap.');
    } else {
      console.log('[DB INIT] Struktur tabel Channels terverifikasi aman.');
    }
  } catch (error: any) {
    // Penanganan Race Condition: Menunggu db.ts selesai menghubungkan Pool
    if (error.message && error.message.includes('Pool is not ready') && retryCount < 5) {
      console.log(`[DB INIT WAIT] MySQL Pool belum siap. Menunggu koneksi... (Percobaan ${retryCount + 1}/5)`);
      setTimeout(() => initializeDatabase(retryCount + 1), 2000); // Coba lagi dalam 2 detik
      return;
    }
    console.error('[DB INIT ERROR] Gagal melakukan inisialisasi database otomatis:', error);
  }
}

// Eksekusi fungsi dengan jeda awal (memberi waktu db.ts untuk booting)
if (process.env.NODE_ENV !== 'test' && !process.argv.some(a => a.includes('test'))) {
  setTimeout(() => initializeDatabase(), 1000);
}
// ---------------------------------------------------

function streamFileToResponse(req: any, res: any, filePath: string, fileName: string, isOmni: boolean) {
  if (fileName.endsWith('.jpg') || fileName.endsWith('.jpeg')) res.setHeader('Content-Type', 'image/jpeg');
  else if (fileName.endsWith('.mp4')) res.setHeader('Content-Type', 'video/mp4');

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunksize = (end - start) + 1;

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
    });

    if (isOmni) {
      const stream = createRestoredStream(filePath, start, end);
      stream.pipe(res);
      req.on('close', () => stream.destroy());
    } else {
      const stream = fs.createReadStream(filePath, { start, end });
      stream.on('error', (err) => {
        console.error(`[STREAM FAIL] Gagal membaca target video: ${err.message}`);
        if (!res.headersSent) res.status(500).end();
      });
      stream.pipe(res);
      req.on('close', () => stream.destroy());
    }
  } else {
    res.writeHead(200, { 'Content-Length': fileSize, 'Accept-Ranges': 'bytes' });
    if (isOmni) {
      const stream = createRestoredStream(filePath);
      stream.pipe(res);
      req.on('close', () => stream.destroy());
    } else {
      const stream = fs.createReadStream(filePath);
      stream.on('error', (err) => {
        console.error(`[STREAM FAIL] Gagal membaca target video: ${err.message}`);
        if (!res.headersSent) res.status(500).end();
      });
      stream.pipe(res);
      req.on('close', () => stream.destroy());
    }
  }
}

// --- Binar Read/Restore Endpoint ---
app.get('/processed/:id/:filename', (req: any, res: any) => {
  const fileId = req.params.id;
  const fileName = req.params.filename;
  // If it's a legacy actual .mp4/.jpg, serve it normally
  const normalPath = path.join(PROCESSED_DIR, fileId, fileName);
  const omniPath = path.join(PROCESSED_DIR, fileId, fileName + '.omni');

  if (fs.existsSync(omniPath)) {
    streamFileToResponse(req, res, omniPath, fileName, true);
  } else if (fs.existsSync(normalPath)) {
    streamFileToResponse(req, res, normalPath, fileName, false);
  } else {
    // Check if it's right in the processed directory itself (e.g. legacy)
    const directNormal = path.join(PROCESSED_DIR, fileId);
    const directOmni = path.join(PROCESSED_DIR, fileId + '.omni');
    if (fs.existsSync(directOmni)) {
      streamFileToResponse(req, res, directOmni, fileName, true);
    } else if (fs.existsSync(directNormal)) {
      streamFileToResponse(req, res, directNormal, fileName, false);
    } else {
      res.status(404).send('Not Found');
    }
  }
});

app.get('/thumbnails/:filename', (req: any, res: any) => {
  const fileName = req.params.filename;
  const normalPath = path.join(THUMBNAIL_DIR, fileName);
  const omniPath = path.join(THUMBNAIL_DIR, fileName + '.omni');

  if (fs.existsSync(omniPath)) {
    streamFileToResponse(req, res, omniPath, fileName, true);
  } else if (fs.existsSync(normalPath)) {
    streamFileToResponse(req, res, normalPath, fileName, false);
  } else {
    res.status(404).send('Not Found');
  }
});

app.get('/uploads/:filename', (req: any, res: any) => {
  const fileName = req.params.filename;
  const normalPath = path.join(UPLOAD_DIR, fileName);
  const omniPath = path.join(UPLOAD_DIR, fileName + '.omni');

  if (fs.existsSync(omniPath)) {
    streamFileToResponse(req, res, omniPath, fileName, true);
  } else if (fs.existsSync(normalPath)) {
    streamFileToResponse(req, res, normalPath, fileName, false);
  } else {
    res.status(404).send('Not Found');
  }
});
// -----------------------------------

// ============================================================================
// 3. SYSTEM LOGGER UTILITY
// ============================================================================
async function systemLog(level: string, source: string, message: string, metadata: any = null) {
  console.log(`[SYSTEM] [${level}] [${source}] ${message}`);
  try {
    await db.execute('INSERT INTO SystemLogs (level, source, message, metadata) VALUES (?, ?, ?, ?)', [
      level, source, message, metadata ? JSON.stringify(metadata) : null
    ]);
  } catch (e) {
    console.error('[SYSTEM] Failed to write to SystemLogs DB:', e);
  }

  if (source === 'FFmpeg' || level === 'ERROR' || level === 'CRITICAL') {
    try {
      const logLine = `[${new Date().toISOString()}] [${level}] [${source}] ${message} ${metadata ? JSON.stringify(metadata) : ''}\n`;
      fs.appendFileSync(path.join(LOG_DIR, 'system.log'), logLine);
    } catch (e) {
      console.error('[SYSTEM] Failed to write to system.log file:', e);
    }
  }

  io.emit('system-log', { level, source, message, metadata, created_at: new Date().toISOString() });
}

// ============================================================================
// 4. MIDDLEWARE OTENTIKASI & RBAC
// ============================================================================
const authenticate = (req: any, res: any, next: any) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) {
    console.log('[AUTH] Ditolak: Frontend tidak mengirimkan Token di Header!');
    return res.status(401).json({ error: 'Unauthorized: No token provided' });
  }
  try {
    const decoded: any = jwt.verify(token, JWT_SECRET);
    if (disabledUsers.includes(decoded.id)) {
      return res.status(403).json({ error: 'Forbidden: Account has been disabled. Please contact support.' });
    }
    req.user = decoded;
    next();
  } catch (e: any) {
    console.log('[AUTH] Ditolak: Token tidak cocok atau expired! Alasan:', e.message);
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};

const optionalAuthenticate = (req: any, res: any, next: any) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (token && token !== 'undefined' && token !== 'null') {
    try {
      const decoded: any = jwt.verify(token, JWT_SECRET);
      if (!disabledUsers.includes(decoded.id)) {
        req.user = decoded;
      }
    } catch (e) {
      // Token tidak valid atau kedaluwarsa, lanjut sebagai guest tanpa req.user
    }
  }
  next();
};

const isAdmin = (req: any, res: any, next: any) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden: Admin access required' });
  }
  next();
};

// Middleware Khusus Download (Mendukung Header & Query URL)
const authenticateDownload = (req: any, res: any, next: any) => {
  const token = req.headers.authorization?.split(' ')[1] || req.query.token;
  if (!token) return res.status(401).send('Unauthorized: No token provided');
  try {
    const decoded: any = jwt.verify(token, JWT_SECRET);
    if (disabledUsers.includes(decoded.id)) {
      return res.status(403).send('Forbidden: Account has been disabled.');
    }
    req.user = decoded;
    next();
  } catch (error) {
    res.status(401).send('Unauthorized: Invalid token');
  }
};

// --- HELPER ENGINE KALKULASI PERTEMUAN SISWA (STAGE 1.12 OPTIMIZED) ---
async function calculateNextMeeting(studentName: string, programId: number, sessionDateStr?: string) {
  const cleanName = studentName.trim();
  const pId = typeof programId === 'number' ? programId : parseInt(String(programId), 10);

  if (isNaN(pId)) {
    return { recommendedMeeting: 1, type: 'reset_monthly', isReset: false, maxQuota: null, isQuotaExceeded: false };
  }

  // Helper ekstraksi string YYYY-MM tanpa terpengaruh offset timezone
  const getYearMonthString = (dateInput: Date | string): string => {
    if (!dateInput) return new Date().toISOString().slice(0, 7);
    if (typeof dateInput === 'string') {
      const match = dateInput.match(/^(\d{4})-(\d{2})/);
      if (match) return `${match[1]}-${match[2]}`;
    }
    const d = new Date(dateInput);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  };

  const targetYM = getYearMonthString(sessionDateStr || new Date());

  // 1. Ambil Informasi Program
  const [progs]: any = await db.query('SELECT * FROM Programs WHERE id = ?', [pId]);
  if (!progs || progs.length === 0) {
    return { recommendedMeeting: 1, type: 'reset_monthly', isReset: false, maxQuota: null, isQuotaExceeded: false };
  }

  const program = progs[0];
  const maxQuota = program.max_quota ? parseInt(program.max_quota, 10) : null;

  // 2. Cek Riwayat Terakhir Siswa (Urutkan dari sesi & ID terbaru)
  const [history]: any = await db.query(
    'SELECT * FROM StudentProgress WHERE LOWER(student_name) = LOWER(?) AND program_id = ? ORDER BY last_session_date DESC, id DESC LIMIT 1',
    [cleanName, pId]
  );

  if (!history || history.length === 0) {
    return {
      recommendedMeeting: 1,
      type: program.type,
      isReset: false,
      maxQuota,
      isQuotaExceeded: maxQuota ? 1 > maxQuota : false
    };
  }

  const lastRecord = history[0];
  const lastYM = getYearMonthString(lastRecord.last_session_date);

  if (program.type === 'reset_monthly') {
    const isNewMonth = targetYM !== lastYM;
    if (isNewMonth) {
      return {
        recommendedMeeting: 1,
        type: 'reset_monthly',
        isReset: true,
        maxQuota,
        isQuotaExceeded: maxQuota ? 1 > maxQuota : false
      };
    } else {
      let nextMeeting = (lastRecord.last_meeting_number || 0) + 1;
      let isQuotaExceeded = false;
      if (maxQuota && nextMeeting > maxQuota) {
        isQuotaExceeded = true;
        nextMeeting = maxQuota;
      }
      return {
        recommendedMeeting: nextMeeting,
        type: 'reset_monthly',
        isReset: false,
        maxQuota,
        isQuotaExceeded
      };
    }
  } else {
    // Tipe Continuous
    let nextMeeting = (lastRecord.last_meeting_number || 0) + 1;
    let isQuotaExceeded = false;
    if (maxQuota && nextMeeting > maxQuota) {
      isQuotaExceeded = true;
      nextMeeting = maxQuota;
    }
    return {
      recommendedMeeting: nextMeeting,
      type: 'continuous',
      isReset: false,
      maxQuota,
      isQuotaExceeded
    };
  }
}

// ============================================================================
// GEMINI MULTIMODAL AUTO-REPORT GENERATOR (ASYNC BACKGROUND PIPELINE)
// ============================================================================
async function generateGeminiAutoReportAsync(videoId: number, candidateVideoPath: string, isTempFile: boolean = false) {
  try {
    const ai = getAiInstance();
    if (!ai) {
      console.warn(`[GEMINI] GEMINI_API_KEY tidak ditemukan di environment. Melewati pembuatan laporan otomatis untuk VideoID: ${videoId}`);
      return;
    }

    const [videoMetaRows]: any = await db.query(
      'SELECT title, description, student_name, program_id, meeting_number, session_date, teacher_note, class_type, student_age, material FROM Videos WHERE id = ?',
      [videoId]
    );

    if (!videoMetaRows || videoMetaRows.length === 0) return;
    const meta = videoMetaRows[0];
    const isPresentasi = (meta.class_type || '').toLowerCase() === 'presentasi';
    if (isPresentasi) {
      console.log(`[GEMINI] VideoID: ${videoId} adalah sesi PRESENTASI. Melewati pembuatan laporan AI Gemini (0 Token).`);
      if (isTempFile && candidateVideoPath && fs.existsSync(candidateVideoPath)) {
        try { fs.unlinkSync(candidateVideoPath); } catch (e) { /* ignore */ }
      }
      return;
    }
    const isTrial = (meta.class_type || 'normal').toLowerCase() === 'trial' ||
      Boolean(meta.student_age && meta.student_age.trim()) ||
      (meta.description && /trial report/i.test(meta.description)) ||
      (meta.title && /\btrial\b/i.test(meta.title));
    const studentName = meta.student_name || meta.title || 'Siswa';
    const studentAge = meta.student_age ? meta.student_age.trim() : '';
    const metaMaterial = meta.material ? meta.material.trim() : '';
    const programId = meta.program_id;
    const sessionDateStr = meta.session_date
      ? new Date(meta.session_date).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
      : new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
    const teacherNote = meta.teacher_note ? meta.teacher_note.trim() : '';

    if (isTrial && (meta.class_type || '').toLowerCase() !== 'trial') {
      await db.execute("UPDATE Videos SET class_type = 'trial' WHERE id = ?", [videoId]).catch(() => { });
    }

    if (!programId) {
      console.log(`[GEMINI] VideoID: ${videoId} tidak memiliki program_id. Melewati auto-report.`);
      return;
    }

    if (!candidateVideoPath || !fs.existsSync(candidateVideoPath)) {
      console.warn(`[GEMINI] Berkas video tidak ditemukan di ${candidateVideoPath}, melewati AI report.`);
      return;
    }

    console.log(`[GEMINI] Memulai analisis multimodal background untuk VideoID: ${videoId} (Jenis: ${isTrial ? 'TRIAL' : 'NORMAL'}, File: ${candidateVideoPath})...`);

    // 1. Ambil Nama Program
    const [progRows]: any = await db.query('SELECT program_name FROM Programs WHERE id = ?', [programId]);
    const programName = progRows.length > 0 ? progRows[0].program_name : 'Koding Akademi';

    // 2. Hitung/Validasi Nomor Pertemuan Otomatis (hanya jika kelas normal)
    let validMeetingNumber = meta.meeting_number;
    if (!isTrial) {
      const meetingCalc = await calculateNextMeeting(studentName, programId, meta.session_date);
      validMeetingNumber = meta.meeting_number || meetingCalc.recommendedMeeting;
    }

    let promptText = '';
    if (isTrial) {
      promptText = `Kamu adalah Asisten Pengajar & Pembuat Laporan Pembelajaran Otomatis untuk Koding Akademi di OmniHub.
Tugasmu adalah menganalisis berkas video sesi TRIAL (kelas percobaan) dan menghasilkan laporan hasil trial (TRIAL REPORT).

INFORMASI SISWA & KELAS TRIAL:
- Tanggal Sesi: ${sessionDateStr}
- Nama Siswa: ${studentName}
- Umur Siswa: ${studentAge || '-'}
- Program: ${programName}
${metaMaterial ? `- Materi (ditentukan pengajar): "${metaMaterial}"\n` : ''}${teacherNote ? `- Catatan Khusus Pengajar: "${teacherNote}"\n` : ''}

CONTOH STANDAR LAPORAN TRIAL RESMI KODING AKADEMI:
---
Contoh 1
TRIAL REPORT
Tanggal : 24 November 2026
Nama : Abdul Barr
Umur : 8 Tahun
Program : Robotics Explorer 1.0

Pembelajaran hari ini : 
Hari ini Abdul mengikuti sesi trial kelas Robotics Explorer 1.0, Abdul memulai dengan mempelajari fungsi dari smarthub, motor, dan sensor-sensor yang ada pada set. Setelah itu Abdul mulai membuat 2 build yang pertama adalah Milo dan build yang kedua adalah Pulling. Abdul dapat dengan baik dalam mencari part dan menyusun part yang benar sesuai dengan instruksi materi, Abdul juga telah mempelajari beberapa fungsi dari code yang digunakan pada setiap build.

Notes : Abdul dapat mengambil kelas Robotics Explorer 1.0, kami tunggu ya Abdul bergabung bersama Koding Akademi🤗.
---
Contoh 2
TRIAL REPORT
Tanggal : 28 September 2026
Nama : Hans
Umur : 11 Tahun
Program : Game Programming for Beginner

Pembelajaran hari ini : 
Hari ini Hans mengikuti sesi trial dimulai dengan mengerjakan materi Catching Apple pada platform Scratch, dikarenakan Hans telah mempelajari scratch disekolah maka Hans dapat dengan cepat dalam menyelesaikan project dan Hans juga telah memahami fungsi-fungsi dari setiap codeblok yang digunakan. Setelah itu Hans melanjutkan ke membuat project Campfire pada platform Roblox Studio, pada platform ini Hans telah berhasil membuat model api unggun dan model tenda, setelah itu Hans menambahkan desain model kasur dan juga kursi agar terlihat lebih menarik. Hans juga telah dengan baik menambahkan material, color, dan juga effect pada setiap part yang digunakan

Notes : Hans dapat mengambil kelas Game Programming for Beginner - Roblox, kami tunggu ya Hans bergabung bersama Koding Akademi🤗.
---
Contoh 3
TRIAL REPORT
Tanggal: 14 November 2026
Nama: Hamda
Umur: 6 tahun
Program: Scratch Junior

Pembelajaran hari ini: Hari ini Hamda mengikuti kelas trial Scratch Junior. Hamda mempelajari dasar pemrograman visual berbasis blok untuk merancang animasi interaktif. Hamda berhasil menambahkan sprite karakter dan latar suasana (background), menyusun blok perintah pergerakan (maju, melompat, dan berputar), serta menggunakan trigger blok bendera hijau untuk menjalankan animasi karakter secara otomatis.Hamda membuat Animasi kota yang berisi Beberapa mobil dan Dibawah laut yang berisi Sprite ikan yang dapat berenang, Hamda jga belajar tentang membuat sprite dengan membuat sprite kucing, Hamda juga Cepat beradaptasi pada aplikasi scratch junior sehingga dapat membuat banyak project dengan Mandiri.

Kesimpulan:
Hamda bisa mengikuti, instruksi dan dapat menyelesaikan challenge yang diberikan dengan baik. Hamda dapat bergabung di kelas Scratch Junior. Kami tunggu untuk bergabung bersama Koding Akademi
---

FORMAT OUTPUT LAPORAN TRIAL YANG WAJIB DIHASILKAN (Gunakan markdown code block text persis seperti ini):
\`\`\`text
*TRIAL REPORT*
Tanggal: ${sessionDateStr}
Nama: ${studentName}
Umur: ${studentAge || '-'}
Program: ${programName}
${metaMaterial ? `Materi: ${metaMaterial}\n` : ''}Pembelajaran hari ini: [Tuliskan 2-4 kalimat mendalam dan detail seperti pada contoh di atas tentang aktivitas siswa dalam sesi trial ini, platform/software yang dipelajari misal Scratch, Roblox, Lego Robotics dll, materi/proyek yang dibuat, pemahaman instruksi, dan challenge yang berhasil diselesaikan]
Kesimpulan:
${studentName} bisa mengikuti, instruksi dan dapat menyelesaikan challenge yang diberikan dengan baik. ${studentName} dapat bergabung di kelas ${programName}. Kami tunggu untuk bergabung bersama Koding Akademi
\`\`\`

ATURAN KETAT DAN LARANGAN (NEGATIVE CONSTRAINTS):
1. INI ADALAH SESI TRIAL! FORMAT LAPORAN HARUS BERUPA TRIAL REPORT, BUKAN WEEKLY REPORT!
2. DILARANG KERAS menggunakan judul "*WEEKLY REPORT*". Format judul WAJIB "*TRIAL REPORT*".
3. DILARANG mencantumkan baris "Pertemuan :" atau nomor pertemuan reguler.
4. DILARANG menggunakan catatan bertuliskan "Note :Good Job...".
5. Bagian "Kesimpulan:" WAJIB berisi kalimat berikut secara persis:
"${studentName} bisa mengikuti, instruksi dan dapat menyelesaikan challenge yang diberikan dengan baik. ${studentName} dapat bergabung di kelas ${programName}. Kami tunggu untuk bergabung bersama Koding Akademi"
${metaMaterial ? `6. Pengajar telah menetapkan materi pembelajaran: "${metaMaterial}". Pastikan materi ini dicantumkan dan dicerminkan dalam laporan.` : ''}
${teacherNote ? `7. Catatan observasi khusus dari pengajar: "${teacherNote}". Selaraskan catatan pengajar ini ke dalam bagian "Pembelajaran hari ini" secara alami.` : ''}
8. TAMPILKAN HANYA BLOK KODE KELUARAN TANPA TEKS PENGANTAR LAIN.`;
    } else {
      promptText = `Kamu adalah Asisten Pengajar & Pembuat Laporan Pembelajaran Otomatis untuk Koding Akademi di OmniHub.
Tugasmu adalah menganalisis berkas video pembelajaran yang diberikan dan mengekstrak materi serta ringkasan pembelajaran hari ini.
${metaMaterial ? `\nPENGAJAR TELAH MEMASUKKAN MATERI: "${metaMaterial}"\n` : ''}${teacherNote ? `\nCATATAN KHUSUS DARI PENGAJAR:\n"${teacherNote}"\n` : ''}
Keluaran WAJIB berupa blok kode (markdown code block) dengan format persis seperti ini:

\`\`\`text
*WEEKLY REPORT*

Tanggal: ${sessionDateStr}
Nama: ${studentName}
Pertemuan : ${validMeetingNumber}
Program : ${programName}
Materi: ${metaMaterial || '[Tuliskan ringkasan singkat materi teknis yang dipelajari di video]'}
Pembelajaran hari ini : [Tuliskan 2-4 kalimat detail aktivitas siswa, perangkat/kode yang dibuat, serta kendala/troubleshooting yang berhasil diselesaikan]

Note :Good Job ${studentName}, [Tuliskan kata-kata apresiasi/penyemangat yang relevan dengan pembelajaran siswa${teacherNote ? ` dan leburkan catatan khusus dari pengajar berikut: "${teacherNote}"` : ''}]
\`\`\`

Aturan Penulisan:
1. ${metaMaterial ? `Bagian "Materi:" WAJIB menggunakan teks materi yang ditentukan oleh pengajar persis berikut: "${metaMaterial}".` : '"Materi" berupa ringkasan topik teknis yang dibahas dalam video.'}
2. "Pembelajaran hari ini" menceritakan aktivitas siswa dalam video secara profesional dan ramah.
3. "Note" wajib diawali dengan "Good Job ${studentName},". ${teacherNote ? `Pengajar memberikan catatan observasi khusus: "${teacherNote}". Gabungkan dan leburkan catatan pengajar ini secara alami, positif, dan memotivasi ke dalam bagian Note.` : 'Tuliskan kata-kata penyemangat dan evaluasi positif yang relevan.'}
4. TAMPILKAN HANYA BLOK KODE KELUARAN TANPA TEKS PENGANTAR LAIN.`;
    }

    const modelName = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
    const fileSize = fs.statSync(candidateVideoPath).size;
    let aiResponse: any = null;

    // Jika file < 20MB, gunakan inlineData (sangat cepat untuk video kompresi 360p)
    if (fileSize < 20 * 1024 * 1024) {
      console.log(`[GEMINI] Menggunakan inlineData (${Math.round(fileSize / 1024)} KB) untuk VideoID: ${videoId}`);
      const videoBuffer = fs.readFileSync(candidateVideoPath);
      const videoBase64 = videoBuffer.toString('base64');

      try {
        aiResponse = await ai.models.generateContent({
          model: modelName,
          contents: [
            {
              inlineData: {
                mimeType: 'video/mp4',
                data: videoBase64
              }
            },
            { text: promptText }
          ]
        });
      } catch (err: any) {
        // Fallback jika model gagal (misal gemini-3.5-flash -> gemini-3.5-flash-lite)
        if (modelName !== 'gemini-3.5-flash-lite') {
          console.warn(`[GEMINI] Percobaan model ${modelName} gagal (${err.message}). Mencoba model fallback gemini-3.5-flash-lite...`);
          aiResponse = await ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: [
              {
                inlineData: {
                  mimeType: 'video/mp4',
                  data: videoBase64
                }
              },
              { text: promptText }
            ]
          });
        } else {
          throw err;
        }
      }
    } else {
      // Jika file >= 20MB, gunakan Gemini Files API
      console.log(`[GEMINI] Ukuran video ${Math.round(fileSize / (1024 * 1024))} MB (>= 20MB). Mengunggah via Gemini File API...`);
      const uploadedFile = await ai.files.upload({
        file: candidateVideoPath,
        config: {
          mimeType: 'video/mp4'
        }
      });

      try {
        let fileState = uploadedFile;
        let attempts = 0;
        while (fileState.state === 'PROCESSING' && attempts < 30) {
          await new Promise(r => setTimeout(r, 2000));
          fileState = await ai.files.get({ name: uploadedFile.name });
          attempts++;
        }

        if (fileState.state === 'FAILED') {
          throw new Error('Proses video di Gemini File API gagal (status FAILED)');
        }

        try {
          aiResponse = await ai.models.generateContent({
            model: modelName,
            contents: [
              fileState,
              { text: promptText }
            ]
          });
        } catch (err: any) {
          if (modelName !== 'gemini-3.5-flash-lite') {
            console.warn(`[GEMINI] Model ${modelName} gagal (${err.message}). Mencoba fallback gemini-3.5-flash-lite...`);
            aiResponse = await ai.models.generateContent({
              model: 'gemini-3.5-flash-lite',
              contents: [
                fileState,
                { text: promptText }
              ]
            });
          } else {
            throw err;
          }
        }
      } finally {
        try {
          if (uploadedFile && uploadedFile.name) {
            await ai.files.delete({ name: uploadedFile.name });
            console.log(`[GEMINI] Berkas di Gemini File API (${uploadedFile.name}) berhasil dibersihkan.`);
          }
        } catch (delErr) {
          /* ignore deletion error */
        }
      }
    }

    const generatedReport = aiResponse && aiResponse.text ? aiResponse.text.trim() : '';

    if (generatedReport) {
      // Update Deskripsi Video dengan Laporan Gemini
      await db.execute('UPDATE Videos SET description = ? WHERE id = ?', [generatedReport, videoId]);

      // Update/Upsert StudentProgress hanya untuk kelas normal (Trial tidak menambah hitungan pertemuan reguler)
      if (!isTrial) {
        const sqlUpsert = `
          INSERT INTO StudentProgress (student_name, program_id, last_meeting_number, last_session_date)
          VALUES (?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE 
            last_meeting_number = VALUES(last_meeting_number),
            last_session_date = VALUES(last_session_date)
        `;
        const dbDate = meta.session_date ? new Date(meta.session_date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0];
        await db.execute(sqlUpsert, [studentName.trim(), programId, validMeetingNumber, dbDate]);
      }
      console.log(`[GEMINI SUCCESS] ${isTrial ? 'Trial Report' : 'Weekly Report'} berhasil digenerate dan dikaitkan ke VideoID: ${videoId}`);

      // Emit event agar UI VideoDetail yang sedang terbuka langsung memperbarui deskripsi!
      io.emit('video-progress-' + videoId, { status: 'ready', description: generatedReport });
    }
  } catch (geminiErr: any) {
    console.error(`[GEMINI ERROR] Gagal membuat laporan otomatis untuk VideoID ${videoId}:`, geminiErr.message || geminiErr);
  } finally {
    if (isTempFile && candidateVideoPath && fs.existsSync(candidateVideoPath)) {
      try {
        fs.unlinkSync(candidateVideoPath);
        console.log(`[GEMINI] File temporary ${candidateVideoPath} berhasil dibersihkan.`);
      } catch (e) { /* ignore */ }
    }
  }
}

// ============================================================================
// 5. MULTI-RESOLUTION FFMPEG GPU CUDA (RTX 3050 HARDWARE PIPELINE)
// ============================================================================
interface ProbedVideoMetadata {
  duration: number;
  sourceWidth: number;
  sourceHeight: number;
  sourcePixFmt: string;
  effectiveWidth: number;
  effectiveHeight: number;
  normalizedRotation: number;
  isVertical: boolean;
  isHardwareDecodeIncompatible: boolean;
}

/**
 * Probes video container metadata via direct ffprobe JSON output (preserving side_data_list
 * that fluent-ffmpeg flattens/omits) and computes true display dimensions and orientation.
 */
async function probeVideoMetadata(filePath: string): Promise<ProbedVideoMetadata> {
  const metadata = await new Promise<any>((resolve) => {
    execFile(
      FFPROBE_PATH,
      ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', filePath],
      { maxBuffer: 10 * 1024 * 1024 },
      (err, stdout) => {
        if (!err && stdout) {
          try {
            return resolve(JSON.parse(stdout));
          } catch {
            // Fall through to fluent-ffmpeg fallback
          }
        }
        ffmpeg.ffprobe(filePath, (probeErr: any, data: any) => {
          resolve(probeErr ? null : data);
        });
      }
    );
  });

  const streams = Array.isArray(metadata?.streams) ? metadata.streams : [];
  const videoStream =
    streams.find((s: any) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1) ||
    streams.find((s: any) => s.codec_type === 'video');

  const rawDur = parseFloat(metadata?.format?.duration ?? videoStream?.duration ?? 0);
  const duration = !isNaN(rawDur) && rawDur > 0 ? Math.round(rawDur) : 0;

  if (!videoStream) {
    return {
      duration,
      sourceWidth: 0,
      sourceHeight: 0,
      sourcePixFmt: '',
      effectiveWidth: 0,
      effectiveHeight: 0,
      normalizedRotation: 0,
      isVertical: false,
      isHardwareDecodeIncompatible: false,
    };
  }

  const sourceWidth = Number(videoStream.width) || 0;
  const sourceHeight = Number(videoStream.height) || 0;
  const sourcePixFmt = (videoStream.pix_fmt || '').toLowerCase();

  let rawRotation = 0;
  if (Array.isArray(videoStream.side_data_list)) {
    const displayMatrix = videoStream.side_data_list.find(
      (sd: any) => sd.rotation !== undefined || (sd.side_data_type || '').toLowerCase().includes('display matrix')
    );
    if (displayMatrix && displayMatrix.rotation !== undefined) {
      rawRotation = Number(displayMatrix.rotation) || 0;
    }
  }
  if (!rawRotation && videoStream.rotation !== undefined) {
    rawRotation = Number(videoStream.rotation) || 0;
  }
  if (!rawRotation && (videoStream.tags?.rotate ?? videoStream.tags?.Rotate) !== undefined) {
    rawRotation = Number(videoStream.tags?.rotate ?? videoStream.tags?.Rotate) || 0;
  }
  if (!rawRotation && (metadata?.format?.tags?.rotate ?? metadata?.format?.tags?.Rotate) !== undefined) {
    rawRotation = Number(metadata.format.tags.rotate ?? metadata.format.tags.Rotate) || 0;
  }

  const normalizedRotation = ((Math.round(rawRotation) % 360) + 360) % 360;
  const isRotatedSideways = normalizedRotation === 90 || normalizedRotation === 270;

  // Apply non-square SAR if present so effective display aspect ratio reflects actual presentation
  let displayWidthBeforeRotate = sourceWidth;
  if (typeof videoStream.sample_aspect_ratio === 'string' && videoStream.sample_aspect_ratio.includes(':')) {
    const [sarW, sarH] = videoStream.sample_aspect_ratio.split(':').map(Number);
    if (sarW > 0 && sarH > 0 && sarW !== sarH) {
      displayWidthBeforeRotate = Math.round(sourceWidth * (sarW / sarH));
    }
  }

  const effectiveWidth = isRotatedSideways ? sourceHeight : displayWidthBeforeRotate;
  const effectiveHeight = isRotatedSideways ? displayWidthBeforeRotate : sourceHeight;
  const isVertical = effectiveHeight > effectiveWidth;

  const isPixelFormatIncompatible =
    sourcePixFmt.includes('444') || sourcePixFmt.includes('rgb') || sourcePixFmt.includes('bgr');
  // NVDEC (-hwaccel cuda) ignores display matrix rotation tags and drops them on output;
  // force software decode (Tier 2 Robust NVENC) so FFmpeg physically autorotates frames upright.
  const isHardwareDecodeIncompatible = isPixelFormatIncompatible || normalizedRotation !== 0;

  return {
    duration,
    sourceWidth,
    sourceHeight,
    sourcePixFmt,
    effectiveWidth,
    effectiveHeight,
    normalizedRotation,
    isVertical,
    isHardwareDecodeIncompatible,
  };
}

function processVideo(videoId: number, inputPath: string, originalFilename: string, uploadId?: string, isObfuscated: boolean = true): Promise<void> {
  return new Promise(async (resolveQueue, rejectQueue) => {
    const startTime = Date.now();
    let activeInputPath = inputPath;

    try {
      await systemLog('INFO', 'FFmpeg', `Started multi-resolution processing for video ${videoId}`, { inputPath, originalFilename });
      console.log(`[SYSTEM] Starting FFmpeg NVENC Multi-Resolution Pipeline for VideoID: ${videoId}`);

      // De-obfuscate in-place directly on source file without disk duplication (Stage 1.3)
      if (isObfuscated) {
        if (fs.existsSync(inputPath)) {
          obfuscateFileInPlace(inputPath);
        } else {
          throw new Error('Input obfuscated file not found');
        }
      }

      const videoMeta = await probeVideoMetadata(activeInputPath);
      const detectedVideoDuration = videoMeta.duration;
      if (detectedVideoDuration > 0) {
        console.log(`[FFPROBE] Detected Video Duration for VideoID ${videoId}: ${detectedVideoDuration}s`);
      }

      let highestResUrl = '';
      let highestResWidth = 0;

      currentTranscodingVideoId = videoId;
      await db.execute('UPDATE Videos SET status = ? WHERE id = ?', ['processing', videoId]);
      io.emit('video-progress-' + videoId, { status: 'processing', progress: 0 });

      // Generate Thumbnail consistently
      const relativeThumbPath = `processed/${videoId}/thumbnail.jpg`;
      const absoluteThumbDir = path.join(PROCESSED_DIR, String(videoId));
      const absoluteThumbPath = path.join(absoluteThumbDir, 'thumbnail.jpg');

      if (!fs.existsSync(absoluteThumbDir)) {
        fs.mkdirSync(absoluteThumbDir, { recursive: true });
      }

      await new Promise<void>((resolveThumb) => {
        const stat = fs.statSync(activeInputPath);
        if (!stat.isFile()) {
          resolveThumb();
          return;
        }
        ffmpeg(activeInputPath)
          .on('end', () => {
            console.log(`[SYSTEM] Generated thumbnail for VideoID: ${videoId}`);
            const omniThumb = absoluteThumbPath + '.omni';
            fs.renameSync(absoluteThumbPath, omniThumb);
            obfuscateFileInPlace(omniThumb);
            resolveThumb();
          })
          .on('error', (err) => {
            console.error(`[SYSTEM] Thumbnail generation failed:`, err);
            resolveThumb();
          })
          .seekInput('00:00:01')
          .frames(1)
          .outputOptions(['-q:v 2'])
          .output(absoluteThumbPath)
          .run();
      });

      await db.execute('UPDATE Videos SET thumbnail_url = ? WHERE id = ?', [`/${relativeThumbPath}`, videoId]);

      const { effectiveWidth, effectiveHeight, normalizedRotation, isVertical, sourceWidth, sourceHeight, sourcePixFmt } = videoMeta;
      let isSourceHardwareDecodeIncompatible = videoMeta.isHardwareDecodeIncompatible;

      console.log(`[SYSTEM] Detected source video resolution: ${sourceWidth}x${sourceHeight}, pix_fmt: ${sourcePixFmt}, rotation: ${normalizedRotation}°`);
      if (normalizedRotation !== 0) {
        console.log(`[SYSTEM] Video memiliki rotasi ${normalizedRotation}°. Mengalihkan ke software decode agar orientasi tegak terjaga sempurna.`);
      }
      console.log(`[SYSTEM] Effective orientation: ${effectiveWidth}x${effectiveHeight} (${isVertical ? 'PORTRAIT' : 'LANDSCAPE'})`);

      // Phase 1 (Efficiency Pass) & Phase 2 (Quality Pass) Hybrid Transcoding
      // Menggunakan sumber konfigurasi terpadu & guard anti-upscale (144p s.d. 2K/1440p)
      const activeResolutions = selectTargetResolutions(encodingSettings, effectiveWidth, effectiveHeight);

      if (activeResolutions.length === 0) {
        throw new Error('No active resolutions were processed - check admin configuration');
      }

      const phase1Resolutions = activeResolutions.filter(([, config]) => config.height <= 480);
      const phase2Resolutions = activeResolutions.filter(([, config]) => config.height > 480);

      const totalWeight = (phase1Resolutions.length > 0 ? 40 : 0) + (phase2Resolutions.length > 0 ? 60 : 0);
      let currentProgressBase = 0;

      const runPhase = async (resolutions: any[], passName: string, preset: string, weightInfo: { base: number, weight: number }) => {
        if (resolutions.length === 0) return;
        console.log(`[SYSTEM] Starting ${passName} for VideoID: ${videoId} with resolutions:`, resolutions.map(r => r[0]).join(', '));

        // --- ADAPTIVE RESOLUTION COMPRESSION MATRIX (144p s.d. 2K / 1440p) ---
        const getTargetBox = (profile: (typeof RESOLUTION_PROFILES)[ResolutionKey]) =>
          getTargetDimensions(profile, isVertical);

        const buildSoftwareScaleFilter = (profile: (typeof RESOLUTION_PROFILES)[ResolutionKey]) => {
          const { targetW, targetH } = getTargetBox(profile);
          return `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`;
        };

        // --- TAHAP 67.0: ASPECT RATIO SAFEGUARD ---
        const buildPureGPUVRAMArgs = (inputPath: string, outputPath: string, targetResName: string) => {
          const profile = RESOLUTION_PROFILES[targetResName as ResolutionKey] || RESOLUTION_PROFILES['720p'];
          const { targetW, targetH } = getTargetBox(profile);
          const scaleFilter = `scale_cuda=${targetW}:${targetH}:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1`;

          const args = [
            '-progress', 'pipe:1',
            '-nostats',

            // Demuxer Fixes & Timestamp Sync
            '-fflags', '+genpts+discardcorrupt',
            '-avoid_negative_ts', 'make_zero',
            '-analyzeduration', '100M',
            '-probesize', '100M',

            // --- OPTIMIZED NVENC COMPRESSION COMMAND GENERATOR (TAHAP 55.4) ---
            '-hwaccel', 'cuda',
            '-hwaccel_output_format', 'cuda',
            '-i', inputPath,
            '-vf', scaleFilter,
            '-c:v', 'h264_nvenc',
            '-preset', gpuProfile.recommendedPreset,
            '-rc', 'vbr',                  // Variable Bitrate Mode
            '-cq', profile.cq.toString(),  // Constant Quality Threshold
            '-b:v', profile.bitrate,       // Target Average Bitrate
            '-maxrate', profile.maxrate,   // Peak Maximum Bitrate
            '-bufsize', profile.bufsize,   // Rate Control Buffer
            '-spatial_aq', '1'             // Spatial Adaptive Quantization (Ketajaman Tekstur - Didukung Maxwell & Ampere)
          ];

          // Temporal AQ hanya untuk Pascal (CC 6.0) ke atas (Mencegah crash pada GTX 900 series / Maxwell)
          if (gpuProfile.supportsTemporalAQ) {
            args.push('-temporal_aq', '1');
          }

          args.push(
            '-c:a', 'aac',
            '-b:a', profile.audioBitrate, // Dynamic Audio Bitrate per tier (64k - 192k)
            '-ac', '2',
            '-y', outputPath
          );

          return args;
        };

        // --- TIER 2: ROBUST NVENC GPU ENGINE (SOFTWARE DECODE + NVENC HARDWARE ENCODE) ---
        // Penyelamat untuk Zoom, WebRTC, High 4:4:4, variable framerate, atau resolusi non-standar
        const buildRobustNVENCArgs = (inputPath: string, outputPath: string, targetResName: string) => {
          const profile = RESOLUTION_PROFILES[targetResName as ResolutionKey] || RESOLUTION_PROFILES['720p'];
          const scaleFilter = buildSoftwareScaleFilter(profile);

          const args = [
            '-progress', 'pipe:1',
            '-nostats',
            '-fflags', '+genpts+discardcorrupt',
            '-avoid_negative_ts', 'make_zero',
            '-analyzeduration', '100M',
            '-probesize', '100M',
            '-i', inputPath,
            '-vf', scaleFilter,
            '-c:v', 'h264_nvenc',
            '-preset', gpuProfile.recommendedPreset,
            '-rc', 'vbr',
            '-cq', profile.cq.toString(),
            '-b:v', profile.bitrate,
            '-maxrate', profile.maxrate,
            '-bufsize', profile.bufsize,
            '-spatial_aq', '1'
          ];

          if (gpuProfile.supportsTemporalAQ) {
            args.push('-temporal_aq', '1');
          }

          args.push(
            '-c:a', 'aac',
            '-b:a', profile.audioBitrate,
            '-ac', '2',
            '-y', outputPath
          );

          return args;
        };

        // --- TIER 3: UNIVERSAL CPU SOFTWARE FALLBACK ENGINE (libx264) ---
        // Jaring pengaman mutlak jika GPU NVENC mengalami kendala driver/session limit
        const buildCPUFallbackArgs = (inputPath: string, outputPath: string, targetResName: string) => {
          const profile = RESOLUTION_PROFILES[targetResName as ResolutionKey] || RESOLUTION_PROFILES['720p'];
          const scaleFilter = buildSoftwareScaleFilter(profile);

          return [
            '-progress', 'pipe:1',
            '-nostats',
            '-fflags', '+genpts+discardcorrupt',
            '-avoid_negative_ts', 'make_zero',
            '-analyzeduration', '100M',
            '-probesize', '100M',
            '-i', inputPath,
            '-vf', scaleFilter,
            '-c:v', 'libx264',
            '-preset', 'veryfast',
            '-crf', '23',
            '-c:a', 'aac',
            '-b:a', profile.audioBitrate,
            '-ac', '2',
            '-y', outputPath
          ];
        };

        const runFFmpegCommand = (engineName: string, args: string[], uploadIdStr: string): Promise<void> => {
          return new Promise<void>((resolve, reject) => {
            const stderrBuffer: string[] = [];
            const ffmpegProc = spawn('ffmpeg', args);

            if (uploadIdStr) activeFFmpegProcesses.set(uploadIdStr, ffmpegProc);
            const activeJob = activeTranscodingJobs.get(videoId);
            if (activeJob) {
              activeJob.ffmpegCommand = ffmpegProc;
            }

            let fileTotalDuration = detectedVideoDuration || 0;
            let lastProgressEmit = 0;
            let lastEmitTimestamp = 0;
            let remainder = '';

            ffmpegProc.stdout.on('data', (chunk: any) => {
              remainder += chunk.toString();
              const lines = remainder.split('\n');
              remainder = lines.pop() || '';

              for (const line of lines) {
                const [key, value] = line.trim().split('=');
                // --- STRICT 99% CAP FFMPEG PARSER + THROTTLED SOCKET EMISSION (STAGE 1.2) ---
                if (key === 'out_time_ms') {
                  const microseconds = parseInt(value, 10);
                  if (!isNaN(microseconds) && fileTotalDuration > 0) {
                    const currentSeconds = microseconds / 1000000;
                    const calculatedPercent = Math.min(99, Math.max(1, Math.floor((currentSeconds / fileTotalDuration) * 100)));

                    const passProgress = (calculatedPercent * weightInfo.weight) / 100;
                    const totalProgress = Math.min(99, Math.floor(weightInfo.base + passProgress));

                    if (uploadIdStr) {
                      encodingProgressMap.set(uploadIdStr, totalProgress);
                    }
                    encodingProgressMap.set(String(videoId), totalProgress);
                    const currentJob = activeTranscodingJobs.get(videoId);
                    if (currentJob) {
                      currentJob.lastProgressAt = Date.now();
                      currentJob.progress = totalProgress;
                    }

                    const now = Date.now();
                    // Throttling: Emit hanya jika progress naik DAN (selisih >= 300ms ATAU mencapai batas 99%)
                    if (totalProgress > lastProgressEmit && (now - lastEmitTimestamp >= 300 || totalProgress === 99)) {
                      lastProgressEmit = totalProgress;
                      lastEmitTimestamp = now;
                      io.emit('video-progress-' + videoId, {
                        status: 'processing',
                        progress: totalProgress,
                        encodingProgress: totalProgress,
                        resolution: `${passName} (${resolutions.map(r => r[0]).join(', ')})`,
                        engine: `NVENC (${engineName})`
                      });
                    }
                  }
                }
              }
            });

            ffmpegProc.stderr.on('data', (chunk: any) => {
              const logStr = chunk.toString();
              const lines = logStr.split('\n');
              for (const l of lines) {
                const trimmed = l.trim();
                if (trimmed) {
                  stderrBuffer.push(trimmed);
                  if (stderrBuffer.length > 25) stderrBuffer.shift();
                }
              }
              if (!fileTotalDuration) {
                const durationMatch = logStr.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/) || logStr.match(/Duration:\s*(\d+):(\d+):(\d+)/);
                if (durationMatch) {
                  const h = parseFloat(durationMatch[1]);
                  const m = parseFloat(durationMatch[2]);
                  const s = parseFloat(durationMatch[3]);
                  fileTotalDuration = h * 3600 + m * 60 + s;
                  console.log(`[FFMPEG PROBE] Durasi Total Video Detected: ${fileTotalDuration} Detik (ID: ${uploadIdStr})`);
                }
              }
            });

            ffmpegProc.on('close', async (code) => {
              if (uploadIdStr) activeFFmpegProcesses.delete(uploadIdStr);

              if (code === 0) {
                resolve();
              } else {
                const recentStderr = stderrBuffer.slice(-5).join(' | ');
                const error = new Error(`${engineName} exited with code ${code}. Stderr: ${recentStderr}`);
                (error as any).code = code;
                (error as any).wasKilled = ffmpegProc.killed;
                reject(error);
              }
            });

            ffmpegProc.on('error', (err) => {
              if (uploadIdStr) activeFFmpegProcesses.delete(uploadIdStr);
              (err as any).wasKilled = ffmpegProc.killed;
              reject(err);
            });
          });
        };

        // --- MULTI-TIER TRANSCODING ENGINE DENGAN AUTOMATIC FALLBACK ---
        const executeTranscodingWithFallback = async (uploadIdStr: string, inputPath: string, outputPath: string, targetResName: string) => {
          const cleanOutput = () => {
            try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (e) { /* ignore */ }
          };

          const forceCpuOnly = encodingSettings.engine === 'cpu';

          // 1. Coba Tier 1: Pure CUDA VRAM Transcoding jika input kompatibel & engine bukan CPU-only
          if (!forceCpuOnly && !isSourceHardwareDecodeIncompatible) {
            try {
              console.log(`[PURE GPU VRAM 54.4] Memulai 100% Pure CUDA VRAM Transcoding untuk ID: ${uploadIdStr} (Res: ${targetResName})...`);
              const tier1Args = buildPureGPUVRAMArgs(inputPath, outputPath, targetResName);
              await runFFmpegCommand('Pure CUDA VRAM', tier1Args, uploadIdStr);
              console.log(`[PURE GPU VRAM 54.4] Sub-pass resolution ${targetResName} completed for ID: ${uploadIdStr}`);
              return;
            } catch (tier1Err: any) {
              if (tier1Err.wasKilled) throw tier1Err;
              console.warn(`[PURE GPU VRAM 54.4 WARNING] Pure CUDA VRAM gagal untuk ${targetResName} (Exit Code: ${tier1Err.code}). Beralih otomatis ke Robust NVENC Fallback...`);
              // Tandai agar subpass berikutnya langsung menggunakan Tier 2 tanpa membuang waktu
              isSourceHardwareDecodeIncompatible = true;
              cleanOutput();
            }
          }

          // 2. Coba Tier 2: Robust NVENC GPU Pipeline (Software Decode + GPU NVENC Encoding)
          // 100% kompatibel dengan Zoom recordings, WebRTC, High 4:4:4, odd resolutions, dll.
          if (!forceCpuOnly) {
            try {
              console.log(`[ROBUST GPU NVENC] Memulai Transcoding Robust NVENC untuk ID: ${uploadIdStr} (Res: ${targetResName})...`);
              const tier2Args = buildRobustNVENCArgs(inputPath, outputPath, targetResName);
              await runFFmpegCommand('Robust NVENC GPU', tier2Args, uploadIdStr);
              console.log(`[ROBUST GPU NVENC] Sub-pass resolution ${targetResName} completed for ID: ${uploadIdStr}`);
              return;
            } catch (tier2Err: any) {
              if (tier2Err.wasKilled) throw tier2Err;
              console.warn(`[ROBUST GPU NVENC WARNING] Robust NVENC gagal untuk ${targetResName} (Exit Code: ${tier2Err.code}). Beralih ke Universal CPU Fallback...`);
              cleanOutput();
            }
          }

          // 3. Coba Tier 3: Universal Software Fallback (CPU libx264)
          // Jaring pengaman mutlak jika GPU NVENC mengalami masalah driver atau session limit
          console.log(`[CPU FALLBACK] Memulai Universal CPU libx264 Transcoding untuk ID: ${uploadIdStr} (Res: ${targetResName})...`);
          const tier3Args = buildCPUFallbackArgs(inputPath, outputPath, targetResName);
          await runFFmpegCommand('Universal CPU libx264', tier3Args, uploadIdStr);
          console.log(`[CPU FALLBACK] Sub-pass resolution ${targetResName} completed for ID: ${uploadIdStr}`);
        };

        for (let i = 0; i < resolutions.length; i++) {
          const [resKey, resConfig] = resolutions[i];
          const outputPath = path.join(PROCESSED_DIR, `processed-${videoId}-${resKey}.mp4`);
          try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (e) { /* ignore */ }

          await executeTranscodingWithFallback(uploadId || '', activeInputPath, outputPath, resKey);
        }
      };

      try {
        if (phase1Resolutions.length > 0) {
          const weight = (40 / totalWeight) * 100;
          await runPhase(phase1Resolutions, 'Phase 1 (Efficiency)', 'p1', { base: currentProgressBase, weight });
          currentProgressBase += weight;
        }

        if (phase2Resolutions.length > 0) {
          const weight = (60 / totalWeight) * 100;
          await runPhase(phase2Resolutions, 'Phase 2 (Quality)', 'p2', { base: currentProgressBase, weight });
          currentProgressBase += weight;
        }

        for (const [resKey, resConfig] of activeResolutions) {
          const publicUrl = `/processed/processed-${videoId}-${resKey}.mp4`;
          const actualPath = path.join(PROCESSED_DIR, `processed-${videoId}-${resKey}.mp4`);
          const omniPath = actualPath + '.omni';

          if (fs.existsSync(actualPath)) {
            fs.renameSync(actualPath, omniPath);
            obfuscateFileInPlace(omniPath);
          }

          const resConfigAny = resConfig as any;
          const [existingRes]: any = await db.query('SELECT id FROM VideoResolutions WHERE video_id = ? AND resolution = ?', [videoId, resKey]);

          if (existingRes && existingRes.length > 0) {
            await db.execute('UPDATE VideoResolutions SET url = ?, status = ? WHERE id = ?', [publicUrl, 'ready', existingRes[0].id]);
          } else {
            await db.execute('INSERT INTO VideoResolutions (video_id, resolution, url, status) VALUES (?, ?, ?, ?)', [videoId, resKey, publicUrl, 'ready']);
          }

          if (resConfigAny.width > highestResWidth) {
            highestResWidth = resConfigAny.width;
            highestResUrl = publicUrl;
          }
        }

        // Hasilkan master HLS playlist (#EXT-X-STREAM-INF) lengkap dengan metadata resolusi & bandwidth (144p s.d. 2K)
        try {
          const masterPlaylistContent = buildMasterHlsPlaylist(activeResolutions, videoId, isVertical);
          fs.writeFileSync(path.join(PROCESSED_DIR, `processed-${videoId}-master.m3u8`), masterPlaylistContent);
        } catch (m3u8Err) {
          console.warn(`[SYSTEM] Gagal menulis master.m3u8 untuk VideoID ${videoId}:`, m3u8Err);
        }
      } catch (error: any) {
        throw new Error(`Hybrid Phase Transcoding failed: ${error.message}`);
      }

      // Persiapkan salinan video resolusi rendah untuk AI Multimodal (prioritas 360p/480p)
      let aiVideoCandidatePath = '';
      let isAiVideoTemp = false;

      try {
        const sortedRes = [...activeResolutions].sort((a: any, b: any) => a[1].height - b[1].height);
        if (sortedRes.length > 0) {
          const lowestResKey = sortedRes[0][0];
          const omniLowResPath = path.join(PROCESSED_DIR, `processed-${videoId}-${lowestResKey}.mp4.omni`);
          if (fs.existsSync(omniLowResPath)) {
            const tempAiPath = path.join(PROCESSED_DIR, `temp-ai-${videoId}.mp4`);
            fs.copyFileSync(omniLowResPath, tempAiPath);
            obfuscateFileInPlace(tempAiPath); // Pulihkan header MP4 standar dari .omni
            aiVideoCandidatePath = tempAiPath;
            isAiVideoTemp = true;
          }
        }
      } catch (prepErr) {
        console.warn(`[GEMINI PREP] Gagal menyiapkan salinan resolusi rendah untuk AI:`, prepErr);
      }

      // Hapus file sumber mentah (uploads/) untuk menghemat ruang disk (Stage 1.6)
      if (fs.existsSync(activeInputPath)) {
        try { fs.unlinkSync(activeInputPath); } catch (e) { /* ignore */ }
      }

      // STAGE 77.8: Finalisasi record master video SEGERA setelah transcoding FFmpeg selesai
      await db.execute('UPDATE Videos SET status = ?, url = ?, duration = COALESCE(NULLIF(?, 0), duration, 0) WHERE id = ? OR upload_id = ?', ['ready', highestResUrl, detectedVideoDuration, videoId, uploadId || '']);
      if (uploadId) {
        encodingProgressMap.set(uploadId, 100);
      }
      await systemLog('INFO', 'FFmpeg', `Successfully completed multi-resolution processing for video ${videoId}`, { encodingTime: Math.round((Date.now() - startTime) / 1000) });
      console.log(`[SYSTEM] FFmpeg Transcoding PIPELINE SUCCESS for VideoID: ${videoId}. Status MARKED READY.`);

      // MANDATORY: Emit sinyal selesai (ready 100%) ke UI seketika
      io.emit('video-progress-' + videoId, { status: 'ready', progress: 100, encodingProgress: 100, url: highestResUrl });
      if (uploadId) {
        io.emit('encoding-progress-' + uploadId, { status: 'ready', progress: 100, encodingProgress: 100, url: highestResUrl });
      }
      invalidateStorageCache();

      currentTranscodingVideoId = null;

      // LEPASKAN KUNCI ANTREAN SEGERA agar video berikutnya dapat langsung memulai encoding!
      resolveQueue();

      // Jalankan pembuatan laporan Gemini AI secara asinkron di background (NON-BLOCKING)
      // KECUALI untuk video berjenis 'presentasi' (0 token, lewati Gemini sepenuhnya)
      const [vRows]: any = await db.query('SELECT class_type FROM Videos WHERE id = ?', [videoId]).catch(() => [[]]);
      const isPresentasi = vRows && vRows.length > 0 && (vRows[0].class_type || '').toLowerCase() === 'presentasi';

      if (isPresentasi) {
        console.log(`[SYSTEM] VideoID ${videoId} adalah sesi PRESENTASI. Melewati pembuatan laporan AI Gemini (0 Token).`);
        if (isAiVideoTemp && aiVideoCandidatePath && fs.existsSync(aiVideoCandidatePath)) {
          try { fs.unlinkSync(aiVideoCandidatePath); } catch (e) { /* ignore */ }
        }
      } else if (aiVideoCandidatePath) {
        generateGeminiAutoReportAsync(videoId, aiVideoCandidatePath, isAiVideoTemp).catch((err) => {
          console.error(`[GEMINI ASYNC ERROR] untuk VideoID ${videoId}:`, err);
        });
      }
    } catch (error: any) {
      console.error(`[SYSTEM] PIPELINE ERROR for VideoID: ${videoId}:`, error.message || error);
      await db.execute('UPDATE Videos SET status = ? WHERE id = ?', ['failed', videoId]);
      io.emit('video-progress-' + videoId, { status: 'failed', error: error.message || 'Processing failed' });
      if (uploadId) {
        io.emit('encoding-progress-' + uploadId, { status: 'failed', error: error.message || 'Processing failed' });
      }
      await systemLog('ERROR', 'FFmpeg', `Multi-resolution processing failed for video ${videoId}`, { error: error.message });

      // Cleanup source file (Stage 1.6)
      if (fs.existsSync(activeInputPath)) {
        try { fs.unlinkSync(activeInputPath); } catch (e) { /* ignore */ }
      }

      currentTranscodingVideoId = null;
      // Important to call resolveQueue even on error to unblock PQueue
      return resolveQueue();
    }

  });
}

// ============================================================================
// 6. API ROUTES (AUTH, RBAC, STUDIO, ADMIN CONFIG)
// ============================================================================

app.get('/api/settings/upload-limit', (req, res) => {
  res.json({ maxUploadSizeGB: encodingSettings.maxUploadSizeGB });
});

// --- Auth Routes ---
app.post('/api/auth/reset-request', async (req, res) => {
  try {
    const { fullName, email, complaint } = req.body;
    if (!fullName || !email || !complaint) {
      return res.status(400).json({ error: 'Please provide full name, email, and complaint' });
    }
    const ticketId = 'OMNI-' + Math.random().toString(36).substr(2, 6).toUpperCase();
    await db.execute(
      'INSERT INTO password_reset_requests (ticket_id, full_name, email, complaint) VALUES (?, ?, ?, ?)',
      [ticketId, fullName, email, complaint]
    );
    res.json({ ticketId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create reset request' });
  }
});

app.get('/api/auth/reset-status/:ticketId', async (req, res) => {
  try {
    const [rows]: any = await db.query('SELECT status, new_password FROM password_reset_requests WHERE ticket_id = ?', [req.params.ticketId]);
    if (rows.length === 0) return res.status(404).json({ error: 'Ticket not found' });
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch status' });
  }
});

app.post('/api/auth/register', async (req, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  try {
    const { email, password, firstName, lastName } = req.body;

    const [existing]: any = await db.execute('SELECT id FROM Users WHERE email = ?', [email]);
    if (existing.length > 0) return res.status(400).json({ error: 'Email already exists' });

    const hashedPassword = await bcrypt.hash(password, 10);

    const [result]: any = await db.execute(
      'INSERT INTO Users (email, password, firstName, lastName, role) VALUES (?, ?, ?, ?, ?)',
      [email, hashedPassword, firstName, lastName, 'user']
    );

    const token = jwt.sign({ id: result.insertId, email, role: 'user' }, JWT_SECRET);
    res.json({ token, user: { id: result.insertId, email, firstName, lastName, role: 'user' } });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  try {
    const { email, password } = req.body;
    const [users]: any = await db.execute('SELECT * FROM Users WHERE email = ?', [email]);

    if (users.length === 0) return res.status(401).json({ error: 'Invalid credentials' });

    const user = users[0];
    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) return res.status(401).json({ error: 'Invalid credentials' });

    // PASTIKAN TOKEN DIBUAT DENGAN VARIABEL JWT_SECRET STATIS
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    // PASTIKAN TOKEN DIKIRIMKAN SECARA EKSPLISIT DENGAN KEY 'token'
    res.json({
      message: 'Login successful',
      token: token,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/auth/me', authenticate, async (req: any, res) => {
  try {
    const [users]: any = await db.query('SELECT id, firstName, lastName, email, role FROM Users WHERE id = ?', [req.user.id]);
    if (users.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json(users[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// ==========================================
// --- SISTEM TIKET RESET PASSWORD (SELF-SERVICE) ---
// ==========================================

// 1. USER: Request Tiket Reset (Berdasarkan username)
app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    const [users]: any = await db.query('SELECT id FROM Users WHERE email = ?', [email]);
    if (users.length === 0) return res.status(404).json({ error: 'User tidak ditemukan' });

    const userId = users[0].id;
    // Generate Tiket Unik (contoh: RST-A1B2C3D4)
    const crypto = await import('crypto');
    const ticketCode = 'RST-' + crypto.randomBytes(4).toString('hex').toUpperCase();

    // Expired 24 jam dari sekarang
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await db.query(
      'INSERT INTO password_resets (user_id, ticket_code, expires_at) VALUES (?, ?, ?)',
      [userId, ticketCode, expiresAt]
    );

    res.json({ message: 'Tiket berhasil dibuat', ticket: ticketCode });
  } catch (error) {
    console.error('[FORGOT PWD ERROR]', error);
    res.status(500).json({ error: 'Gagal membuat tiket' });
  }
});

// 2. USER: Cek Status Tiket
app.get('/api/auth/reset-ticket/:ticket', async (req, res) => {
  try {
    const [tickets]: any = await db.query(
      'SELECT status, expires_at FROM password_resets WHERE ticket_code = ?',
      [req.params.ticket]
    );
    if (tickets.length === 0) return res.status(404).json({ error: 'Tiket tidak valid' });

    const ticket = tickets[0];
    if (new Date(ticket.expires_at) < new Date() && ticket.status === 'pending') {
      await db.query('UPDATE password_resets SET status = "expired" WHERE ticket_code = ?', [req.params.ticket]);
      return res.json({ status: 'expired' });
    }

    res.json({ status: ticket.status });
  } catch (error) {
    res.status(500).json({ error: 'Gagal mengecek tiket' });
  }
});

// 3. USER: Eksekusi Ganti Password (Jika tiket Approved)
app.post('/api/auth/execute-reset', async (req, res) => {
  try {
    const { ticket, newPassword } = req.body;
    const [tickets]: any = await db.query(
      'SELECT user_id, status FROM password_resets WHERE ticket_code = ?', [ticket]
    );

    if (tickets.length === 0) return res.status(404).json({ error: 'Tiket tidak valid' });
    if (tickets[0].status !== 'approved') return res.status(403).json({ error: 'Tiket belum disetujui atau sudah hangus' });

    // Hash password baru menggunakan bcryptjs dari scope atas file
    const hashedPassword = await bcrypt.hash(newPassword, 10);

    // Update password user & hanguskan tiket
    await db.query('UPDATE Users SET password = ? WHERE id = ?', [hashedPassword, tickets[0].user_id]);
    await db.query('UPDATE password_resets SET status = "used" WHERE ticket_code = ?', [ticket]);

    res.json({ message: 'Password berhasil diubah. Silakan login.' });
  } catch (error) {
    console.error('[EXECUTE RESET ERROR]', error);
    res.status(500).json({ error: 'Gagal mereset password' });
  }
});

// 4. ADMIN: Ambil Semua Tiket
app.get('/api/admin/password-tickets', async (req, res) => {
  try {
    const [tickets]: any = await db.query(`
        SELECT p.*, u.email, u.firstName, u.lastName 
        FROM password_resets p 
        JOIN Users u ON p.user_id = u.id 
        ORDER BY p.created_at DESC
      `);
    res.json(tickets);
  } catch (error) {
    res.status(500).json({ error: 'Gagal mengambil data tiket' });
  }
});

// 5. ADMIN: Setujui (Approve) Tiket
app.put('/api/admin/password-tickets/:id/approve', async (req, res) => {
  try {
    await db.query('UPDATE password_resets SET status = "approved" WHERE id = ?', [req.params.id]);
    res.json({ message: 'Tiket disetujui' });
  } catch (error) {
    res.status(500).json({ error: 'Gagal menyetujui tiket' });
  }
});

// ==========================================
// --- TAHAP 3: API PENGATURAN PROFIL & AVATAR ---
// ==========================================

// 1. GET: Ambil Data Profil User Saat Ini
app.get('/api/user/profile', authenticate, async (req: any, res) => {
  try {
    const [users]: any = await db.query(
      'SELECT id, email, firstName, lastName, avatar_url FROM users WHERE id = ?',
      [req.user.id]
    );
    if (users.length === 0) return res.status(404).json({ error: 'User tidak ditemukan' });
    res.json(users[0]);
  } catch (error) {
    console.error('[GET PROFILE ERROR]', error);
    res.status(500).json({ error: 'Gagal mengambil data profil' });
  }
});

// 2. PUT: Update Data Teks Profil & Password
app.put('/api/user/profile', authenticate, async (req: any, res) => {
  try {
    const { firstName, lastName, email, currentPassword, newPassword } = req.body;
    const userId = req.user.id;

    // Jika user ingin ganti password, wajib validasi password lama
    if (newPassword && currentPassword) {
      const [users]: any = await db.query('SELECT password FROM users WHERE id = ?', [userId]);
      const isMatch = await bcrypt.compare(currentPassword, users[0].password);

      if (!isMatch) return res.status(400).json({ error: 'Password saat ini salah!' });

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      await db.query(
        'UPDATE users SET firstName = ?, lastName = ?, email = ?, password = ? WHERE id = ?',
        [firstName, lastName, email, hashedPassword, userId]
      );
    } else {
      // Update profil biasa tanpa ganti password
      await db.query(
        'UPDATE users SET firstName = ?, lastName = ?, email = ? WHERE id = ?',
        [firstName, lastName, email, userId]
      );
    }
    res.json({ message: 'Profil berhasil diperbarui' });
  } catch (error) {
    console.error('[UPDATE PROFILE ERROR]', error);
    res.status(500).json({ error: 'Gagal memperbarui profil' });
  }
});

// 3. POST: Upload Foto Profil (Avatar)
app.post('/api/user/avatar', authenticate, (req: any, res: any, next: any) => {
  uploadAvatar.single('avatar')(req, res, next);
}, async (req: any, res: any) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Tidak ada file gambar yang diunggah' });

    const avatarUrl = '/uploads/avatars/' + req.file.filename;
    await db.query('UPDATE users SET avatar_url = ? WHERE id = ?', [avatarUrl, req.user.id]);

    res.json({ message: 'Foto profil berhasil diperbarui', avatar_url: avatarUrl });
  } catch (error) {
    console.error('[UPLOAD AVATAR ERROR]', error);
    res.status(500).json({ error: 'Gagal mengunggah foto profil' });
  }
});

// --- Studio & Video Management Routes ---
/**
 * Mengambil analitik seluruh video milik kreator secara agregat agar
 * totalWatchTime, totalViews, dan statistik per video selalu konsisten.
 */
async function fetchCreatorVideoAnalytics(creatorId: number | string) {
  const [videoRows]: any = await db.query(`
    SELECT
      v.id,
      v.title,
      v.thumbnail_url,
      v.thumbnail,
      v.duration,
      v.created_at,
      GREATEST(COALESCE(v.views, 0), COALESCE(vw.total_views, 0), COALESCE(vs.views, 0)) AS views,
      GREATEST(COALESCE(v.watch_time, 0), COALESCE(va.total_duration, 0), COALESCE(vs.watch_time_seconds, 0)) AS watch_time,
      COALESCE(lk.total_likes, 0) AS likes,
      COALESCE(cm.total_comments, 0) AS comments
    FROM Videos v
    LEFT JOIN (
      SELECT video_id, COUNT(id) AS total_views
      FROM Views
      GROUP BY video_id
    ) vw ON vw.video_id = v.id
    LEFT JOIN (
      SELECT video_id, COALESCE(SUM(duration), 0) AS total_duration
      FROM video_analytics
      GROUP BY video_id
    ) va ON va.video_id = v.id
    LEFT JOIN video_stats vs ON vs.video_id = v.id
    LEFT JOIN (
      SELECT video_id, COUNT(id) AS total_likes
      FROM Likes
      WHERE type = 'like'
      GROUP BY video_id
    ) lk ON lk.video_id = v.id
    LEFT JOIN (
      SELECT video_id, COUNT(id) AS total_comments
      FROM Comments
      GROUP BY video_id
    ) cm ON cm.video_id = v.id
    WHERE v.user_id = ? AND v.deleted_at IS NULL
    ORDER BY v.created_at DESC
  `, [creatorId]);

  const videos = (videoRows || []).map((v: any) => {
    const watchTime = Number(v.watch_time) || 0;
    return {
      ...v,
      views: Number(v.views) || 0,
      watch_time: watchTime,
      watch_time_seconds: watchTime,
      likes: Number(v.likes) || 0,
      comments: Number(v.comments) || 0
    };
  });

  const totalWatchTime = videos.reduce((sum: number, v: any) => sum + v.watch_time, 0);
  const totalViews = videos.reduce((sum: number, v: any) => sum + v.views, 0);
  const totalLikes = videos.reduce((sum: number, v: any) => sum + v.likes, 0);
  const totalComments = videos.reduce((sum: number, v: any) => sum + v.comments, 0);
  const watchedVideosCount = videos.reduce((count: number, v: any) => count + (v.watch_time > 0 ? 1 : 0), 0);

  return {
    global: {
      totalVideos: videos.length,
      totalViews,
      totalWatchTime,
      totalLikes,
      totalComments,
      watchedVideosCount
    },
    videos
  };
}

app.get('/api/analytics/creator-overview', authenticate, async (req: any, res) => {
  try {
    const analytics = await fetchCreatorVideoAnalytics(req.user.id);
    res.json(analytics.global);
  } catch (err) {
    console.error('Fetch creator overview error:', err);
    res.status(500).json({ error: 'Failed to fetch analytics' });
  }
});

app.get('/api/studio/videos', authenticate, async (req: any, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  try {
    const [videos]: any = await db.execute(`
      SELECT v.*, 
        GREATEST(COALESCE(v.views, 0), COALESCE(vw.total_views, 0), COALESCE(vs.views, 0)) as views,
        GREATEST(COALESCE(v.watch_time, 0), COALESCE(va.total_duration, 0), COALESCE(vs.watch_time_seconds, 0)) as watch_time 
      FROM Videos v
      LEFT JOIN (
        SELECT video_id, COUNT(id) AS total_views FROM Views GROUP BY video_id
      ) vw ON vw.video_id = v.id
      LEFT JOIN (
        SELECT video_id, COALESCE(SUM(duration), 0) AS total_duration FROM video_analytics GROUP BY video_id
      ) va ON va.video_id = v.id
      LEFT JOIN video_stats vs ON vs.video_id = v.id
      WHERE v.user_id = ? AND v.deleted_at IS NULL
      ORDER BY v.created_at DESC
    `, [req.user.id]);

    // Cast watch_time explicitly to guarantee number processing
    const processedVideos = videos.map((v: any) => ({
      ...v,
      watch_time: Number(v.watch_time) || 0,
      views: Number(v.views) || 0
    }));

    res.json(processedVideos);
  } catch (error) {
    console.error('Fetch studio videos error:', error);
    res.status(500).json({ error: 'Failed to fetch studio videos' });
  }
});

const activeMerges = new Set<string>();
const queuedOrActiveVideos = new Set<number>();

app.post('/api/videos/draft', authenticate, async (req: any, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  try {
    const {
      title,
      description,
      allowDownload,
      student_name,
      program_id,
      meeting_number,
      session_date,
      teacher_note,
      teacherNote,
      class_type,
      classType,
      student_age,
      studentAge,
      material,
      materi,
      lesson_material,
      session_number,
      sessionNumber,
      sesi
    } = req.body;

    // Helper sanitasi integer aman dari string 'undefined' / 'null' / NaN
    const parseSafeInt = (val: any): number | null => {
      if (!val || val === 'undefined' || val === 'null' || isNaN(Number(val))) return null;
      const parsed = parseInt(val, 10);
      return isNaN(parsed) ? null : parsed;
    };

    let safeProgramId = parseSafeInt(program_id);
    const rawClassType = (class_type || classType || 'normal').toLowerCase();
    const safeClassType = ['trial', 'presentasi'].includes(rawClassType) ? rawClassType : 'normal';
    // Untuk trial dan presentasi, nomor pertemuan tidak diwajibkan (null)
    const safeMeetingNumber = (safeClassType === 'trial' || safeClassType === 'presentasi') ? null : parseSafeInt(meeting_number);
    const safeStudentAge = (student_age || studentAge || '').toString().trim() || null;
    const safeMaterial = (material || materi || lesson_material || '').trim() || null;
    const safeSessionNumber = (session_number || sessionNumber || sesi || '').trim() || null;
    const safeSessionDate = (session_date && session_date !== 'undefined' && session_date !== 'null') ? session_date : null;
    const safeTeacherNote = (teacher_note || teacherNote || '').trim() || null;

    // Verifikasi keberadaan program_id di tabel Programs sebelum insert untuk cegah Foreign Key error
    if (safeProgramId !== null) {
      const [progCheck]: any = await db.query('SELECT id FROM Programs WHERE id = ?', [safeProgramId]);
      if (!progCheck || progCheck.length === 0) {
        safeProgramId = null; // Reset ke NULL jika ID program tidak ada di DB
      }
    }

    const INDO_MONTHS_BACKEND = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
    ];
    const formatIndonesianDateBackend = (dateVal: any): string => {
      if (!dateVal) return '';
      const cleanDate = String(dateVal).split('T')[0];
      const parts = cleanDate.split('-');
      if (parts.length === 3) {
        const y = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10) - 1;
        const d = parseInt(parts[2], 10);
        if (m >= 0 && m < 12 && !isNaN(d) && !isNaN(y)) {
          return `${d} ${INDO_MONTHS_BACKEND[m]} ${y}`;
        }
      }
      return '';
    };

    const formatSessionBackend = (sVal: any): string => {
      if (!sVal) return '';
      const s = String(sVal).trim();
      if (!s) return '';
      if (/^\d+$/.test(s)) return `Sesi ${s}`;
      const numMatch = s.match(/^(\d+)\s*sesi$/i);
      if (numMatch) return `Sesi ${numMatch[1]}`;
      if (/^sesi\s+/i.test(s)) return s.replace(/^sesi\s+/i, 'Sesi ');
      return s;
    };

    let safeTitle = (title || '').trim();
    // Jika judul tidak diisi atau default 'Untitled', otomatis gunakan format sesuai jenis kelas
    if (!safeTitle || safeTitle.toLowerCase() === 'untitled') {
      const sName = (student_name || '').trim();
      const sDate = formatIndonesianDateBackend(safeSessionDate || new Date().toISOString().split('T')[0]);
      const sSesi = formatSessionBackend(safeSessionNumber);
      if (safeClassType === 'presentasi') {
        if (sName && sDate) {
          safeTitle = `Presentasi ${sName} ${sDate}`;
        } else if (sName) {
          safeTitle = `Presentasi ${sName}`;
        } else if (sDate) {
          safeTitle = `Presentasi ${sDate}`;
        } else {
          safeTitle = 'Presentasi Siswa';
        }
      } else {
        if (sName && sSesi && sDate) {
          safeTitle = `${sName} ${sSesi} ${sDate}`;
        } else if (sName && sDate) {
          safeTitle = `${sName} ${sDate}`;
        } else if (sName && sSesi) {
          safeTitle = `${sName} ${sSesi}`;
        } else if (sName) {
          safeTitle = sName;
        } else if (sDate) {
          safeTitle = sDate;
        } else {
          safeTitle = 'Laporan Pembelajaran';
        }
      }
    }

    // Default template deskripsi untuk presentasi jika deskripsi masih kosong
    let safeDescription = (description || '').trim();
    if (!safeDescription && safeClassType === 'presentasi') {
      const sName = (student_name || '').trim() || '{Nama}';
      let pName = '{Program}';
      if (safeProgramId !== null) {
        const [progRows]: any = await db.query('SELECT program_name FROM Programs WHERE id = ?', [safeProgramId]);
        if (progRows && progRows.length > 0) pName = progRows[0].program_name;
      }
      const sDate = formatIndonesianDateBackend(safeSessionDate || new Date().toISOString().split('T')[0]);
      safeDescription = `*PRESENTASI PROJECT*\nTanggal: ${sDate}\nNama: ${sName}\nProgram: ${pName}\n\nVideo dokumentasi presentasi hasil karya dan project siswa di Koding Akademi.`;
    }

    // Layer 3: Database Insertion Idempotency (Berdasarkan upload_id unik per tugas unggahan, bukan berdasarkan judul)
    const clientUploadId = (req.body.uploadId || '').toString().trim();
    if (clientUploadId) {
      const [existing]: any = await db.query(
        `SELECT id FROM Videos WHERE user_id = ? AND upload_id = ? LIMIT 1`,
        [req.user.id, clientUploadId]
      );

      if (existing && existing.length > 0) {
        await db.execute(
          'UPDATE Videos SET title = ?, description = COALESCE(NULLIF(?, ""), description), teacher_note = COALESCE(?, teacher_note), class_type = ?, student_age = ?, material = COALESCE(?, material), session_number = COALESCE(?, session_number) WHERE id = ?',
          [safeTitle, safeDescription, safeTeacherNote, safeClassType, safeStudentAge, safeMaterial, safeSessionNumber, existing[0].id]
        ).catch(() => { });
        return res.json({ id: existing[0].id, uploadId: clientUploadId });
      }
    }

    const uploadId = clientUploadId || `up_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    const [result]: any = await db.execute(
      'INSERT INTO Videos (user_id, title, description, status, allow_download, student_name, program_id, meeting_number, session_date, upload_id, teacher_note, class_type, student_age, material, session_number) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        req.user.id,
        safeTitle,
        safeDescription || description || '',
        'pending',
        allowDownload ? 1 : 0,
        student_name?.trim() || null,
        safeProgramId,
        safeMeetingNumber,
        safeSessionDate,
        uploadId,
        safeTeacherNote,
        safeClassType,
        safeStudentAge,
        safeMaterial,
        safeSessionNumber
      ]
    );
    res.json({ id: result.insertId, uploadId });
  } catch (error) {
    console.error('Create draft error:', error);
    res.status(500).json({ error: 'Failed to create draft' });
  }
});

const upload = multer({
  dest: UPLOAD_DIR, // TETAP gunakan variabel destinasi lama yang sudah terdefinisi di file ini
  limits: {
    fileSize: 2 * 1024 * 1024 * 1024, // Batas aman maksimal 2GB
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedExtensions = ['.mp4', '.mov', '.ts', '.mpeg', '.m4v'];

    // Daftar MIME yang sah (Termasuk penangkal jebakan TypeScript .ts)
    const allowedMimes = [
      'video/mp4',
      'video/quicktime',         // .mov (Apple)
      'video/mp2t',              // .ts (Transport Stream standar)
      'video/mpeg',              // .mpeg
      'application/typescript',  // <-- TRAP FIX: Node.js sering salah mendeteksi video .ts sebagai TypeScript
      'application/octet-stream' // <-- TRAP FIX: Beberapa browser mengirim video mpeg/ts sebagai binary mentah
    ];

    if (allowedExtensions.includes(ext) || allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Format ditolak! OmniHub hanya menerima file .mp4, .mov, .ts, dan .mpeg'));
    }
  }
});

// --- KONFIGURASI PENYIMPANAN FOTO PROFIL (AVATAR) ---
const avatarStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(process.cwd(), 'uploads/avatars');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'avatar-' + uniqueSuffix + path.extname(file.originalname));
  }
});
const uploadAvatar = multer({ storage: avatarStorage });

// --- PROCESS TRACKER & ABORT ENGINE (TAHAP 53) ---
export const encodingProgressMap = new Map<string, number>();
const activeFFmpegProcesses = new Map<string, any>();

// Endpoint Hentikan Paksa Pemrosesan (Abort API)
app.post('/api/video/abort-processing', async (req, res) => {
  const { uploadId } = req.body;

  if (!uploadId) {
    return res.status(400).json({ error: 'uploadId wajib diberikan' });
  }

  try {
    // 1. Hapus dari antrean transcode jika masih dalam status waiting
    const queueIdx = transcodeQueue.findIndex(job => job.uploadId === uploadId);
    if (queueIdx !== -1) {
      const [removed] = transcodeQueue.splice(queueIdx, 1);
      console.log(`[PROCESS KILLER] VideoID ${removed.videoId} (uploadId: ${uploadId}) berhasil dihapus dari antrean tunggu.`);
    }

    // 2. Matikan Child Process FFmpeg jika sedang berjalan
    if (activeFFmpegProcesses.has(uploadId)) {
      const proc = activeFFmpegProcesses.get(uploadId);
      try {
        proc.kill('SIGKILL'); // Hentikan paksa proses FFmpeg di Windows/Linux
        console.log(`[PROCESS KILLER] FFmpeg Process untuk ID ${uploadId} BERHASIL DIHENTIKAN PAKSA.`);
      } catch (e) {
        console.error(`[PROCESS KILLER ERROR] Gagal kill FFmpeg:`, e);
      }
      activeFFmpegProcesses.delete(uploadId);
    }

    // 3. Bersihkan Progress Map & Hapus Record MySQL jika ada
    encodingProgressMap.delete(uploadId);
    await db.query('DELETE FROM Videos WHERE upload_id = ? OR title LIKE ?', [uploadId, `%${uploadId}%`]);

    // 4. Memicu dispatcher agar slot GPU yang kosong segera memproses video berikutnya
    setTimeout(() => dispatchNextTranscodeJobs(), 100);

    res.json({ success: true, message: `Proses ${uploadId} berhasil dihentikan paksa.` });
  } catch (err) {
    console.error('[ABORT ERROR]:', err);
    res.status(500).json({ error: 'Gagal menghentikan proses.' });
  }
});

// --- SAFE ENCODING STATUS ENDPOINT (TAHAP 54.2) ---
// --- STRICT ENCODING STATUS API (TAHAP 54.9) ---
app.get('/api/video/encoding-status/:uploadId', async (req, res) => {
  const { uploadId } = req.params;
  const progress = encodingProgressMap.get(uploadId) || 0;

  try {
    const [rows]: any = await db.query('SELECT status FROM Videos WHERE upload_id = ? OR title LIKE ?', [uploadId, `%${uploadId}%`]);
    if (!rows || rows.length === 0) {
      return res.json({ encodingProgress: 0, status: 'queued' });
    }
    const dbStatus = rows[0].status;

    // Jika dbStatus ready tapi progress belum 100%, jaga status tetap processing
    let finalStatus = dbStatus;
    if (dbStatus === 'ready' && progress < 100) {
      finalStatus = 'processing';
    }

    res.json({
      encodingProgress: progress,
      status: finalStatus
    });
  } catch (err) {
    res.json({ encodingProgress: progress, status: 'queued' });
  }
});

app.post('/api/upload/chunk', authenticate, upload.single('chunk'), async (req: any, res) => {
  // Dalam endpoint upload chunk, catat byte yang diterima secara instan (Tahap 55.3)
  if (req.file && req.file.size) {
    totalBytesRx += req.file.size;
    rxBytesInCurrentWindow += req.file.size;
  }

  // Pertahankan jalur pipa jaringan tetap terbuka (Tahap 48 Optimization)
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Keep-Alive', 'timeout=30, max=1000');

  console.log('[API CALL] ' + req.originalUrl);
  try {
    const { chunkIndex, totalChunks, fileName, uploadId, videoId } = req.body;

    const chunkPath = path.join(CHUNK_DIR, `${uploadId}_${chunkIndex}`);
    fs.renameSync(req.file.path, chunkPath);

    let allUploaded = true;
    for (let i = 0; i < parseInt(totalChunks); i++) {
      if (!fs.existsSync(path.join(CHUNK_DIR, `${uploadId}_${i}`))) {
        allUploaded = false;
        break;
      }
    }

    if (allUploaded) {
      // Layer 2: Final Chunk Handoff Mem Lock (Unik per uploadId & videoId untuk hindari tabrakan antar berkas)
      const lockKey = `${req.user.id}_${uploadId}_${videoId}`;
      if (activeMerges.has(lockKey)) {
        console.log(`[IDEMPOTENCY] Caught duplicate merge trigger for ${fileName}`);
        return res.json({ status: 'waiting', message: 'Duplicate prevented' });
      }
      activeMerges.add(lockKey);

      // Auto-clear lock after 10 mins as a failsafe
      setTimeout(() => activeMerges.delete(lockKey), 600000);

      const finalPath = path.join(UPLOAD_DIR, `${uploadId}_${fileName}`);
      const writeStream = fs.createWriteStream(finalPath);

      const mergeNextChunk = (index: number) => {
        if (index >= parseInt(totalChunks)) {
          writeStream.end();
          return;
        }

        const chunkFile = path.join(CHUNK_DIR, `${uploadId}_${index}`);
        const stat = fs.statSync(chunkFile);
        if (!stat.isFile()) {
          return;
        }
        const readStream = fs.createReadStream(chunkFile);

        readStream.pipe(writeStream, { end: false });

        readStream.on('end', () => {
          try { fs.unlinkSync(chunkFile); } catch (e) { /* ignore */ }
          mergeNextChunk(index + 1);
        });

        readStream.on('error', (err) => {
          console.error(`[STREAM] Error reading chunk ${index}:`, err);
          writeStream.end();
        });
      };

      mergeNextChunk(0);

      writeStream.on('finish', async () => {
        // Place video into the Backend Decoding Queue visually and structurally
        // Apply Binar Obfuscation here
        const omniPath = finalPath + '.omni';
        fs.renameSync(finalPath, omniPath);
        obfuscateFileInPlace(omniPath);

        await db.execute('UPDATE Videos SET url = ?, status = ? WHERE id = ?', [`/uploads/${uploadId}_${fileName}`, 'waiting', videoId]);

        io.emit('video-progress-' + videoId, { status: 'waiting' });

        // Masukkan ke Fair-Share Multi-Tenant GPU Transcoding Scheduler
        const vidIdInt = parseInt(videoId);
        queueTranscodeJob({
          videoId: vidIdInt,
          userId: req.user?.id || 1,
          inputPath: omniPath,
          originalFilename: fileName,
          uploadId: uploadId,
          isObfuscated: true
        });

        // Clear active merge lock
        activeMerges.delete(lockKey);

        // INSTANTLY return response with accurate initial status (processing jika langsung dapat slot, waiting jika mengantre)
        const initialStatus = activeTranscodingJobs.has(vidIdInt) ? 'processing' : 'waiting';
        return res.json({ status: initialStatus });
      });

    } else {
      res.json({ status: 'uploading' });
    }
  } catch (error) {
    console.error('Chunk upload error:', error);
    res.status(500).json({ error: 'Chunk upload failed' });
  }
});

app.post('/api/videos/upload', authenticate, upload.single('video'), async (req: any, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  try {
    const omniPath = req.file.path + '.omni';
    fs.renameSync(req.file.path, omniPath);
    obfuscateFileInPlace(omniPath);

    // --- BENTENG DECOUPLING METADATA (TAHAP 38) ---
    // Memastikan judul tidak pernah mengutip fallback yang salah
    let sanitizedTitle = 'Untitled_Video';

    if (req.file) {
      sanitizedTitle = req.body && req.body.title ? req.body.title.trim() : req.file.originalname;
    } else if (req.body && req.body.title) {
      sanitizedTitle = req.body.title.trim();
    }

    // Jika sistem menerima request berupa array/batch, pastikan proses pembacaan title di dalam loop 
    // mengambil nilai dari req.files[i].originalname sebagai baseline mutlak.

    // --- OTOMATISASI AUTO-ENCODE REKAMAN KAMERA (TAHAP 41) ---
    try {
      const [result]: any = await db.execute(
        'INSERT INTO Videos (user_id, title, description, visibility, category_id, allow_download, url, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
          req.user.id,
          sanitizedTitle,
          req.body.description || '',
          req.body.visibility || 'public',
          req.body.categoryId ? parseInt(req.body.categoryId) : 1,
          req.body.allowDownload === 'true' || req.body.allowDownload === true ? 1 : 0,
          `/uploads/${req.file.filename}.omni`,
          'processing'
        ]
      );

      const newVideoId = result.insertId;
      console.log(`[SYSTEM] Video baru terdaftar. ID: ${newVideoId}. Memicu pipa NVENC otomatis...`);
      io.emit('video-progress-' + newVideoId, { status: 'waiting' });

      // Pemicu Instan: Langsung lemparkan VideoID ke mesin multi-resolution encoding NVENC
      if (typeof processVideo === 'function') {
        const uploadId = req.body.uploadId;
        queueTranscodeJob({
          videoId: newVideoId,
          userId: req.user?.id || 1,
          inputPath: omniPath,
          originalFilename: req.file.originalname,
          uploadId: uploadId,
          isObfuscated: true
        });
      }

      // Kirim respons ke frontend bahwa antrean telah diterima dan sedang diproses di background
      return res.json({
        success: true,
        videoId: newVideoId,
        message: 'Video berhasil disimpan di drive dan antrean encoding dimulai.'
      });
    } catch (err) {
      console.error('[DATABASE ERROR] Gagal mendaftarkan video baru:', err);
      return res.status(500).json({ error: true, message: 'Gagal menyimpan metadata video' });
    }
    // ---------------------------------------------------------
  } catch (error) {
    res.status(500).json({ error: 'Upload failed' });
  }
});

const uploadThumbnail = multer({ dest: THUMBNAIL_DIR });

app.patch('/api/videos/:id/thumbnail', authenticate, uploadThumbnail.single('thumbnail'), async (req: any, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  try {
    const videoId = req.params.id;
    if (!req.file) {
      return res.status(400).json({ error: 'No thumbnail file uploaded' });
    }

    const [videos]: any = await db.query('SELECT * FROM Videos WHERE id = ?', [videoId]);
    if (!videos || videos.length === 0) {
      return res.status(404).json({ error: 'Video not found' });
    }

    if (req.user.role !== 'admin' && videos[0].user_id !== req.user.id) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const timestamp = Date.now();
    const safeName = req.file.originalname.replace(/[^a-zA-Z0-9.-]/g, '');
    const newFileName = `custom-thumb-${timestamp}-${safeName}`;
    const newPath = path.join(THUMBNAIL_DIR, newFileName);

    fs.renameSync(req.file.path, newPath);

    const omniPath = newPath + '.omni';
    fs.renameSync(newPath, omniPath);
    obfuscateFileInPlace(omniPath);

    const publicUrl = `/thumbnails/${newFileName}`;
    await db.execute('UPDATE Videos SET thumbnail_url = ? WHERE id = ?', [publicUrl, videoId]);

    res.json({ success: true, url: publicUrl });
  } catch (error) {
    console.error('Thumbnail upload error:', error);
    res.status(500).json({ error: 'Failed to upload thumbnail' });
  }
});

app.patch('/api/videos/:id/progress', authenticate, async (req: any, res) => {
  res.json({ success: true });
});

app.patch('/api/videos/:id', authenticate, async (req: any, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  try {
    const { title, description } = req.body;
    if (req.user.role === 'admin') {
      await db.execute('UPDATE Videos SET title = ?, description = ? WHERE id = ?', [title, description, req.params.id]);
    } else {
      await db.execute('UPDATE Videos SET title = ?, description = ? WHERE id = ? AND user_id = ?', [title, description, req.params.id, req.user.id]);
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update video' });
  }
});

app.post('/api/videos/:id/generate-report', authenticate, async (req: any, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  const videoId = parseInt(req.params.id, 10);
  if (isNaN(videoId)) return res.status(400).json({ error: 'ID video tidak valid' });

  try {
    const {
      class_type,
      classType,
      student_age,
      studentAge,
      material,
      materi,
      teacher_note,
      teacherNote,
      student_name,
      studentName,
      meeting_number,
      meetingNumber
    } = req.body || {};

    const updates: string[] = [];
    const values: any[] = [];

    const effectiveClassType = (class_type || classType || '').toLowerCase();
    if (effectiveClassType === 'trial' || effectiveClassType === 'normal' || effectiveClassType === 'presentasi') {
      updates.push('class_type = ?');
      values.push(effectiveClassType);
    }

    const effectiveAge = student_age !== undefined ? student_age : studentAge;
    if (effectiveAge !== undefined) {
      updates.push('student_age = ?');
      values.push(effectiveAge ? String(effectiveAge).trim() : null);
    }

    const effectiveMaterial = material !== undefined ? material : materi;
    if (effectiveMaterial !== undefined) {
      updates.push('material = ?');
      values.push(effectiveMaterial ? String(effectiveMaterial).trim() : null);
    }

    const effectiveNote = teacher_note !== undefined ? teacher_note : teacherNote;
    if (effectiveNote !== undefined) {
      updates.push('teacher_note = ?');
      values.push(effectiveNote ? String(effectiveNote).trim() : null);
    }

    const effectiveName = student_name !== undefined ? student_name : studentName;
    if (effectiveName !== undefined && String(effectiveName).trim()) {
      updates.push('student_name = ?');
      values.push(String(effectiveName).trim());
    }

    const effectiveMeeting = meeting_number !== undefined ? meeting_number : meetingNumber;
    if (effectiveMeeting !== undefined && !isNaN(Number(effectiveMeeting))) {
      updates.push('meeting_number = ?');
      values.push(parseInt(effectiveMeeting, 10));
    }

    if (updates.length > 0) {
      values.push(videoId);
      await db.execute(`UPDATE Videos SET ${updates.join(', ')} WHERE id = ?`, values);
    }

    const [rows]: any = await db.query('SELECT id, status FROM Videos WHERE id = ?', [videoId]);
    if (!rows || rows.length === 0) return res.status(404).json({ error: 'Video tidak ditemukan' });

    // Cari file resolusi dari VideoResolutions atau PROCESSED_DIR (prioritas 360p atau 480p)
    const [resRows]: any = await db.query('SELECT resolution FROM VideoResolutions WHERE video_id = ?', [videoId]);
    let targetRes = '360p';
    if (resRows && resRows.length > 0) {
      const available = resRows.map((r: any) => r.resolution);
      if (available.includes('360p')) targetRes = '360p';
      else if (available.includes('480p')) targetRes = '480p';
      else targetRes = available[0];
    }

    const omniPath = path.join(PROCESSED_DIR, `processed-${videoId}-${targetRes}.mp4.omni`);
    if (!fs.existsSync(omniPath)) {
      return res.status(404).json({ error: 'Berkas video tidak ditemukan untuk analisis AI' });
    }

    const tempAiPath = path.join(PROCESSED_DIR, `temp-ai-${videoId}.mp4`);
    fs.copyFileSync(omniPath, tempAiPath);
    obfuscateFileInPlace(tempAiPath);

    generateGeminiAutoReportAsync(videoId, tempAiPath, true).catch((err) => {
      console.error(`[MANUAL GEMINI ERROR] untuk VideoID ${videoId}:`, err);
    });

    res.json({ success: true, message: 'Pembuatan laporan AI dimulai di background' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Gagal memproses pembuatan laporan' });
  }
});

// --- BULK VIDEO DELETION ENDPOINT (TAHAP 51) ---
app.post('/api/videos/bulk-delete', authenticate, async (req: any, res) => {
  const { videoIds } = req.body;

  if (!Array.isArray(videoIds) || videoIds.length === 0) {
    return res.status(400).json({ error: 'Tidak ada ID video yang diberikan.' });
  }

  try {
    // 1. Ambil path file video dan thumbnail sebelum data dihapus dari DB
    const [videos]: any = await db.query(
      'SELECT id, url, thumbnail_url FROM Videos WHERE id IN (?) AND user_id = ?',
      [videoIds, req.user.id]
    );

    // 2. Hapus berkas fisik di folder storage/public
    for (const vid of videos) {
      if (vid.url) {
        const videoPath = path.join(process.cwd(), 'public', vid.url.replace(/^\//, ''));
        if (fs.existsSync(videoPath)) {
          fs.rmSync(videoPath, { recursive: true, force: true });
        }
      }
      if (vid.thumbnail_url) {
        const thumbPath = path.join(process.cwd(), 'public', vid.thumbnail_url.replace(/^\//, ''));
        if (fs.existsSync(thumbPath)) {
          fs.unlinkSync(thumbPath);
        }
      }
    }

    // 3. Hapus baris dari MySQL (cascade handles related tables ideally)
    await db.query('DELETE FROM Videos WHERE id IN (?) AND user_id = ?', [videoIds, req.user.id]);

    res.json({
      success: true,
      message: `${videoIds.length} video berhasil dihapus permanen.`,
      deletedCount: videoIds.length
    });
  } catch (err) {
    console.error('[BULK DELETE ERROR]:', err);
    res.status(500).json({ error: 'Gagal menghapus kumpulan video dari server.' });
  }
});

app.delete('/api/videos/:id', async (req, res) => {
  try {
    const videoId = req.params.id;

    // 1. Ambil info video sebelum dihapus
    const [videoRows]: any = await db.query('SELECT * FROM Videos WHERE id = ?', [videoId]);
    if (videoRows.length === 0) return res.status(404).json({ error: 'Video not found' });
    const video = videoRows[0];

    // 2. Siapkan direktori tanggal YYYY/MM/DD
    const date = new Date();
    const year = date.getFullYear().toString();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const archivePath = path.join(process.cwd(), 'deleted', year, month, day, videoId.toString());

    if (!fs.existsSync(archivePath)) {
      fs.mkdirSync(archivePath, { recursive: true });
    }

    const processedDir = path.join(process.cwd(), 'processed');
    const filesDir = fs.existsSync(processedDir) ? fs.readdirSync(processedDir) : [];

    // 3. Cari resolusi terkecil
    const videoFiles = filesDir.filter(f => f.startsWith(`processed-${videoId}-`) && f.endsWith('.mp4.omni'));
    let smallestRes = Infinity;
    let smallestFile = '';

    videoFiles.forEach(file => {
      const resMatch = file.match(/-(\d+)\.mp4\.omni$/);
      if (resMatch) {
        const res = parseInt(resMatch[1]);
        if (res < smallestRes) {
          smallestRes = res;
          smallestFile = file;
        }
      }
    });

    // 4. Pindah file terkecil, hapus sisanya
    videoFiles.forEach(file => {
      const oldPath = path.join(processedDir, file);
      if (file === smallestFile) {
        fs.renameSync(oldPath, path.join(archivePath, file)); // Pindah file terkecil
      } else {
        fs.unlinkSync(oldPath); // Hapus resolusi besar
      }
    });

    // 5. Pindah folder thumbnail
    const thumbDir = path.join(processedDir, videoId.toString());
    if (fs.existsSync(thumbDir)) {
      fs.renameSync(thumbDir, path.join(archivePath, 'thumbnails'));
    }

    // 6. Masukkan ke tabel arsip (videos_deleted) + 14 Hari Expiry
    const expiresAt = new Date(date.getTime() + 14 * 24 * 60 * 60 * 1000);
    await db.query(`
        INSERT INTO videos_deleted (original_video_id, uploader_id, title, archive_path, expires_at)
        VALUES (?, ?, ?, ?, ?)
      `, [video.id, video.uploader_id || video.user_id, video.title, archivePath, expiresAt]);

    // 7. Hapus dari tabel utama (Cascade akan menghapus komen/like otomatis)
    await db.query('DELETE FROM Videos WHERE id = ?', [videoId]);

    res.json({ message: 'Video berhasil diarsipkan secara otomatis' });
  } catch (error) {
    console.error('[DELETE ARCHIVE ERROR]:', error);
    res.status(500).json({ error: 'Gagal menghapus dan mengarsipkan video' });
  }
});

// --- RUTE KHUSUS ADMIN: DAFTAR ARSIP VIDEO TERHAPUS ---
app.get('/api/admin/archives', async (req, res) => {
  try {
    const [archives]: any = await db.query('SELECT * FROM videos_deleted ORDER BY deleted_at DESC');
    res.json(archives);
  } catch (error) {
    console.error('[ADMIN ARCHIVE API ERROR]:', error);
    res.status(500).json({ error: 'Gagal mengambil data arsip dari database' });
  }
});

// --- Public Video Routes ---
// --- YOUTUBE-STYLE SEARCH SUGGESTIONS API (TAHAP 55) ---
app.get('/api/search/suggestions', async (req, res) => {
  const query = (req.query.q as string || '').trim();

  if (!query || query.length < 1) {
    return res.json([]);
  }

  try {
    // Cari judul video yang cocok, urutkan berdasarkan views/kepopuleran
    const [rows]: any = await db.query(
      `SELECT title FROM Videos 
       WHERE (title LIKE ? OR description LIKE ?) AND (status = 'ready' OR status = 'live') 
       GROUP BY title 
       ORDER BY MAX(CASE WHEN status = 'live' THEN 0 ELSE 1 END), MAX(views) DESC LIMIT 8`,
      [`%${query}%`, `%${query}%`]
    );

    const suggestions = rows.map((r: any) => r.title);
    res.json(suggestions);
  } catch (err) {
    console.error("Suggestions API error:", err);
    res.status(500).json({ error: 'Gagal mengambil saran pencarian' });
  }
});

// Endpoint Hasil Pencarian Utama
app.get('/api/search', async (req, res) => {
  const query = (req.query.q as string || '').trim();

  try {
    const [rows]: any = await db.query(
      `SELECT * FROM Videos 
       WHERE (status = 'ready' OR status = 'live') AND (title LIKE ? OR description LIKE ?) 
       ORDER BY (CASE WHEN status = 'live' THEN 0 ELSE 1 END), created_at DESC`,
      [`%${query}%`, `%${query}%`]
    );
    res.json(rows);
  } catch (err) {
    console.error("Search API error:", err);
    res.status(500).json({ error: 'Gagal mencari video' });
  }
});

app.get('/api/videos', async (req, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  try {
    const { q, category, sort, limit } = req.query;
    let query = "SELECT v.*, u.firstName, u.lastName, u.avatar_url FROM Videos v JOIN Users u ON v.user_id = u.id WHERE (v.status = 'ready' OR v.status = 'live') AND (v.visibility = 'public' OR v.visibility IS NULL)";
    const params: any[] = [];
    if (q) {
      query += ' AND (v.title LIKE ? OR v.description LIKE ?)';
      params.push(`%${q}%`, `%${q}%`);
    }
    if (category && category !== 'all' && category !== '0') {
      const catLower = String(category).toLowerCase();
      if (catLower === 'arduino') {
        query += ' AND (v.program_id IN (1, 2, 3) OR v.title LIKE "%arduino%" OR v.description LIKE "%arduino%")';
      } else if (catLower === 'robotika' || catLower === 'robotic') {
        query += ' AND (v.program_id IN (4, 5) OR v.title LIKE "%robotic%" OR v.description LIKE "%robotic%")';
      } else if (catLower === 'python') {
        query += ' AND (v.program_id IN (8, 9, 11, 12) OR v.title LIKE "%python%" OR v.description LIKE "%python%")';
      } else if (catLower === 'web' || catLower === 'programming') {
        query += ' AND (v.program_id IN (6, 7, 10, 13) OR v.title LIKE "%web%" OR v.title LIKE "%figma%" OR v.description LIKE "%web%")';
      } else if (catLower === 'edukasi' || catLower === 'education') {
        query += ' AND (v.category_id = 2 OR v.description LIKE "%pembelajaran%" OR v.description LIKE "%materi%")';
      } else if (!isNaN(Number(category))) {
        query += ' AND (v.category_id = ? OR v.program_id = ?)';
        params.push(category, category);
      } else {
        query += ' AND (v.title LIKE ? OR v.description LIKE ?)';
        params.push(`%${category}%`, `%${category}%`);
      }
    }
    if (sort === 'trending' || sort === 'views') {
      query += ' ORDER BY (CASE WHEN v.status = "live" THEN 0 ELSE 1 END), v.views DESC, v.created_at DESC';
    } else {
      query += ' ORDER BY (CASE WHEN v.status = "live" THEN 0 ELSE 1 END), v.created_at DESC';
    }
    if (limit && !isNaN(Number(limit))) {
      query += ` LIMIT ${parseInt(String(limit), 10)}`;
    }
    const [videos]: any = await db.execute(query, params);
    res.json(videos);
  } catch (error) {
    console.error('Fetch videos error:', error);
    res.status(500).json({ error: 'Failed to fetch videos' });
  }
});

app.post('/api/videos/:id/view', optionalAuthenticate, async (req: any, res) => {
  try {
    const videoId = parseInt(req.params.id, 10);
    if (isNaN(videoId)) return res.status(400).json({ error: 'ID video tidak valid' });

    const userId = req.user?.id || null;

    // 1. Tambah views di tabel Videos
    await db.execute('UPDATE Videos SET views = COALESCE(views, 0) + 1 WHERE id = ?', [videoId]);

    // 2. Catat riwayat di tabel Views
    try {
      await db.execute('INSERT INTO Views (video_id, user_id) VALUES (?, ?)', [videoId, userId]);
    } catch (viewErr) {
      console.warn('[VIEW LOG WARNING]:', viewErr);
    }

    // 3. Catat di video_stats untuk analitik agregat
    try {
      await db.execute(
        "INSERT INTO video_stats (video_id, views) VALUES (?, 1) ON DUPLICATE KEY UPDATE views = views + 1",
        [videoId]
      );
    } catch (statsErr) {
      /* ignore */
    }

    // 4. Catat ke WatchHistory jika user sedang login
    if (userId) {
      try {
        const [existing]: any = await db.query(
          'SELECT id FROM WatchHistory WHERE user_id = ? AND video_id = ?',
          [userId, videoId]
        );
        if (existing && existing.length > 0) {
          await db.execute(
            'UPDATE WatchHistory SET watched_at = NOW() WHERE id = ?',
            [existing[0].id]
          );
        } else {
          await db.execute(
            'INSERT INTO WatchHistory (user_id, video_id, watched_at, watch_time) VALUES (?, ?, NOW(), 0)',
            [userId, videoId]
          );
        }
      } catch (histErr) {
        console.error('[WATCH HISTORY ERROR]:', histErr);
      }
    }

    // 5. Ambil data views terbaru untuk dikembalikan ke frontend
    const [rows]: any = await db.query('SELECT views FROM Videos WHERE id = ?', [videoId]);
    const latestViews = rows && rows.length > 0 ? Number(rows[0].views) : 1;

    // Emit socket agar UI lain yang sedang terbuka otomatis sinkron
    io.emit('video-views-update', { videoId, views: latestViews });

    res.json({ success: true, views: latestViews });
  } catch (error) {
    console.error('Update view error:', error);
    res.status(500).json({ error: 'Failed to update view' });
  }
});

app.post('/api/videos/:id/heartbeat', optionalAuthenticate, async (req: any, res) => {
  try {
    const videoId = parseInt(req.params.id, 10);
    if (isNaN(videoId)) return res.status(400).json({ error: 'ID video tidak valid' });

    const validation = validateHeartbeatPayload(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        error: 'Payload watch time tidak valid',
        reason: validation.ignoreReason,
        addedSeconds: 0,
        engine: WATCH_TIME_ENGINE,
      });
    }

    if (validation.ignoreReason) {
      return res.json({ success: true, videoId, addedSeconds: 0, engine: WATCH_TIME_ENGINE });
    }

    const claim = claimWatchSessionIncrement({
      sessionId: req.body?.sessionId,
      fallbackIp: req.ip || req.socket?.remoteAddress,
      videoId,
      requestedSeconds: validation.requestedSeconds,
    });
    if (claim.allowedSeconds < 1) {
      return res.json({
        success: true,
        videoId,
        addedSeconds: 0,
        throttled: true,
        engine: WATCH_TIME_ENGINE,
      });
    }

    const increment = claim.allowedSeconds;
    const userId = req.user?.id || null;

    const [videoRows]: any = await db.query(
      'SELECT id, user_id FROM Videos WHERE id = ? AND deleted_at IS NULL LIMIT 1',
      [videoId]
    );
    if (!videoRows || videoRows.length === 0) {
      return res.status(404).json({ error: 'Video tidak ditemukan' });
    }
    const videoOwnerId = videoRows[0].user_id;

    // 1. Akumulasi watch_time di tabel Videos
    await db.execute('UPDATE Videos SET watch_time = COALESCE(watch_time, 0) + ? WHERE id = ?', [increment, videoId]);

    // 2. Akumulasi di video_stats
    try {
      await db.execute(
        "INSERT INTO video_stats (video_id, watch_time_seconds) VALUES (?, ?) ON DUPLICATE KEY UPDATE watch_time_seconds = COALESCE(watch_time_seconds, 0) + ?",
        [videoId, increment, increment]
      );
    } catch (e) { /* ignore */ }

    // 3. Catat ke video_analytics
    try {
      await db.execute(
        'INSERT INTO video_analytics (video_id, user_id, duration) VALUES (?, ?, ?)',
        [videoId, userId, increment]
      );
    } catch (e) { /* ignore */ }

    // 4. Update durasi tonton di WatchHistory jika user login
    if (userId) {
      try {
        const [existing]: any = await db.query(
          'SELECT id FROM WatchHistory WHERE user_id = ? AND video_id = ?',
          [userId, videoId]
        );
        if (existing && existing.length > 0) {
          await db.execute(
            'UPDATE WatchHistory SET watch_time = COALESCE(watch_time, 0) + ?, watched_at = NOW() WHERE id = ?',
            [increment, existing[0].id]
          );
        } else {
          await db.execute(
            'INSERT INTO WatchHistory (user_id, video_id, watched_at, watch_time) VALUES (?, ?, NOW(), ?)',
            [userId, videoId, increment]
          );
        }
      } catch (e) {
        console.error('[HEARTBEAT HISTORY ERROR]:', e);
      }
    }

    const [latestRows]: any = await db.query(`
      SELECT GREATEST(
        COALESCE(v.watch_time, 0),
        COALESCE((SELECT SUM(duration) FROM video_analytics WHERE video_id = v.id), 0),
        COALESCE((SELECT watch_time_seconds FROM video_stats WHERE video_id = v.id), 0)
      ) AS watch_time
      FROM Videos v
      WHERE v.id = ?
    `, [videoId]);

    const latestWatchTime = Number(latestRows?.[0]?.watch_time) || increment;

    io.emit('video-watchtime-update', {
      videoId,
      creatorId: videoOwnerId,
      watch_time: latestWatchTime,
      addedSeconds: increment
    });

    res.json({
      success: true,
      videoId,
      addedSeconds: increment,
      watch_time: latestWatchTime,
      engine: WATCH_TIME_ENGINE,
    });
  } catch (error) {
    console.error('Heartbeat error:', error);
    res.status(500).json({ error: 'Failed to record heartbeat' });
  }
});

// ============================================================================
// WATCH HISTORY ENDPOINTS (RIWAYAT TONTONAN)
// ============================================================================
app.get('/api/history', authenticate, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const [historyRows]: any = await db.query(`
      SELECT 
        wh.id as history_id,
        wh.watched_at,
        wh.watch_time,
        v.id,
        v.title,
        v.description,
        v.url,
        v.thumbnail,
        v.thumbnail_url,
        v.views,
        v.created_at,
        v.duration,
        v.status,
        u.id as user_id,
        u.firstName,
        u.lastName
      FROM WatchHistory wh
      JOIN Videos v ON wh.video_id = v.id
      LEFT JOIN Users u ON v.user_id = u.id
      WHERE wh.user_id = ? AND v.deleted_at IS NULL
      ORDER BY wh.watched_at DESC
    `, [userId]);

    res.json(historyRows || []);
  } catch (error: any) {
    console.error('Fetch watch history error:', error);
    res.status(500).json({ error: 'Failed to fetch watch history' });
  }
});

app.delete('/api/history/:id', authenticate, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const historyId = parseInt(req.params.id, 10);
    if (isNaN(historyId)) return res.status(400).json({ error: 'ID riwayat tidak valid' });

    await db.execute('DELETE FROM WatchHistory WHERE id = ? AND user_id = ?', [historyId, userId]);
    res.json({ success: true, message: 'Item riwayat berhasil dihapus' });
  } catch (error: any) {
    console.error('Delete history item error:', error);
    res.status(500).json({ error: 'Gagal menghapus item riwayat' });
  }
});

app.delete('/api/history', authenticate, async (req: any, res) => {
  try {
    const userId = req.user.id;
    await db.execute('DELETE FROM WatchHistory WHERE user_id = ?', [userId]);
    res.json({ success: true, message: 'Seluruh riwayat tontonan berhasil dibersihkan' });
  } catch (error: any) {
    console.error('Clear history error:', error);
    res.status(500).json({ error: 'Gagal membersihkan riwayat tontonan' });
  }
});

app.get('/api/creator/analytics', authenticate, async (req: any, res) => {
  try {
    const analytics = await fetchCreatorVideoAnalytics(req.user.id);
    res.json(analytics);
  } catch (error) {
    console.error('Fetch creator analytics error:', error);
    res.status(500).json({ error: 'Failed to fetch creator analytics' });
  }
});

app.get('/api/videos/:id', async (req, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  try {
    const [videos]: any = await db.execute('SELECT v.*, u.firstName, u.lastName, u.firstName AS first_name, u.lastName AS last_name FROM Videos v LEFT JOIN Users u ON v.user_id = u.id WHERE v.id = ?', [req.params.id]);
    if (videos.length === 0) return res.status(404).json({ error: 'Video not found' });
    res.json(videos[0]);
  } catch (error) {
    console.error('Fetch video error:', error);
    res.status(500).json({ error: 'Failed to fetch video' });
  }
});

app.get('/api/videos/:id/comments', async (req, res) => {
  try {
    const [comments]: any = await db.execute('SELECT c.*, u.firstName, u.lastName FROM Comments c JOIN Users u ON c.user_id = u.id WHERE c.video_id = ? ORDER BY c.created_at DESC', [req.params.id]);
    res.json(comments);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch comments' });
  }
});

app.post('/api/videos/:id/comments', authenticate, async (req: any, res) => {
  try {
    const { content } = req.body;
    await db.execute('INSERT INTO Comments (video_id, user_id, content) VALUES (?, ?, ?)', [req.params.id, req.user.id, content]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to post comment' });
  }
});

app.get('/api/videos/:id/likes', optionalAuthenticate, async (req: any, res) => {
  try {
    const [likes]: any = await db.execute("SELECT COUNT(*) as count FROM Likes WHERE video_id = ? AND type = 'like'", [req.params.id]);
    const [dislikes]: any = await db.execute("SELECT COUNT(*) as count FROM Likes WHERE video_id = ? AND type = 'dislike'", [req.params.id]);
    let userAction: 'like' | 'dislike' | null = null;
    if (req.user?.id) {
      const [userLike]: any = await db.execute("SELECT type FROM Likes WHERE video_id = ? AND user_id = ?", [req.params.id, req.user.id]);
      if (userLike.length > 0) userAction = userLike[0].type;
    }
    res.json({ likes: likes[0].count, dislikes: dislikes[0].count, userAction });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch likes' });
  }
});

app.post('/api/videos/:id/like', authenticate, async (req: any, res) => {
  try {
    const { type } = req.body;
    const videoId = req.params.id;
    const userId = req.user.id;

    const [existing]: any = await db.execute('SELECT * FROM Likes WHERE video_id = ? AND user_id = ?', [videoId, userId]);

    if (existing.length > 0) {
      if (existing[0].type === type) {
        await db.execute('DELETE FROM Likes WHERE id = ?', [existing[0].id]);
      } else {
        await db.execute('UPDATE Likes SET type = ? WHERE id = ?', [type, existing[0].id]);
      }
    } else {
      await db.execute('INSERT INTO Likes (video_id, user_id, type) VALUES (?, ?, ?)', [videoId, userId, type]);
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to like video' });
  }
});

// --- API: Daftar Video yang Disukai (Liked Videos) ---
app.get('/api/videos/liked', authenticate, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const query = `
      SELECT v.*, u.firstName, u.lastName, u.avatar_url, l.created_at AS liked_at 
      FROM Likes l 
      JOIN Videos v ON l.video_id = v.id 
      JOIN Users u ON v.user_id = u.id 
      WHERE l.user_id = ? AND l.type = 'like' AND v.status = 'ready'
      ORDER BY l.created_at DESC
    `;
    const [videos]: any = await db.execute(query, [userId]);
    res.json(videos);
  } catch (error) {
    console.error('Fetch liked videos error:', error);
    res.status(500).json({ error: 'Failed to fetch liked videos' });
  }
});

// --- API: Daftar Video Tonton Nanti (Watch Later) ---
app.get('/api/watch-later', authenticate, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const query = `
      SELECT v.*, u.firstName, u.lastName, u.avatar_url, w.created_at AS saved_at 
      FROM WatchLater w 
      JOIN Videos v ON w.video_id = v.id 
      JOIN Users u ON v.user_id = u.id 
      WHERE w.user_id = ? AND v.status = 'ready'
      ORDER BY w.created_at DESC
    `;
    const [videos]: any = await db.execute(query, [userId]);
    res.json(videos);
  } catch (error) {
    console.error('Fetch watch later error:', error);
    res.status(500).json({ error: 'Failed to fetch watch later videos' });
  }
});

app.post('/api/watch-later/:id', authenticate, async (req: any, res) => {
  try {
    const videoId = req.params.id;
    const userId = req.user.id;
    const [existing]: any = await db.execute('SELECT id FROM WatchLater WHERE user_id = ? AND video_id = ?', [userId, videoId]);
    if (existing.length > 0) {
      await db.execute('DELETE FROM WatchLater WHERE id = ?', [existing[0].id]);
      return res.json({ success: true, saved: false, message: 'Dihapus dari Tonton Nanti' });
    } else {
      await db.execute('INSERT INTO WatchLater (user_id, video_id) VALUES (?, ?)', [userId, videoId]);
      return res.json({ success: true, saved: true, message: 'Disimpan ke Tonton Nanti' });
    }
  } catch (error) {
    console.error('Toggle watch later error:', error);
    res.status(500).json({ error: 'Failed to update watch later' });
  }
});

app.get('/api/watch-later/check/:id', optionalAuthenticate, async (req: any, res) => {
  try {
    if (!req.user?.id) return res.json({ saved: false });
    const [existing]: any = await db.execute('SELECT id FROM WatchLater WHERE user_id = ? AND video_id = ?', [req.user.id, req.params.id]);
    res.json({ saved: existing.length > 0 });
  } catch (error) {
    res.json({ saved: false });
  }
});

app.delete('/api/watch-later/:id', authenticate, async (req: any, res) => {
  try {
    await db.execute('DELETE FROM WatchLater WHERE user_id = ? AND video_id = ?', [req.user.id, req.params.id]);
    res.json({ success: true, message: 'Video dihapus dari Tonton Nanti' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to remove from watch later' });
  }
});

app.get('/api/videos/:id/related', async (req, res) => {
  try {
    const [videos]: any = await db.execute("SELECT v.*, u.firstName, u.lastName, u.firstName AS first_name, u.lastName AS last_name FROM Videos v LEFT JOIN Users u ON v.user_id = u.id WHERE v.status = 'ready' AND v.id != ? ORDER BY v.id DESC LIMIT 10", [req.params.id]);
    res.json(videos);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch related videos' });
  }
});

app.get('/api/videos/:id/analytics', authenticate, async (req: any, res) => {
  try {
    const videoId = req.params.id;
    const userId = req.user.id;

    // Auth Check
    let authQuery = "SELECT * FROM Videos WHERE id = ?";
    let authParams = [videoId];
    if (req.user.role !== 'admin') {
      authQuery += " AND user_id = ?";
      authParams.push(userId);
    }
    const [videos]: any = await db.execute(authQuery, authParams);

    if (videos.length === 0) return res.status(403).json({ error: 'Access Denied' });

    // Get total stats (konsisten dengan creator analytics)
    const [stats]: any = await db.execute(`
      SELECT 
        GREATEST(
          COALESCE(v.views, 0),
          (SELECT COUNT(id) FROM Views WHERE video_id = v.id),
          COALESCE((SELECT views FROM video_stats WHERE video_id = v.id), 0)
        ) as total_views,
        GREATEST(
          COALESCE(v.watch_time, 0),
          (SELECT COALESCE(SUM(duration), 0) FROM video_analytics WHERE video_id = v.id),
          COALESCE((SELECT watch_time_seconds FROM video_stats WHERE video_id = v.id), 0)
        ) as total_watch_time
      FROM Videos v
      WHERE v.id = ?
    `, [videoId]);

    // Format stats with strict number safety
    const safeTotalViews = Number(stats[0]?.total_views) || 0;
    const safeWatchTime = Number(stats[0]?.total_watch_time) || 0;

    // Dummy timeline data for charts if none exists
    const viewsByDay = Array.from({ length: 7 }).map((_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      return {
        date: d.toISOString().split('T')[0],
        count: Math.floor(Math.random() * 50)
      };
    });

    const retention = Array.from({ length: 10 }).map((_, i) => ({
      timestamp: i * 10,
      count: Math.max(0, 100 - i * 10)
    }));

    res.json({
      video: {
        ...videos[0],
        views: safeTotalViews,
        watch_time: safeWatchTime
      },
      viewsByDay,
      retention
    });
  } catch (error) {
    console.error('Fetch analytics error:', error);
    res.status(500).json({ error: 'Failed to fetch analytics' });
  }
});

app.get('/api/stats/video/:id', async (req, res) => {
  try {
    const [rows]: any = await db.query(
      `SELECT GREATEST(
        COALESCE(v.watch_time, 0),
        COALESCE((SELECT SUM(duration) FROM video_analytics WHERE video_id = v.id), 0),
        COALESCE((SELECT watch_time_seconds FROM video_stats WHERE video_id = v.id), 0)
      ) as totalTime
      FROM Videos v WHERE v.id = ?`,
      [req.params.id]
    );
    res.json({ watchTime: Number(rows[0]?.totalTime || 0) });
  } catch (error) {
    console.error('Fetch video stats error:', error);
    res.status(500).json({ error: 'Failed to fetch video stats' });
  }
});

app.get('/api/videos/:id/resolutions', async (req, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  try {
    const [rows]: any = await db.execute('SELECT resolution FROM VideoResolutions WHERE video_id = ?', [req.params.id]);
    // Mapping resolusi sekaligus menimbang ukuran file fisik
    const resolutionDetails = rows.map((r: any) => {
      const resValue = r.resolution;
      let sizeStr = "Unknown Size";
      try {
        const filePath = path.join(process.cwd(), 'processed', `processed-${req.params.id}-${resValue}.mp4.omni`);
        if (fs.existsSync(filePath)) {
          const stats = fs.statSync(filePath);
          const sizeInMB = (stats.size / (1024 * 1024)).toFixed(2);
          sizeStr = `${sizeInMB} MB`;
        }
      } catch (err) {
        console.error('[SIZE CHECK ERROR]', err);
      }

      return {
        res: resValue,
        size: sizeStr
      };
    });

    // Urutkan resolusi secara konsisten dari kualitas tertinggi (mis. 1440p / 2K) ke terendah (144p)
    resolutionDetails.sort((a: any, b: any) => parseResolutionHeight(b.res) - parseResolutionHeight(a.res));

    res.status(200).json(resolutionDetails);
  } catch (error) {
    console.error('Fetch resolutions error:', error);
    res.status(500).json({ error: 'Failed to fetch resolutions' });
  }
});

app.get('/api/channels/:id', optionalAuthenticate, async (req: any, res) => {
  try {
    const creatorId = req.params.id;
    const [rows]: any = await db.query(`
      SELECT 
        u.id,
        u.firstName,
        u.lastName,
        CONCAT(u.firstName, ' ', u.lastName) AS fallback_name,
        u.avatar_url,
        (SELECT COUNT(*) FROM Videos WHERE user_id = u.id AND status = 'ready') AS total_videos,
        (SELECT COALESCE(SUM(views), 0) FROM Videos WHERE user_id = u.id) AS total_views
      FROM Users u
      WHERE u.id = ?
    `, [creatorId]);

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Creator not found' });
    }

    const user = rows[0];

    // Cek jumlah subscriber (dukung tabel Subscriptions dan Follows)
    let subscriberCount = 0;
    try {
      const [subRows]: any = await db.query(
        "SELECT COUNT(*) AS count FROM Subscriptions WHERE leader_id = ? OR channel_id = ?",
        [creatorId, creatorId]
      );
      subscriberCount = subRows[0]?.count || 0;
    } catch (e) {
      try {
        const [followRows]: any = await db.query("SELECT COUNT(*) AS count FROM Follows WHERE following_id = ?", [creatorId]);
        subscriberCount = followRows[0]?.count || 0;
      } catch (e2) { }
    }

    // Cek status subscribe user saat ini
    let isSubscribed = false;
    if (req.user?.id) {
      try {
        const [mySub]: any = await db.query(
          "SELECT id FROM Subscriptions WHERE subscriber_id = ? AND (leader_id = ? OR channel_id = ?)",
          [req.user.id, creatorId, creatorId]
        );
        isSubscribed = mySub.length > 0;
      } catch (e) {
        try {
          const [myFollow]: any = await db.query(
            "SELECT id FROM Follows WHERE follower_id = ? AND following_id = ?",
            [req.user.id, creatorId]
          );
          isSubscribed = myFollow.length > 0;
        } catch (e2) { }
      }
    }

    res.json({
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      channel_name: user.fallback_name,
      avatar_url: user.avatar_url || null,
      total_videos: Number(user.total_videos) || 0,
      total_views: Number(user.total_views) || 0,
      subscriberCount: Number(subscriberCount) || 0,
      isSubscribed: Boolean(isSubscribed)
    });
  } catch (error) {
    console.error('[API CHANNELS ERROR]:', error);
    res.status(500).json({ error: 'Database query failed' });
  }
});

app.get('/api/channels/:id/videos', async (req, res) => {
  try {
    const [videos]: any = await db.execute(`
      SELECT v.*, u.firstName, u.lastName, u.avatar_url
      FROM Videos v 
      JOIN Users u ON v.user_id = u.id
      WHERE v.user_id = ? AND (v.status = 'ready' OR v.status = 'live')
      ORDER BY (CASE WHEN v.status = 'live' THEN 0 ELSE 1 END), v.created_at DESC
    `, [req.params.id]);

    res.json(videos || []);
  } catch (error) {
    console.error('Fetch channel videos error:', error);
    res.status(500).json({ error: 'Failed to fetch channel videos' });
  }
});

app.post('/api/subscriptions/toggle', authenticate, async (req: any, res) => {
  try {
    const { leaderId } = req.body;
    const followerId = req.user.id;

    const [existing]: any = await db.execute('SELECT * FROM Follows WHERE follower_id = ? AND following_id = ?', [followerId, leaderId]);

    if (existing.length > 0) {
      await db.execute('DELETE FROM Follows WHERE id = ?', [existing[0].id]);
    } else {
      await db.execute('INSERT INTO Follows (follower_id, following_id) VALUES (?, ?)', [followerId, leaderId]);
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to toggle subscription' });
  }
});

app.get('/api/playlists', async (req, res) => {
  try {
    const [playlists]: any = await db.execute('SELECT * FROM Playlists');
    res.json(playlists);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch playlists' });
  }
});

app.post('/api/playlists', authenticate, async (req: any, res) => {
  try {
    const { title, description } = req.body;
    await db.execute('INSERT INTO Playlists (user_id, title, description) VALUES (?, ?, ?)', [req.user.id, title, description]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to create playlist' });
  }
});

app.get('/api/playlists/:id', async (req, res) => {
  try {
    const [playlists]: any = await db.execute('SELECT p.*, u.firstName, u.lastName, u.firstName AS first_name, u.lastName AS last_name FROM Playlists p LEFT JOIN Users u ON p.user_id = u.id WHERE p.id = ?', [req.params.id]);
    if (playlists.length === 0) return res.status(404).json({ error: 'Playlist not found' });
    const playlist = playlists[0];
    const [videos]: any = await db.execute(`
      SELECT v.*, u.firstName, u.lastName, u.firstName AS first_name, u.lastName AS last_name 
      FROM PlaylistVideos pv 
      JOIN Videos v ON pv.video_id = v.id 
      LEFT JOIN Users u ON v.user_id = u.id 
      WHERE pv.playlist_id = ? 
      ORDER BY pv.added_at ASC
    `, [req.params.id]);
    playlist.videos = videos;
    res.json(playlist);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch playlist' });
  }
});

// --- Admin RBAC & Encoding Config Routes ---
app.get('/api/admin/logs', authenticate, isAdmin, async (req, res) => {
  try {
    const [logs]: any = await db.query('SELECT * FROM SystemLogs ORDER BY created_at DESC LIMIT 500');
    res.json(logs);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

// --- ADMIN DASHBOARD API ENDPOINTS ---
app.get('/api/admin/storage-health', authenticate, isAdmin, async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const health = await getStorageHealth({
      forceRefresh,
      storageQuotaGB: encodingSettings.storageQuotaGB ?? null,
    });

    if (!health.cached && (health.status === 'warning_low_space' || health.status === 'over_quota')) {
      const warningPayload = {
        status: health.status,
        freePercent: health.freePercent,
        effectiveFreeFormatted: formatStorageSize(health.effectiveFreeBytes),
        appUsedFormatted: formatStorageSize(health.appUsedBytes),
        checkedAt: health.checkedAt,
      };
      io.emit('storage-warning', warningPayload);
      await systemLog(
        'WARNING',
        'Storage',
        `Peringatan ruang storage (${health.status}): sisa ${health.freePercent}% (${warningPayload.effectiveFreeFormatted})`,
        warningPayload
      );
    }

    res.json(health);
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Failed to inspect storage health' });
  }
});

app.get('/api/admin/database-health', authenticate, isAdmin, async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const health = await getDatabaseHealth({ forceRefresh });
    res.json(health);
  } catch (error: any) {
    res.status(200).json({
      connected: false,
      latencyMs: null,
      engineVersion: null,
      schemaName: process.env.DB_NAME || 'omnihub_reporting',
      pool: { isReady: false, hasPool: false, connectionLimit: 50 },
      size: { totalBytes: 0, dataBytes: 0, indexBytes: 0, tableCount: 0 },
      topTables: [],
      checkedAt: new Date().toISOString(),
      cached: false,
      cacheTtlSeconds: 45,
      error: 'Database health check failed',
    });
  }
});

app.get('/api/admin/stats', authenticate, isAdmin, async (req, res) => {
  let totalUsers = 0;
  let totalVideos = 0;
  let totalViews = 0;
  let userTrend = 0;
  let videoTrend = 0;
  let viewsTrend = 0;
  const viewsByDay: { date: string; count: number }[] = [];
  let topVideos: any[] = [];
  let databaseConnected = true;

  try {
    const [userCount]: any = await db.query('SELECT COUNT(*) as total FROM Users');
    const [videoCount]: any = await db.query('SELECT COUNT(*) as total FROM Videos');
    const [viewsCount]: any = await db.query('SELECT COALESCE(SUM(views), 0) as total FROM Videos');

    // Recent 7-day counts for trends
    const [recentUsers]: any = await db.query('SELECT COUNT(*) as total FROM Users WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)');
    const [recentVideos]: any = await db.query('SELECT COUNT(*) as total FROM Videos WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)');
    const [recentViews]: any = await db.query('SELECT COUNT(*) as total FROM Views WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)');

    totalUsers = userCount[0]?.total || 0;
    totalVideos = videoCount[0]?.total || 0;
    totalViews = Number(viewsCount[0]?.total) || 0;

    userTrend = totalUsers > 0 ? Math.round(((recentUsers[0]?.total || 0) / Math.max(1, totalUsers)) * 100) : 0;
    videoTrend = totalVideos > 0 ? Math.round(((recentVideos[0]?.total || 0) / Math.max(1, totalVideos)) * 100) : 0;
    viewsTrend = totalViews > 0 ? Math.round(((recentViews[0]?.total || 0) / Math.max(1, totalViews)) * 100) : 0;

    // Daily views for the last 14 days (descending order, so frontend's .reverse() sorts past-to-present)
    const [viewsRows]: any = await db.query(`
      SELECT DATE(created_at) as dayDate, COUNT(*) as count 
      FROM Views 
      WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 14 DAY) 
      GROUP BY DATE(created_at)
    `);

    const viewsMap = new Map<string, number>();
    for (const r of viewsRows) {
      if (r.dayDate) {
        const dStr = new Date(r.dayDate).toISOString().split('T')[0];
        viewsMap.set(dStr, Number(r.count) || 0);
      }
    }

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    for (let i = 0; i < 14; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const isoDate = d.toISOString().split('T')[0];
      const label = `${String(d.getDate()).padStart(2, '0')} ${months[d.getMonth()]}`;
      viewsByDay.push({
        date: label,
        count: viewsMap.get(isoDate) || 0
      });
    }

    // Top performing videos
    const [topRows]: any = await db.query(`
      SELECT id, title, views, status, thumbnail, thumbnail_url, file_path 
      FROM Videos 
      ORDER BY views DESC, id DESC 
      LIMIT 5
    `);

    topVideos = topRows.map((v: any) => {
      let size = 24.5 * 1024 * 1024;
      if (v.file_path && fs.existsSync(v.file_path)) {
        try { size = fs.statSync(v.file_path).size; } catch { }
      }
      return {
        id: v.id,
        title: v.title,
        views: v.views || 0,
        thumbnail_url: v.thumbnail_url || (v.thumbnail ? `/thumbnails/${v.thumbnail}` : null),
        size,
        encoding_engine: hasNVENC ? 'gpu' : 'cpu',
        status: v.status || 'ready'
      };
    });
  } catch (dbErr: any) {
    databaseConnected = false;
    console.warn('[ADMIN STATS] Database query degraded, returning runtime metrics:', dbErr?.message || dbErr);
  }

  let storageDisplay = '0.0 MB';
  try {
    const storageHealth = await getStorageHealth({
      storageQuotaGB: encodingSettings.storageQuotaGB ?? null,
    });
    storageDisplay = formatStorageSize(storageHealth.appUsedBytes);
  } catch {
    storageDisplay = '0.0 MB';
  }

  try {
    const dbHealth = await getDatabaseHealth();
    if (!dbHealth.connected) {
      databaseConnected = false;
    }
  } catch {
    databaseConnected = false;
  }

  res.json({
    totalUsers: { count: totalUsers, trend: userTrend },
    totalVideos: { count: totalVideos, trend: videoTrend },
    totalViews: { count: totalViews, trend: viewsTrend },
    resources: {
      cpu: getCpuUsagePercent(),
      memory: getMemoryUsagePercent(),
      hasNVENC: hasNVENC
    },
    viewsByDay,
    topVideos,
    storageUsedGB: storageDisplay,
    systemStatus: databaseConnected ? 'Healthy' : 'Degraded (DB Offline)',
    databaseConnected,
    activeTranscodes: activeTranscodingJobs.size + transcodeQueue.length,
    serverStartedAt: SERVER_STARTED_AT,
    watchTimeEngine: WATCH_TIME_ENGINE
  });
});

// ============================================================================
// REKONSILIASI TASK ZOMBIE & PEMBERSIHAN ANTREAN MACET (FASE 5)
// ============================================================================
export async function reconcileQueueZombieRecords(): Promise<{
  success: boolean;
  reconciledCount: number;
  details: string[];
}> {
  const details: string[] = [];
  let reconciledCount = 0;

  try {
    const activeIds = new Set(Array.from(activeTranscodingJobs.keys()).map(Number));
    const queuedIds = new Set(transcodeQueue.map((j: any) => Number(j.videoId)));

    const [dbOrphans]: any = await db.query(
      "SELECT id, user_id, title, url, upload_id, status, created_at, deleted_at FROM Videos WHERE status IN ('waiting', 'processing')"
    );

    const now = Date.now();

    for (const v of dbOrphans) {
      const vidId = Number(v.id);
      // Jika task aktif atau mengantre di worker memori, jangan disentuh
      if (activeIds.has(vidId) || queuedIds.has(vidId)) {
        continue;
      }

      // Berikan toleransi 45 detik untuk upload chunk yang baru saja masuk
      const createdAtMs = new Date(v.created_at).getTime();
      if (!isNaN(createdAtMs) && (now - createdAtMs < 45_000)) {
        continue;
      }

      // 1. Kasus Video yang sudah soft-deleted (deleted_at IS NOT NULL)
      if (v.deleted_at) {
        await db.query("UPDATE Videos SET status = 'failed' WHERE id = ?", [vidId]);
        reconciledCount++;
        details.push(`Video ID ${vidId} ("${v.title}") telah dihapus. Status diubah menjadi 'failed'.`);
        continue;
      }

      // 2. Kasus Live Stream Siaran Langsung (URL /live/...)
      if (v.url && v.url.startsWith('/live/')) {
        let validRecordingFound = false;
        try {
          const streamKey = path.basename(path.dirname(v.url));
          const recordingsDir = path.join(process.cwd(), 'recordings', 'live', streamKey);

          if (fs.existsSync(recordingsDir)) {
            const files = fs.readdirSync(recordingsDir);
            for (const f of files) {
              if (f.endsWith('.flv')) {
                const flvPath = path.join(recordingsDir, f);
                try {
                  const st = fs.statSync(flvPath);
                  // Hanya pulihkan jika rekaman baru (< 2 jam) dan ukurannya valid (> 100KB)
                  if (st.size > 100 * 1024 && (now - st.mtimeMs < 2 * 3600 * 1000)) {
                    validRecordingFound = true;
                    queueTranscodeJob({
                      videoId: vidId,
                      userId: v.user_id || 1,
                      inputPath: flvPath,
                      originalFilename: `live_record_${streamKey}.flv`,
                      isObfuscated: false
                    });
                    details.push(`Live Stream ID ${vidId} ("${v.title}") ditemukan file rekaman valid (${(st.size / (1024 * 1024)).toFixed(1)} MB). Dimasukkan kembali ke antrean.`);
                    break;
                  }
                } catch { }
              }
            }
          }
        } catch { }

        if (!validRecordingFound) {
          await db.query("UPDATE Videos SET status = 'failed' WHERE id = ?", [vidId]);
          reconciledCount++;
          details.push(`Live Stream zombie ID ${vidId} ("${v.title}") tidak memiliki rekaman aktif. Status diubah menjadi 'failed'.`);
        }
        continue;
      }

      // 3. Kasus VOD Upload
      const fileName = v.url ? path.basename(v.url) : `${v.upload_id}_${v.title}`;
      const targetPath = path.join(UPLOAD_DIR, fileName);

      if (fs.existsSync(targetPath)) {
        queueTranscodeJob({
          videoId: vidId,
          userId: v.user_id || 1,
          inputPath: targetPath,
          originalFilename: v.title,
          uploadId: v.upload_id,
          isObfuscated: true
        });
        details.push(`Video ID ${vidId} ("${v.title}") berkas sumber ditemukan. Dimasukkan kembali ke antrean Fair-Share.`);
      } else {
        await db.query("UPDATE Videos SET status = 'failed' WHERE id = ?", [vidId]);
        reconciledCount++;
        details.push(`Video zombie ID ${vidId} ("${v.title}") berkas sumber tidak ditemukan di disk. Status diubah menjadi 'failed'.`);
      }
    }

    // 4. Bersihkan status video 'live' jika streaming saat ini tidak aktif
    if (!isStreamActive) {
      const [liveVideos]: any = await db.query("SELECT id, title FROM Videos WHERE status = 'live'");
      for (const lv of liveVideos) {
        await db.query("UPDATE Videos SET status = 'failed' WHERE id = ?", [lv.id]);
        reconciledCount++;
        details.push(`Live video ID ${lv.id} ("${lv.title}") tersisa tanpa siaran aktif. Status diubah menjadi 'failed'.`);
      }
    }

    if (reconciledCount > 0) {
      console.log(`[QUEUE RECONCILE] ✅ Rekonsiliasi selesai: ${reconciledCount} task zombie dibersihkan.`);
      io.emit('queue-reconciled', { reconciledCount, timestamp: new Date().toISOString() });
    }
  } catch (err: any) {
    console.error('[QUEUE RECONCILE ERROR] Gagal melakukan rekonsiliasi queue:', err);
    details.push(`Error rekonsiliasi: ${err.message}`);
  }

  return {
    success: true,
    reconciledCount,
    details
  };
}

app.get('/api/admin/queue', authenticate, isAdmin, async (req, res) => {
  try {
    const processing: any[] = [];
    const waiting: any[] = [];
    const stalled: any[] = [];

    // 1. Job aktif riil dari worker memori (Fase 5.2 - tidak ada progress palsu 50%)
    for (const [vidId, job] of activeTranscodingJobs.entries()) {
      const progress = encodingProgressMap.get(String(job.uploadId)) || encodingProgressMap.get(String(vidId)) || 0;
      processing.push({
        id: vidId,
        title: (job as any).title || job.originalFilename || `Video #${vidId}`,
        progress: Math.min(Math.max(progress, 0), 99),
        status: 'processing',
        startedAt: job.startedAt || null,
        lastProgressAt: job.lastProgressAt || null,
        userId: job.userId
      });
    }

    // 2. Job mengantre riil dari antrean memori
    for (const job of transcodeQueue) {
      waiting.push({
        id: job.videoId,
        title: (job as any).title || job.originalFilename || `Video #${job.videoId}`,
        progress: 0,
        status: 'waiting',
        userId: job.userId
      });
    }

    // 3. Deteksi database records yang tidak memiliki worker aktif (zombie/stalled)
    const activeIds = new Set([
      ...Array.from(activeTranscodingJobs.keys()).map(Number),
      ...transcodeQueue.map((j: any) => Number(j.videoId))
    ]);

    const [dbOrphans]: any = await db.query(
      "SELECT id, title, status, created_at, url FROM Videos WHERE status IN ('processing', 'waiting') ORDER BY created_at DESC LIMIT 20"
    );

    for (const v of dbOrphans) {
      if (!activeIds.has(Number(v.id))) {
        stalled.push({
          id: v.id,
          title: v.title || `Video #${v.id}`,
          status: 'stalled',
          progress: 0,
          createdAt: v.created_at,
          url: v.url
        });
      }
    }

    res.json({
      pending: processing.length + waiting.length,
      processing,
      waiting,
      stalled,
      totalStalled: stalled.length
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch queue' });
  }
});

app.post('/api/admin/queue/reconcile', authenticate, isAdmin, async (req: any, res) => {
  try {
    const adminId = req.user?.id || 1;
    const result = await reconcileQueueZombieRecords();
    await systemLog('INFO', 'Admin', `Rekonsiliasi antrean encoding: ${result.reconciledCount} task zombie dibersihkan`, {
      adminId,
      details: result.details
    });
    res.json(result);
  } catch (error: any) {
    console.error('[QUEUE RECONCILE API ERROR]', error);
    res.status(500).json({ error: 'Gagal melakukan rekonsiliasi queue: ' + error.message });
  }
});

// ============================================================================
// SYSTEM CONTROL CENTER API ENDPOINTS (FASE 2)
// [1] Cek Sistem | [2] Bersihkan Cache/Temp | [3] Restart | [4] Shutdown
// ============================================================================

app.get('/api/admin/system-check', authenticate, isAdmin, async (req, res) => {
  try {
    const result = await runSystemCheck();
    res.json(result);
  } catch (error: any) {
    console.error('[SYSTEM CHECK ERROR]', error);
    res.status(500).json({ error: 'Failed to run system diagnostics', details: error.message });
  }
});

app.post('/api/admin/system-cleanup', authenticate, isAdmin, async (req: any, res) => {
  try {
    const { dryRun, chunkMaxAgeMs, logMaxAgeMs } = req.body || {};
    const result = await runSystemCleanup({
      dryRun: Boolean(dryRun),
      chunkMaxAgeMs: typeof chunkMaxAgeMs === 'number' ? chunkMaxAgeMs : undefined,
      logMaxAgeMs: typeof logMaxAgeMs === 'number' ? logMaxAgeMs : undefined,
    });
    if (!dryRun) invalidateStorageCache();

    await systemLog(
      'INFO',
      'Admin',
      `Pembersihan sistem (${dryRun ? 'Simulasi/DryRun' : 'Eksekusi'}) dipicu oleh admin #${req.user?.id || 1}`,
      {
        dryRun: result.dryRun,
        totalBytesFreed: result.disk.totalBytesFreed,
        totalMegabytesFreed: result.disk.totalMegabytesFreed,
        chunksRemoved: result.disk.chunksRemoved,
        logFilesRemoved: result.disk.logFilesRemoved,
        watchSessionsPruned: result.memory.watchSessionsPruned,
        staleProgressEntriesRemoved: result.memory.staleProgressEntriesRemoved,
      }
    );

    res.json(result);
  } catch (error: any) {
    console.error('[SYSTEM CLEANUP ERROR]', error);
    res.status(500).json({ error: 'Failed to run system cleanup', details: error.message });
  }
});

app.post('/api/admin/restart', authenticate, isAdmin, async (req: any, res) => {
  res.json({ success: true, message: 'Server is restarting...' });
  const adminId = req.user?.id || 'admin';
  setTimeout(() => {
    performGracefulShutdown({
      mode: 'restart',
      reason: `Restart requested via API by admin #${adminId}`,
    }).catch(() => {
      process.exit(42);
    });
  }, 100);
});

app.post('/api/admin/shutdown', authenticate, isAdmin, async (req: any, res) => {
  res.json({ success: true, message: 'Server shutdown initiated' });
  const adminId = req.user?.id || 'admin';
  setTimeout(() => {
    performGracefulShutdown({
      mode: 'shutdown',
      reason: `Shutdown requested via API by admin #${adminId}`,
    }).catch(() => {
      process.exit(0);
    });
  }, 100);
});

app.get('/api/admin/settings', authenticate, isAdmin, async (req, res) => {
  try {
    const settingsList = [
      { setting_key: 'max_upload_size_mb', setting_value: String((encodingSettings.maxUploadSizeGB || 5) * 1024) },
      { setting_key: 'encoding_engine', setting_value: encodingSettings.engine || (hasNVENC ? 'gpu' : 'cpu') },
      { setting_key: 'encoding_resolutions', setting_value: JSON.stringify(getActiveResolutionsMap(encodingSettings)) },
      { setting_key: 'storage_quota_gb', setting_value: encodingSettings.storageQuotaGB != null ? String(encodingSettings.storageQuotaGB) : '' }
    ];
    res.json(settingsList);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

const parseStorageQuotaInput = (raw: any): { ok: boolean; value?: number | null; error?: string } => {
  if (raw === null || raw === undefined || raw === '' || String(raw).trim().toLowerCase() === 'unlimited') {
    return { ok: true, value: null };
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return { ok: false, error: 'Batas kuota storage (GB) harus berupa angka lebih besar dari 0 atau kosong (Unlimited).' };
  }
  return { ok: true, value: Number(num.toFixed(2)) };
};

const saveSettingsHandler = async (req: any, res: any) => {
  try {
    const { settings, resolutions: directResolutions, storageQuotaGB: directQuota } = req.body || {};

    if (directResolutions !== undefined) {
      const check = validateResolutionsInput(directResolutions);
      if (!check.valid) return res.status(400).json({ error: check.error });
      const applied = applyResolutionsUpdate(encodingSettings, check.normalized);
      if (!applied.ok) return res.status(400).json({ error: applied.error });
    }

    if (directQuota !== undefined) {
      const qCheck = parseStorageQuotaInput(directQuota);
      if (!qCheck.ok) return res.status(400).json({ error: qCheck.error });
      encodingSettings.storageQuotaGB = qCheck.value ?? null;
    }

    if (Array.isArray(settings)) {
      for (const s of settings) {
        const key = s.key || s.setting_key;
        const val = s.value ?? s.setting_value;
        if (key === 'max_upload_size_mb') {
          const mb = parseInt(val, 10);
          if (!isNaN(mb) && mb > 0) {
            encodingSettings.maxUploadSizeGB = Math.round(mb / 1024) || 1;
          }
        }
        if (key === 'encoding_engine') {
          encodingSettings.engine = val === 'cpu' ? 'cpu' : 'gpu';
        }
        if (key === 'encoding_resolutions') {
          let parsedRes = val;
          if (typeof val === 'string') {
            try {
              parsedRes = JSON.parse(val);
            } catch {
              return res.status(400).json({ error: 'Format JSON encoding_resolutions tidak valid.' });
            }
          }
          const check = validateResolutionsInput(parsedRes);
          if (!check.valid) return res.status(400).json({ error: check.error });
          const applied = applyResolutionsUpdate(encodingSettings, check.normalized);
          if (!applied.ok) return res.status(400).json({ error: applied.error });
        }
        if (key === 'storage_quota_gb') {
          const qCheck = parseStorageQuotaInput(val);
          if (!qCheck.ok) return res.status(400).json({ error: qCheck.error });
          encodingSettings.storageQuotaGB = qCheck.value ?? null;
        }
      }
    }

    invalidateStorageCache();
    syncEncodingAndConfigFiles(encodingSettings, ENCODING_SETTINGS_FILE, CONFIG_PATH);
    await systemLog('INFO', 'Admin', `Admin settings updated by user ${req.user?.id}`, {
      resolutions: getActiveResolutionsMap(encodingSettings),
      engine: encodingSettings.engine || (hasNVENC ? 'gpu' : 'cpu'),
      maxUploadSizeGB: encodingSettings.maxUploadSizeGB,
      storageQuotaGB: encodingSettings.storageQuotaGB ?? null
    });
    res.json({ success: true, settings: encodingSettings, resolutions: getActiveResolutionsMap(encodingSettings) });
  } catch (error) {
    res.status(500).json({ error: 'Failed to save settings' });
  }
};

app.post('/api/admin/settings', authenticate, isAdmin, saveSettingsHandler);
app.put('/api/admin/settings', authenticate, isAdmin, saveSettingsHandler);

// Endpoint GET & POST konfigurasi resolusi admin (terproteksi & tersinkronisasi dengan encodingSettings)
app.get('/api/admin/config', authenticate, isAdmin, (req, res) => {
  try {
    res.json({ resolutions: getActiveResolutionsMap(encodingSettings) });
  } catch (error) {
    res.status(500).json({ error: true, message: 'Gagal membaca konfigurasi' });
  }
});

app.post('/api/admin/config', authenticate, isAdmin, async (req: any, res) => {
  try {
    const { resolutions } = req.body || {};
    const check = validateResolutionsInput(resolutions);
    if (!check.valid) {
      return res.status(400).json({ error: check.error });
    }
    const applied = applyResolutionsUpdate(encodingSettings, check.normalized);
    if (!applied.ok) {
      return res.status(400).json({ error: applied.error });
    }
    syncEncodingAndConfigFiles(encodingSettings, ENCODING_SETTINGS_FILE, CONFIG_PATH);
    await systemLog('INFO', 'Admin', `Resolution config updated by user ${req.user?.id}`, {
      resolutions: getActiveResolutionsMap(encodingSettings)
    });
    res.json({ success: true, message: 'Konfigurasi resolusi diperbarui', resolutions: getActiveResolutionsMap(encodingSettings) });
  } catch (error) {
    res.status(500).json({ error: true, message: 'Gagal menyimpan konfigurasi' });
  }
});

app.get('/api/admin/comments', authenticate, isAdmin, async (req, res) => {
  try {
    const [comments]: any = await db.query(
      `SELECT c.*, u.firstName, u.lastName, v.title as videoTitle 
       FROM Comments c 
       JOIN Users u ON c.user_id = u.id 
       JOIN Videos v ON c.video_id = v.id 
       ORDER BY c.created_at DESC LIMIT 50`
    );
    res.json(comments);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch comments' });
  }
});

app.get('/api/admin/users', authenticate, isAdmin, async (req, res) => {
  try {
    const [users]: any = await db.query('SELECT id, email, firstName, lastName, role, created_at FROM Users ORDER BY created_at DESC');
    const mappedUsers = users.map((u: any) => ({
      ...u,
      first_name: u.firstName,
      last_name: u.lastName,
      is_blocked: disabledUsers.includes(u.id)
    }));
    res.json(mappedUsers);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

app.get('/api/admin/users/:id/details', authenticate, isAdmin, async (req: any, res) => {
  try {
    const userId = parseInt(req.params.id);
    const [users]: any = await db.query('SELECT id, email, firstName, lastName, role, created_at FROM Users WHERE id = ?', [userId]);
    if (users.length === 0) return res.status(404).json({ error: 'User not found' });
    const user = users[0];

    const [videoStats]: any = await db.query('SELECT COUNT(*) as total_videos, COALESCE(SUM(views), 0) as total_views FROM Videos WHERE user_id = ?', [userId]);
    const totalVideos = videoStats[0]?.total_videos || 0;
    const totalViews = videoStats[0]?.total_views || 0;

    res.json({
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      first_name: user.firstName,
      last_name: user.lastName,
      role: user.role,
      is_blocked: disabledUsers.includes(user.id),
      total_videos: totalVideos,
      total_views: totalViews,
      total_storage: totalVideos * 15 * 1024 * 1024,
      created_at: user.created_at
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch user details' });
  }
});

app.get('/api/admin/reset-requests', authenticate, isAdmin, async (req, res) => {
  try {
    const [requests]: any = await db.query('SELECT * FROM password_reset_requests ORDER BY created_at DESC');
    res.json(requests);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch requests' });
  }
});

app.post('/api/admin/reset-requests/:id/resolve', authenticate, isAdmin, async (req, res) => {
  try {
    const ticketId = req.params.id; // actually id from DB
    const [requests]: any = await db.query('SELECT email FROM password_reset_requests WHERE id = ?', [ticketId]);
    if (requests.length === 0) return res.status(404).json({ error: 'Ticket not found' });

    const email = requests[0].email;
    const [users]: any = await db.query('SELECT id FROM Users WHERE email = ?', [email]);
    if (users.length === 0) return res.status(404).json({ error: 'User not found for this email' });

    const defaultPassword = 'User!1234@';
    const hash = await bcrypt.hash(defaultPassword, 10);

    // Update user password
    await db.execute('UPDATE Users SET password = ? WHERE email = ?', [hash, email]);

    // Update ticket status
    await db.execute("UPDATE password_reset_requests SET status = 'resolved', new_password = ? WHERE id = ?", [defaultPassword, ticketId]);

    res.json({ message: 'Password reset to default User!1234@' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to resolve request' });
  }
});

app.post('/api/admin/reset-password-execute', authenticate, isAdmin, async (req, res) => {
  try {
    const { ticketId, newPassword } = req.body;

    if (!ticketId || !newPassword) {
      return res.status(400).json({ error: 'ticketId and newPassword are required' });
    }

    const [requests]: any = await db.query('SELECT email FROM password_reset_requests WHERE id = ?', [ticketId]);
    if (requests.length === 0) return res.status(404).json({ error: 'Ticket not found' });

    const email = requests[0].email;
    const [users]: any = await db.query('SELECT id FROM Users WHERE email = ?', [email]);
    if (users.length === 0) return res.status(404).json({ error: 'User not found for this email' });

    const hash = await bcrypt.hash(newPassword, 10);

    // Update user password
    await db.execute('UPDATE Users SET password = ? WHERE email = ?', [hash, email]);

    // Update ticket status
    await db.execute("UPDATE password_reset_requests SET status = 'resolved', new_password = ? WHERE id = ?", [newPassword, ticketId]);

    res.json({ message: 'Password successfully reset' });
  } catch (error) {
    console.error('Password manual reset error:', error);
    res.status(500).json({ error: 'Failed to execute reset password' });
  }
});

app.get('/api/admin/reset-requests/template', authenticate, isAdmin, async (req, res) => {
  try {
    const XLSX = require('xlsx');
    // Kolom: No, Nama Lengkap, Jabatan (atau Pangkat), NRP, Kesatuan, Prioritas. DENGAN TIDAK ADA status atau waktu request.
    const ws = XLSX.utils.json_to_sheet([{
      'No': 1,
      'Nama Lengkap': 'John Doe',
      'Jabatan (atau Pangkat)': 'Kopral',
      'NRP': '1234567890',
      'Kesatuan': 'Pusat',
      'Prioritas': 'High'
    }]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Template");
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Disposition', 'attachment; filename="Template_Reset_Password.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to generate template' });
  }
});

app.post('/api/admin/reset-requests/import', authenticate, isAdmin, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const XLSX = require('xlsx');
    const workbook = XLSX.readFile(req.file.path);
    const sheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[sheetName];
    const data = XLSX.utils.sheet_to_json(worksheet);

    let successCount = 0;
    let errors: string[] = [];

    for (let i = 0; i < data.length; i++) {
      const row: any = data[i];
      const rowNum = i + 2; // Assuming header is row 1

      const nama = row['Nama Lengkap'] || row['NAMA LENGKAP'] || '';
      const jabatan = row['Jabatan (atau Pangkat)'] || row['JABATAN'] || '';
      const nrpRaw = row['NRP'] || '';
      const nrp = String(nrpRaw).trim();
      const kesatuan = row['Kesatuan'] || row['KESATUAN'] || '';
      const prioritas = row['Prioritas'] || row['PRIORITAS'] || '';

      if (!jabatan) {
        errors.push(`Baris ${rowNum}: JABATAN KOSONG`);
        continue;
      }
      if (!nrp) {
        errors.push(`Baris ${rowNum}: NRP KOSONG`);
        continue;
      }
      if (!nama) {
        errors.push(`Baris ${rowNum}: NAMA KOSONG`);
        continue;
      }

      // Check duplicates
      const [existingNrp]: any = await db.query('SELECT id FROM password_reset_requests WHERE nrp = ? AND status = "pending"', [nrp]);
      if (existingNrp && existingNrp.length > 0) {
        errors.push(`Baris ${rowNum}: NRP DUPLIKAT`);
        continue;
      }

      const ticketId = 'OMNI-' + Math.random().toString(36).substr(2, 6).toUpperCase();

      // Auto inject values (waktu request, status default)
      await db.execute(
        `INSERT INTO password_reset_requests 
        (ticket_id, full_name, email, complaint, status, jabatan, nrp, kesatuan, prioritas, created_at) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [ticketId, nama, `${nrp}@omnihub.local`, 'Imported via Excel Reset Tool', 'pending', jabatan, nrp, kesatuan, prioritas, new Date()]
      );
      successCount++;
    }

    try { fs.unlinkSync(req.file.path); } catch (e) { }

    res.json({ message: `Selesai diimpor. ${successCount} berhasil.`, errors, successCount });

  } catch (err: any) {
    console.error('Import error:', err);
    if (req.file && fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch (e) { }
    }
    res.status(500).json({ error: 'Failed to import data', details: err.message });
  }
});

app.post('/api/admin/users', authenticate, isAdmin, async (req, res) => {
  try {
    const { email, password, firstName, lastName, role } = req.body;
    const hash = await bcrypt.hash(password, 10);
    await db.execute('INSERT INTO Users (email, password, firstName, lastName, role) VALUES (?, ?, ?, ?, ?)',
      [email, hash, firstName, lastName, role || 'user']);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to create user' });
  }
});

const updateUserPasswordHandler = async (req: any, res: any) => {
  try {
    const userId = parseInt(req.params.id);
    const { newPassword } = req.body;
    if (!newPassword) {
      return res.status(400).json({ error: 'newPassword is required' });
    }
    const hash = await bcrypt.hash(newPassword, 10);
    await db.execute('UPDATE Users SET password = ? WHERE id = ?', [hash, userId]);
    res.json({ success: true, message: 'Password updated successfully' });
  } catch (error) {
    console.error('Update user password error:', error);
    res.status(500).json({ error: 'Failed to update user password' });
  }
};
app.put('/api/admin/users/:id/password', authenticate, isAdmin, updateUserPasswordHandler);
app.post('/api/admin/users/:id/password', authenticate, isAdmin, updateUserPasswordHandler);

const updateUserHandler = async (req: any, res: any) => {
  try {
    const userId = parseInt(req.params.id);
    const { role, firstName, lastName, password } = req.body;
    const is_blocked = typeof req.body.is_blocked === 'boolean' ? req.body.is_blocked : req.body.isBlocked;

    if (role || firstName || lastName) {
      await db.execute('UPDATE Users SET role = COALESCE(?, role), firstName = COALESCE(?, firstName), lastName = COALESCE(?, lastName) WHERE id = ?',
        [role, firstName, lastName, userId]);
    }

    if (password) {
      const hash = await bcrypt.hash(password, 10);
      await db.execute('UPDATE Users SET password = ? WHERE id = ?', [hash, userId]);
    }

    if (typeof is_blocked === 'boolean') {
      if (is_blocked && !disabledUsers.includes(userId)) {
        disabledUsers.push(userId);
      } else if (!is_blocked) {
        disabledUsers = disabledUsers.filter(id => id !== userId);
      }
      fs.writeFileSync(DISABLED_USERS_FILE, JSON.stringify(disabledUsers, null, 2));
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
};
app.put('/api/admin/users/:id', authenticate, isAdmin, updateUserHandler);
app.post('/api/admin/users/:id', authenticate, isAdmin, updateUserHandler);

app.delete('/api/admin/users/:id', authenticate, isAdmin, async (req: any, res) => {
  try {
    const userId = parseInt(req.params.id);
    if (userId === req.user.id) return res.status(403).json({ error: 'Cannot delete yourself' });

    // Pre-Deletion Intelligence: Find all videos owned by user to physically wipe them
    const [videos]: any = await db.query('SELECT id, url, thumbnail_url FROM Videos WHERE user_id = ?', [userId]);

    for (const video of videos) {
      const [resolutions]: any = await db.query('SELECT url FROM VideoResolutions WHERE video_id = ?', [video.id]);
      const filesToDelete: string[] = [];

      for (const resRec of resolutions) {
        if (resRec.url && resRec.url.startsWith('/processed/')) {
          filesToDelete.push(path.join(PROCESSED_DIR, path.basename(resRec.url)));
        }
      }

      if (video.url) {
        if (video.url.startsWith('/uploads/')) filesToDelete.push(path.join(UPLOAD_DIR, path.basename(video.url)));
        else if (video.url.startsWith('/processed/')) filesToDelete.push(path.join(PROCESSED_DIR, path.basename(video.url)));
      }

      if (video.thumbnail_url) {
        if (video.thumbnail_url.startsWith('/thumbnails/')) filesToDelete.push(path.join(THUMBNAIL_DIR, path.basename(video.thumbnail_url)));
      }

      const uniqueFilesToDelete = [...new Set(filesToDelete)];

      for (const filePath of uniqueFilesToDelete) {
        try { await fs.promises.unlink(filePath); } catch (e) { }
      }
    }

    // Now safely rely on ON DELETE CASCADE in the database level to destroy associations
    await db.execute('DELETE FROM Users WHERE id = ?', [userId]);

    // Also remove from disabled list if present
    disabledUsers = disabledUsers.filter(id => id !== userId);
    fs.writeFileSync(DISABLED_USERS_FILE, JSON.stringify(disabledUsers, null, 2));

    res.json({ success: true, message: 'User and all associated content eradicated.' });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// NEW: GET Admin Multi-Resolution Encoding Config
app.get('/api/admin/encoding-settings', authenticate, isAdmin, async (req, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  res.json(encodingSettings);
});

// --- TAHAP 64.0: ADMIN MANAGEMENT API FOR PROGRAMS & STUDENT PROGRESS ---
// 1. Tambah Program Baru
app.post('/api/admin/programs', authenticate, isAdmin, async (req, res) => {
  try {
    const { program_name, type, max_quota } = req.body;
    if (!program_name || !type) {
      return res.status(400).json({ error: 'program_name dan type (reset_monthly/continuous) wajib diisi.' });
    }
    const quotaVal = type === 'continuous' ? (parseInt(max_quota, 10) || 10) : null;
    await db.execute(
      'INSERT INTO Programs (program_name, type, max_quota) VALUES (?, ?, ?)',
      [program_name.trim(), type, quotaVal]
    );
    res.json({ success: true, message: 'Program baru berhasil ditambahkan.' });
  } catch (err: any) {
    console.error('[ADMIN PROGRAM CREATE ERROR 64.0]:', err);
    res.status(500).json({ error: 'Gagal menambah program baru.' });
  }
});

// 2. Update Program
app.put('/api/admin/programs/:id', authenticate, isAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { program_name, type, max_quota } = req.body;
    const quotaVal = type === 'continuous' ? (parseInt(max_quota, 10) || 10) : null;
    await db.execute(
      'UPDATE Programs SET program_name = COALESCE(?, program_name), type = COALESCE(?, type), max_quota = ? WHERE id = ?',
      [program_name ? program_name.trim() : null, type, quotaVal, id]
    );
    res.json({ success: true, message: 'Data program berhasil diperbarui.' });
  } catch (err: any) {
    console.error('[ADMIN PROGRAM UPDATE ERROR 64.0]:', err);
    res.status(500).json({ error: 'Gagal memperbarui data program.' });
  }
});

// 3. Hapus Program
app.delete('/api/admin/programs/:id', authenticate, isAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    await db.execute('DELETE FROM Programs WHERE id = ?', [id]);
    res.json({ success: true, message: 'Program berhasil dihapus.' });
  } catch (err: any) {
    console.error('[ADMIN PROGRAM DELETE ERROR 64.0]:', err);
    res.status(500).json({ error: 'Gagal menghapus program.' });
  }
});

// 4. Ambil Seluruh Progress Siswa
app.get('/api/admin/student-progress', authenticate, isAdmin, async (req, res) => {
  try {
    const [progress]: any = await db.query(`
      SELECT sp.*, p.program_name, p.type as program_type, p.max_quota 
      FROM StudentProgress sp 
      JOIN Programs p ON sp.program_id = p.id 
      ORDER BY sp.updated_at DESC
    `);
    res.json(progress);
  } catch (err: any) {
    console.error('[ADMIN STUDENT PROGRESS FETCH ERROR 64.0]:', err);
    res.status(500).json({ error: 'Gagal mengambil riwayat progress siswa.' });
  }
});

// 5. Override / Edit Manual Pertemuan Siswa
app.put('/api/admin/student-progress/:id', authenticate, isAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { last_meeting_number, last_session_date } = req.body;
    await db.execute(
      'UPDATE StudentProgress SET last_meeting_number = ?, last_session_date = ? WHERE id = ?',
      [last_meeting_number, last_session_date, id]
    );
    res.json({ success: true, message: 'Progress pertemuan siswa berhasil disesuaikan.' });
  } catch (err: any) {
    console.error('[ADMIN STUDENT PROGRESS EDIT ERROR 64.0]:', err);
    res.status(500).json({ error: 'Gagal menyesuaikan progress siswa.' });
  }
});

// NEW ADMIN ROUTES
app.get('/api/admin/videos', authenticate, isAdmin, async (req: any, res) => {
  try {
    const [videos]: any = await db.query(
      `SELECT v.*, u.firstName, u.lastName, u.email 
       FROM Videos v 
       JOIN Users u ON v.user_id = u.id 
       ORDER BY v.created_at DESC`
    );
    res.json(videos);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch platform videos' });
  }
});

app.delete('/api/admin/video/:id', authenticate, isAdmin, async (req: any, res) => {
  console.log('[API CALL] ADMIN TAKEDOWN ' + req.originalUrl);
  try {
    const videoId = req.params.id;

    // We reuse the scorched earth intelligence logic
    const [videos]: any = await db.query(`SELECT * FROM Videos WHERE id = ?`, [videoId]);
    if (!videos || videos.length === 0) return res.status(404).json({ error: 'Video not found' });
    const video = videos[0];

    const [resolutions]: any = await db.query('SELECT url FROM VideoResolutions WHERE video_id = ?', [videoId]);

    const filesToDelete: string[] = [];

    for (const resRec of resolutions) {
      if (resRec.url && resRec.url.startsWith('/processed/')) {
        filesToDelete.push(path.join(PROCESSED_DIR, path.basename(resRec.url)));
      }
    }

    if (video.url) {
      if (video.url.startsWith('/uploads/')) filesToDelete.push(path.join(UPLOAD_DIR, path.basename(video.url)));
      else if (video.url.startsWith('/processed/')) filesToDelete.push(path.join(PROCESSED_DIR, path.basename(video.url)));
    }

    if (video.thumbnail_url) {
      if (video.thumbnail_url.startsWith('/thumbnails/')) filesToDelete.push(path.join(THUMBNAIL_DIR, path.basename(video.thumbnail_url)));
    }

    const uniqueFilesToDelete = [...new Set(filesToDelete)];

    for (const filePath of uniqueFilesToDelete) {
      try {
        await fs.promises.unlink(filePath);
      } catch (err: any) {
        /* Ignore missing files on disk */
      }
    }

    // DB Cascaded Deletion
    await db.execute('DELETE FROM VideoResolutions WHERE video_id = ?', [videoId]);
    await db.execute('DELETE FROM Views WHERE video_id = ?', [videoId]);
    await db.execute('DELETE FROM Likes WHERE video_id = ?', [videoId]);
    await db.execute('DELETE FROM Comments WHERE video_id = ?', [videoId]);
    await db.execute('DELETE FROM Videos WHERE id = ?', [videoId]);

    res.json({ success: true, message: 'Video completely destroyed' });
  } catch (error) {
    console.error('Admin delete error:', error);
    res.status(500).json({ error: 'Failed to takedown video' });
  }
});

app.get('/api/admin/reports', authenticate, isAdmin, async (req: any, res) => {
  try {
    const [stats]: any = await db.query(`
      SELECT 
        (SELECT COUNT(*) FROM Videos) as totalVideos,
        (SELECT COUNT(*) FROM Users) as totalUsers,
        (SELECT COUNT(*) FROM Views) as totalViews
    `);

    // Simulate system health metrics for the dashboard
    res.json({
      health: 'Optimal',
      totals: stats[0],
      gpu: hasNVENC ? 'RTX 3050 NVENC Active' : 'CPU Software Mode',
      uptime: process.uptime()
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch reports' });
  }
});

// NEW: PUT Admin Multi-Resolution Encoding Config
app.put('/api/admin/encoding-settings', authenticate, isAdmin, async (req: any, res) => {
  console.log('[API CALL] ' + req.originalUrl);
  try {
    const newSettings = req.body || {};
    const resolutionUpdates: Partial<Record<ResolutionKey, boolean>> = {};

    for (const key of Object.keys(newSettings)) {
      if (key === 'maxUploadSizeGB' || key === 'engine') continue;
      if (!isValidResolutionKey(key)) {
        return res.status(400).json({ error: `Resolusi tidak valid: "${key}"` });
      }
      if (newSettings[key] && typeof newSettings[key].active === 'boolean') {
        resolutionUpdates[key] = newSettings[key].active;
      }
    }

    if (Object.keys(resolutionUpdates).length > 0) {
      const applied = applyResolutionsUpdate(encodingSettings, resolutionUpdates);
      if (!applied.ok) return res.status(400).json({ error: applied.error });
    }

    if (newSettings.maxUploadSizeGB !== undefined) {
      encodingSettings.maxUploadSizeGB = newSettings.maxUploadSizeGB;
    }
    for (const key of ALLOWED_RESOLUTION_KEYS) {
      if (newSettings[key] && typeof newSettings[key] === 'object') {
        if (newSettings[key].videoBitrate) encodingSettings[key].videoBitrate = newSettings[key].videoBitrate;
        if (newSettings[key].audioBitrate) encodingSettings[key].audioBitrate = newSettings[key].audioBitrate;
      }
    }
    syncEncodingAndConfigFiles(encodingSettings, ENCODING_SETTINGS_FILE, CONFIG_PATH);
    await systemLog('INFO', 'Admin', `Encoding settings updated by user ${req.user.id}`);
    res.json({ success: true, settings: encodingSettings });
  } catch (error) {
    console.error('Update encoding settings error:', error);
    res.status(500).json({ error: 'Failed to update encoding settings' });
  }
});

// ============================================================================
// 7. ENDPOINT DOWNLOAD EKSKLUSIF
// ============================================================================
app.get('/api/videos/download/:id/:res', authenticateDownload, async (req: any, res) => {
  try {
    const { id: videoId, res: resolution } = req.params;

    const [videos]: any = await db.query('SELECT id, title, url, allow_download, status FROM Videos WHERE id = ?', [videoId]);
    const video = videos[0];

    if (!video) return res.status(404).send('Video not found');
    if (video.status !== 'ready') return res.status(403).send('Video is not ready for download');
    if (!video.allow_download && req.user.role !== 'admin') return res.status(403).send('Download is disabled for this video');

    let downloadUrl = video.url;
    if (resolution && resolution !== 'original') {
      const [resolutions]: any = await db.query("SELECT url FROM VideoResolutions WHERE video_id = ? AND resolution = ? AND status = 'ready'", [videoId, resolution]);
      if (resolutions && resolutions.length > 0 && resolutions[0].url) {
        downloadUrl = resolutions[0].url;
      } else {
        return res.status(404).send('Resolution not found');
      }
    }

    let targetPath = '';
    if (downloadUrl.startsWith('/processed/')) {
      targetPath = path.join(PROCESSED_DIR, path.basename(downloadUrl));
    } else if (downloadUrl.startsWith('/uploads/')) {
      targetPath = path.join(UPLOAD_DIR, path.basename(downloadUrl));
    } else {
      targetPath = path.join(process.cwd(), downloadUrl.startsWith('/') ? downloadUrl.substring(1) : downloadUrl);
    }

    if (fs.existsSync(targetPath + '.omni')) {
      const realPath = targetPath + '.omni';
      const stat = fs.statSync(realPath);
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': stat.size,
        'Content-Disposition': `attachment; filename="video-${resolution}.mp4"`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache'
      });
      const stream = createRestoredStream(realPath);
      stream.on('error', (err) => {
        console.error(`[STREAM ERROR] ${err.message}`);
        if (!res.headersSent) res.status(500).end();
      });
      stream.pipe(res);

      req.on('close', () => {
        stream.destroy();
      });
    } else if (fs.existsSync(targetPath)) {
      const stat = fs.statSync(targetPath);
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': stat.size,
        'Content-Disposition': `attachment; filename="video-${resolution}.mp4"`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache'
      });
      const stream = fs.createReadStream(targetPath);
      stream.on('error', (err) => {
        console.error(`[STREAM ERROR] ${err.message}`);
        if (!res.headersSent) res.status(500).end();
      });
      stream.pipe(res);

      // Handle koneksi putus dari browser (ECONNABORTED)
      req.on('close', () => {
        stream.destroy();
      });
    } else {
      res.status(404).json({ error: 'File not found' });
    }

  } catch (error: any) {
    console.error(`[DOWNLOAD_CRITICAL_ERROR] | VideoID: ${req.params.id} | ${error.message}`);
    console.error(error.stack);

    if (!res.headersSent) {
      res.status(500).send('Internal Server Error');
    }
  }
});

// ============================================================================
// DYNAMIC PORT DETECTOR & CONFLICT RESOLVER
// ============================================================================
function isPortAvailable(port: number): Promise<boolean> {
  const testHost = (host: string): Promise<boolean> => {
    return new Promise((resolve) => {
      const tester = net.createServer();
      tester.once('error', (err: any) => {
        if (err.code === 'EADDRINUSE') {
          resolve(false);
        } else {
          // Jika interface host tidak didukung (mis. IPv6 tidak aktif di OS), anggap host ini tidak bentrok
          resolve(true);
        }
      });
      tester.once('listening', () => {
        tester.close(() => resolve(true));
      });
      try {
        tester.listen(port, host);
      } catch {
        resolve(true);
      }
    });
  };

  return Promise.all([
    testHost('0.0.0.0'),
    testHost('127.0.0.1'),
    testHost('::')
  ]).then((results) => results.every(Boolean));
}

async function findAvailablePort(startPort: number, label: string, maxTries = 50): Promise<number> {
  let port = startPort;
  for (let i = 0; i < maxTries; i++) {
    const available = await isPortAvailable(port);
    if (available) {
      if (port !== startPort) {
        console.warn(`[PORT CONFLICT] ⚠️ Port ${startPort} (${label}) sudah digunakan service/aplikasi lain! Otomatis dialihkan ke port: ${port}`);
      } else {
        console.log(`[PORT RESOLVER] ✅ Port ${port} (${label}) siap dan bebas digunakan.`);
      }
      return port;
    }
    port++;
  }
  throw new Error(`Tidak menemukan port bebas untuk ${label} dalam rentang ${startPort} - ${startPort + maxTries}`);
}

// ============================================================================
// 8. VITE MIDDLEWARE & SERVER START
// ============================================================================
async function startServer() {
  console.log('[SYSTEM] Booting up OmniHub Server...');
  try {
    const runDBSetup = async () => {
      try {
        await initDB();
        try {
          await db.query("ALTER TABLE Videos ADD COLUMN processing_status VARCHAR(50) DEFAULT 'ready'");
        } catch (e: any) {
          if (e.code !== 'ER_DUP_FIELDNAME') {
            console.error('[SYSTEM] Failed to add processing_status column', e);
          }
        }
        await db.query(`CREATE TABLE IF NOT EXISTS password_reset_requests (
      id INT AUTO_INCREMENT PRIMARY KEY,
      ticket_id VARCHAR(50) UNIQUE NOT NULL,
      full_name VARCHAR(100) NOT NULL,
      email VARCHAR(100) NOT NULL,
      complaint TEXT NOT NULL,
      status VARCHAR(20) DEFAULT 'pending',
      new_password VARCHAR(255),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

        // --- TAHAP 61.0: AUTOCREATE PROGRAMS & STUDENT PROGRESS TABLES ---
        try {
          await db.query(`
        CREATE TABLE IF NOT EXISTS Programs (
          id INT AUTO_INCREMENT PRIMARY KEY,
          program_name VARCHAR(100) UNIQUE NOT NULL,
          type ENUM('reset_monthly', 'continuous') NOT NULL,
          max_quota INT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

          await db.query(`
        CREATE TABLE IF NOT EXISTS StudentProgress (
          id INT AUTO_INCREMENT PRIMARY KEY,
          student_name VARCHAR(100) NOT NULL,
          program_id INT NOT NULL,
          last_meeting_number INT NOT NULL DEFAULT 1,
          last_session_date DATE NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          FOREIGN KEY (program_id) REFERENCES Programs(id) ON DELETE CASCADE
        )
      `);

          // Seeding Default Programs jika tabel masih kosong
          const [existingProgs]: any = await db.query('SELECT COUNT(*) as count FROM Programs');
          if (existingProgs[0].count === 0) {
            const defaultPrograms = [
              // Reset Bulanan
              ['Arduino Beginner', 'reset_monthly', null],
              ['Arduino Intermediate', 'reset_monthly', null],
              ['Arduino IoT', 'reset_monthly', null],
              ['Robotic Explorer 1', 'reset_monthly', null],
              ['Robotic Explorer 2', 'reset_monthly', null],
              // Kontinu
              ['Web Design', 'continuous', 12],
              ['Figma', 'continuous', 8],
              ['Basic Python 1', 'continuous', 10],
              ['Basic Python 2', 'continuous', 10],
              ['Java Programming', 'continuous', 24],
              ['Python Data Analyst', 'continuous', 16],
              ['Python Machine Learning', 'continuous', 16],
              ['JavaScript', 'continuous', 12]
            ];

            for (const prog of defaultPrograms) {
              await db.execute(
                'INSERT IGNORE INTO Programs (program_name, type, max_quota) VALUES (?, ?, ?)',
                prog
              );
            }
            console.log('[DB INIT 61.0] Master Data Programs berhasil di-seed otomatis.');
          }
          console.log('[DB INIT 61.0] Tabel Programs & StudentProgress terverifikasi aman.');
        } catch (progDbErr) {
          console.error('[DB INIT ERROR 61.0] Gagal inisialisasi tabel Programs/StudentProgress:', progDbErr);
        }
      } catch (err: any) {
        console.error('[DATABASE SETUP ERROR]:', err?.message || err);
      }
    };
    await runDBSetup();

    // --- API ENDPOINT FETCH PROGRAMS (TAHAP 61.0) ---
    app.get('/api/programs', async (req, res) => {
      try {
        const [programs]: any = await db.query('SELECT * FROM Programs ORDER BY program_name ASC');
        res.json(programs);
      } catch (err) {
        res.status(500).json({ error: 'Gagal mengambil data program.' });
      }
    });

    // --- API ENDPOINT REKOMENDASI PERTEMUAN (TAHAP 62.0) ---
    app.post('/api/students/next-meeting', async (req, res) => {
      try {
        const { studentName, programId, sessionDate } = req.body;
        if (!studentName || !programId) {
          return res.status(400).json({ error: 'studentName dan programId wajib diisi.' });
        }
        const result = await calculateNextMeeting(studentName, parseInt(programId, 10), sessionDate);
        res.json(result);
      } catch (err: any) {
        console.error('[MEETING CALC ERROR 62.0]:', err);
        res.status(500).json({ error: 'Gagal mengkalkulasi rekomendasi pertemuan.' });
      }
    });

    // --- AUTOCREATE MISSING ANALYTICS TABLES ---
    try {
      await db.query(`
        CREATE TABLE IF NOT EXISTS Views (
          id INT AUTO_INCREMENT PRIMARY KEY,
          video_id INT NOT NULL,
          user_id INT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS video_analytics (
          id INT AUTO_INCREMENT PRIMARY KEY,
          video_id INT NOT NULL,
          user_id INT,
          duration INT DEFAULT 0,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS VideoResolutions (
          id INT AUTO_INCREMENT PRIMARY KEY,
          video_id INT NOT NULL,
          resolution VARCHAR(20) NOT NULL,
          url VARCHAR(255) NOT NULL,
          size INT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (video_id) REFERENCES Videos(id) ON DELETE CASCADE
        )
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS SystemLogs (
          id INT AUTO_INCREMENT PRIMARY KEY,
          level VARCHAR(50),
          source VARCHAR(100),
          message TEXT,
          metadata TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS video_stats (
          video_id INT PRIMARY KEY,
          views INT DEFAULT 0,
          watch_time_seconds INT DEFAULT 0,
          FOREIGN KEY (video_id) REFERENCES Videos(id) ON DELETE CASCADE
        )
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS Subscriptions (
          id INT AUTO_INCREMENT PRIMARY KEY,
          subscriber_id INT NOT NULL,
          leader_id INT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY unique_sub (subscriber_id, leader_id)
        )
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS WatchLater (
          id INT AUTO_INCREMENT PRIMARY KEY,
          user_id INT NOT NULL,
          video_id INT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY unique_watch_later (user_id, video_id),
          FOREIGN KEY (user_id) REFERENCES Users(id) ON DELETE CASCADE,
          FOREIGN KEY (video_id) REFERENCES Videos(id) ON DELETE CASCADE
        )
      `);
      console.log('[SYSTEM] Analytics & system tables (Views, video_analytics, VideoResolutions, SystemLogs, video_stats, Subscriptions, WatchLater) verified/created successfully.');
    } catch (analyticsError) {
      console.error('[SYSTEM] Failed to create analytics tables:', analyticsError);
    }
    // -------------------------------------------

    // Tambahkan kolom baru untuk template import Excel sesuai instruksi
    try { await db.query("ALTER TABLE Videos ADD COLUMN thumbnail_url VARCHAR(255)"); } catch (e: any) { }
    try { await db.query("ALTER TABLE VideoResolutions ADD COLUMN status VARCHAR(50) DEFAULT 'ready'"); } catch (e: any) { }
    try { await db.query("ALTER TABLE Videos ADD COLUMN status VARCHAR(50) DEFAULT 'processing'"); } catch (e: any) { }
    try { await db.query("ALTER TABLE Videos ADD COLUMN student_name VARCHAR(255)"); } catch (e: any) { }
    try { await db.query("ALTER TABLE Videos ADD COLUMN program_id INT"); } catch (e: any) { }
    try { await db.query("ALTER TABLE Videos ADD COLUMN meeting_number INT"); } catch (e: any) { }
    try { await db.query("ALTER TABLE Videos ADD COLUMN session_date DATE"); } catch (e: any) { }
    try { await db.query("ALTER TABLE Videos ADD COLUMN upload_id VARCHAR(255)"); } catch (e: any) { }
    try { await db.query("ALTER TABLE Videos ADD COLUMN class_type VARCHAR(50) DEFAULT 'normal'"); } catch (e: any) { }
    try { await db.query("ALTER TABLE Videos ADD COLUMN student_age VARCHAR(50) NULL"); } catch (e: any) { }
    try { await db.query("ALTER TABLE Videos ADD COLUMN material VARCHAR(255) NULL"); } catch (e: any) { }
    try { await db.query("ALTER TABLE Videos ADD COLUMN session_number VARCHAR(50) NULL"); } catch (e: any) { }
    try {
      await db.query(`
        CREATE TABLE IF NOT EXISTS video_stats (
          video_id INT PRIMARY KEY,
          views INT DEFAULT 0,
          watch_time_seconds INT DEFAULT 0,
          FOREIGN KEY (video_id) REFERENCES Videos(id) ON DELETE CASCADE
        )
      `);
    } catch (e: any) { }
    try { await db.query("ALTER TABLE video_stats ADD COLUMN watch_time_seconds INT DEFAULT 0"); } catch (e: any) { }
    try {
      await db.query(`
        CREATE TABLE IF NOT EXISTS Subscriptions (
          id INT AUTO_INCREMENT PRIMARY KEY,
          subscriber_id INT NOT NULL,
          leader_id INT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY unique_sub (subscriber_id, leader_id)
        )
      `);
    } catch (e: any) { }
    try { await db.query("ALTER TABLE password_reset_requests ADD COLUMN jabatan VARCHAR(255)"); } catch (e: any) { }
    try { await db.query("ALTER TABLE password_reset_requests ADD COLUMN nrp VARCHAR(255)"); } catch (e: any) { }
    try { await db.query("ALTER TABLE password_reset_requests ADD COLUMN kesatuan VARCHAR(255)"); } catch (e: any) { }
    try { await db.query("ALTER TABLE password_reset_requests ADD COLUMN prioritas VARCHAR(50)"); } catch (e: any) { }
    try { await db.query("ALTER TABLE Videos ADD COLUMN file_path VARCHAR(255)"); } catch (e: any) { }

  } catch (err) {
    console.error('[SYSTEM] Database initialization deferred (background retry):', err);
  }

  // ENDPOINT BARU: Streaming video dengan De-Obfuscate (XOR 0xAF)
  app.get('/api/videos/stream/:id', async (req, res) => {
    try {
      const resolution = req.query.res;
      if (!resolution) {
        return res.status(400).send('Resolution parameter required');
      }

      // Perbaikan typo nama file: Menghapus huruf 'p' setelah parameter resolusi
      const filePath = path.join(process.cwd(), 'processed', `processed-${req.params.id}-${req.query.res}.mp4.omni`);

      if (!fs.existsSync(filePath)) {
        return res.status(404).send('File not found on disk');
      }

      const stat = fs.statSync(filePath);
      const fileSize = stat.size;
      const range = req.headers.range;

      if (range) {
        const parts = range.replace(/bytes=/, "").split("-");
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
        const chunksize = (end - start) + 1;
        const file = fs.createReadStream(filePath, { start, end });

        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunksize,
          'Content-Type': 'video/mp4',
        });

        let currentStreamOffset = start;
        const deobfuscateStream = new Transform({
          transform(chunk, encoding, callback) {
            if (currentStreamOffset < 100) {
              for (let i = 0; i < chunk.length; i++) {
                if (currentStreamOffset < 100) {
                  chunk[i] ^= 0xAF;
                }
                currentStreamOffset++;
              }
            } else {
              currentStreamOffset += chunk.length;
            }
            this.push(chunk);
            callback();
          }
        });

        file.on('error', (err) => {
          console.error(`[STREAM FAIL] Gagal membaca target video: ${err.message}`);
          if (!res.headersSent) res.status(500).end();
        });
        file.pipe(deobfuscateStream).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': fileSize,
          'Content-Type': 'video/mp4',
        });

        let currentStreamOffset = 0;
        const deobfuscateStream = new Transform({
          transform(chunk, encoding, callback) {
            if (currentStreamOffset < 100) {
              for (let i = 0; i < chunk.length; i++) {
                if (currentStreamOffset < 100) {
                  chunk[i] ^= 0xAF;
                }
                currentStreamOffset++;
              }
            } else {
              currentStreamOffset += chunk.length;
            }
            this.push(chunk);
            callback();
          }
        });
        const fullStream = fs.createReadStream(filePath);
        fullStream.on('error', (err) => {
          console.error(`[STREAM FAIL] Gagal membaca target video: ${err.message}`);
          if (!res.headersSent) res.status(500).end();
        });
        fullStream.pipe(deobfuscateStream).pipe(res);
      }
    } catch (err) {
      console.error('[STREAM ERROR]', err);
      res.status(500).end();
    }
  });

  // --- RUTE KHUSUS DOWNLOAD VIDEO DEKRIPSI ---
  const handleVideoDownload = async (req: any, res: any) => {
    try {
      const videoId = req.params.id;
      let rawRes = String(req.query.res || 'original').toLowerCase();

      // Ambil metadata video dari database
      const [videoRows]: any = await db.query('SELECT title, url, allow_download FROM Videos WHERE id = ?', [videoId]);
      if (videoRows.length === 0) {
        return res.status(404).json({ error: 'Video tidak ditemukan' });
      }

      let safeTitle = 'Video';
      if (videoRows[0].title) {
        // Sanitasi karakter ilegal untuk nama file Windows/Linux
        safeTitle = videoRows[0].title.replace(/[^a-zA-Z0-9 \-_]/g, '').trim();
      }

      // Coba temukan file fisik berdasarkan resolusi yang diminta
      let filePath = '';
      let chosenResLabel = rawRes;

      const candidates: string[] = [];
      if (rawRes !== 'original') {
        const numOnly = rawRes.replace(/[^0-9]/g, '');
        if (numOnly) {
          candidates.push(`processed-${videoId}-${numOnly}p.mp4.omni`);
          candidates.push(`processed-${videoId}-${numOnly}.mp4.omni`);
        }
        candidates.push(`processed-${videoId}-${rawRes}.mp4.omni`);
      }

      // Fallback resolusi bertingkat jika file spesifik tidak ditemukan
      candidates.push(`processed-${videoId}-1080p.mp4.omni`);
      candidates.push(`processed-${videoId}-720p.mp4.omni`);
      candidates.push(`processed-${videoId}-480p.mp4.omni`);
      candidates.push(`processed-${videoId}-360p.mp4.omni`);

      for (const cand of candidates) {
        const p = path.join(process.cwd(), 'processed', cand);
        if (fs.existsSync(p)) {
          filePath = p;
          const m = cand.match(/-([0-9]+p?)\./);
          chosenResLabel = m ? m[1] : 'video';
          break;
        }
      }

      if (!filePath || !fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'File video tidak ditemukan di server' });
      }

      const stat = fs.statSync(filePath);
      const fileSize = stat.size;
      const cleanLabel = chosenResLabel.endsWith('p') ? chosenResLabel : `${chosenResLabel}p`;

      // Header paksaan Download (Attachment) dengan judul dan resolusi rapi
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': 'video/mp4',
        'Content-Disposition': `attachment; filename="${safeTitle} - ${cleanLabel}.mp4"`,
      });

      let bytesRead = 0;
      const { Transform } = await import('node:stream');
      const deobfuscateStream = new Transform({
        transform(chunk, encoding, callback) {
          if (bytesRead < 100) {
            for (let i = 0; i < chunk.length && bytesRead < 100; i++) {
              chunk[i] ^= 0xAF;
              bytesRead++;
            }
          }
          this.push(chunk);
          callback();
        }
      });

      const dlStream = fs.createReadStream(filePath);
      dlStream.on('error', (err) => {
        console.error(`[STREAM FAIL] Gagal membaca target video untuk didownload: ${err.message}`);
        if (!res.headersSent) res.status(500).end();
      });
      dlStream.pipe(deobfuscateStream).pipe(res);
    } catch (err) {
      console.error('[DOWNLOAD ERROR]', err);
      if (!res.headersSent) res.status(500).end();
    }
  };

  app.get('/api/videos/download/:id', handleVideoDownload);
  app.get('/api/videos/:id/download', handleVideoDownload);

  // --- API LIVE CREDENTIALS TRACKER (TAHAP 43.3 ZONA PRIORITAS) ---
  app.get('/api/live/status', async (req: any, res) => {
    const hostHeader = req.headers.host || '';
    const hostOnly = hostHeader.split(':')[0] || 'localhost';
    const serverHost = (hostOnly === '127.0.0.1' || hostOnly === '::1') ? 'localhost' : hostOnly;

    let currentUserId = currentLiveConfig.userId || 1;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const decoded: any = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
        if (decoded?.id) currentUserId = decoded.id;
      } catch (e) { }
    }

    res.json({
      isLive: isStreamActive,
      rtmpUrl: `rtmp://${serverHost}:${currentRtmpPort}/live`,
      hlsUrl: `http://${serverHost}:${currentNmsHttpPort}/live/${currentStreamKey || `stream_key_user_${currentUserId}`}/index.m3u8`,
      nmsHttpPort: currentNmsHttpPort,
      rtmpPort: currentRtmpPort,
      appPort: currentAppPort,
      streamKey: currentStreamKey || `stream_key_user_${currentUserId}`,
      title: currentLiveConfig.title,
      description: currentLiveConfig.description,
      videoId: currentLiveVideoId,
      viewerCount: isStreamActive ? Math.floor(Math.random() * 5) + 1 : 0
    });
  });

  // Endpoint untuk memperbarui informasi siaran live (judul, deskripsi)
  app.post('/api/live/settings', authenticate, async (req: any, res) => {
    try {
      const { title, description } = req.body;
      if (title && typeof title === 'string') currentLiveConfig.title = title.trim();
      if (description && typeof description === 'string') currentLiveConfig.description = description.trim();
      currentLiveConfig.userId = req.user.id;

      // Jika saat ini siaran live sedang berlangsung, perbarui juga data di tabel Videos
      if (currentLiveVideoId && title) {
        await db.query("UPDATE Videos SET title = ?, description = ? WHERE id = ?", [title.trim(), description || '', currentLiveVideoId]).catch(() => { });
      }

      res.json({ success: true, config: currentLiveConfig });
    } catch (e: any) {
      res.status(500).json({ error: 'Gagal memperbarui setelan siaran' });
    }
  });

  // --- FUNGSI PEMBERSIN CACHE SIARAN SELESAI (TAHAP 47 - FINAL) ---
  app.post('/api/live/cleanup', (req, res) => {
    const { streamKey } = req.body;
    if (!streamKey) return res.status(400).json({ error: 'StreamKey dibutuhkan' });

    const streamFolder = path.join(__dirname, 'public', 'live', streamKey);

    // Hapus pecahan file .ts jika folder ada (mencegah penumpukan penyimpanan)
    if (fs.existsSync(streamFolder)) {
      fs.readdir(streamFolder, (err, files) => {
        if (!err && files) {
          files.forEach(file => {
            if (file.endsWith('.ts')) {
              fs.unlink(path.join(streamFolder, file), () => { });
            }
          });
        }
      });
    }
    res.json({ success: true, message: 'Pembersihan cache segmen berhasil.' });
  });

  // Catch-all route untuk API yang tidak ditemukan agar tidak menabrak frontend
  app.all('/api/*', (req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Rute static untuk stream HLS Live (index.m3u8 & .ts segments)
  const livePublicPath = path.join(__dirname, 'public', 'live');
  if (!fs.existsSync(livePublicPath)) {
    fs.mkdirSync(livePublicPath, { recursive: true });
  }
  app.use('/live', express.static(livePublicPath, {
    setHeaders: (res, pathStr) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (pathStr.endsWith('.m3u8')) {
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (pathStr.endsWith('.ts')) {
        res.setHeader('Content-Type', 'video/mp2t');
        res.setHeader('Cache-Control', 'public, max-age=3600');
      }
    }
  }));

  if (process.env.NODE_ENV !== 'production') {
    app.set('trust proxy', 1);
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: { server }, allowedHosts: ['ommnihub.my.id'] },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use((err: any, req: any, res: any, next: any) => {
    res.status(err.status || 500).json({
      error: true,
      message: "Terjadi gangguan pada server, tim teknis kami sedang memperbaikinya."
    });
  });

  // --- GATEWAY RTMP LIVE STREAMING & AUTO-ARCHIVE VOD PIPELINE ---
  const liveOutPath = path.join(__dirname, 'public', 'live');
  if (!fs.existsSync(liveOutPath)) {
    fs.mkdirSync(liveOutPath, { recursive: true });
  }

  const recordingsPath = path.join(__dirname, 'recordings');
  if (!fs.existsSync(recordingsPath)) {
    fs.mkdirSync(recordingsPath, { recursive: true });
  }

  // Cek & alokasikan port bebas untuk RTMP Ingest & NodeMediaServer HTTP Panel
  const desiredRtmpPort = Number(process.env.RTMP_PORT) || 1935;
  const desiredNmsHttpPort = Number(process.env.NMS_HTTP_PORT) || 8005;
  currentRtmpPort = await findAvailablePort(desiredRtmpPort, 'RTMP Live Ingest');
  currentNmsHttpPort = await findAvailablePort(desiredNmsHttpPort, 'NodeMediaServer HTTP');

  const rtmpConfig = {
    rtmp: {
      port: currentRtmpPort,
      chunk_size: 60000,
      gop_cache: true,
      ping: 30,
      ping_timeout: 60
    },
    http: {
      port: currentNmsHttpPort, // Port panel internal NMS agar tidak bentrok dengan Express
      allow_origin: '*',
      mediaroot: path.join(__dirname, 'public')
    },
    // Auto-Record: Merekam siaran RTMP langsung ke file disk secara real-time
    record: {
      path: recordingsPath
    },
    // Transcoding HLS Real-Time untuk penonton siaran langsung di web browser
    trans: {
      ffmpeg: 'ffmpeg',
      tasks: [
        {
          app: 'live',
          hls: true,
          hlsFlags: '[hls_time=2:hls_list_size=4:hls_flags=delete_segments]',
          hlsKeep: false,
          dash: false,
          vcParam: [
            '-c:v', 'h264_nvenc',
            '-preset', gpuProfile.recommendedPreset,
            '-rc:v', 'vbr',
            '-cq:v', '23',
            '-spatial-aq', '1',
            '-g', '60'
          ],
          acParam: [
            '-c:a', 'aac',
            '-b:a', '128k',
            '-ar', '44100'
          ]
        }
      ]
    }
  };

  const nms = new NodeMediaServer(rtmpConfig);

  // 1. postPublish: Terpicu saat encoder (OBS Studio/Prism) mulai memancarkan siaran
  nms.on('postPublish', async (session: any) => {
    try {
      const streamPath = (typeof session === 'string') ? session : (session?.streamPath || '');
      const streamKey = (typeof session === 'object' && session?.streamName) ? session.streamName : (streamPath.split('/').pop() || 'stream_key_wiji_hub');

      console.log(`[LIVE SYSTEM] Stream Terdeteksi Aktif! Key: ${streamKey}, Path: ${streamPath}`);
      isStreamActive = true;
      currentStreamKey = streamKey;
      (global as any).isStreamActive = true;
      (global as any).currentStreamKey = streamKey;

      const hlsPlayUrl = `/live/${streamKey}/index.m3u8`;
      const liveTitle = currentLiveConfig.title || `Live Stream - ${new Date().toLocaleDateString('id-ID')}`;
      const liveDesc = currentLiveConfig.description || 'Siaran langsung dari OmniHub Live Studio';

      let streamUserId = currentLiveConfig.userId || 1;
      const keyUserMatch = streamKey.match(/stream_key_(?:user_)?(\d+)/);
      if (keyUserMatch) {
        streamUserId = parseInt(keyUserMatch[1], 10);
      }

      // Daftarkan siaran ke database dengan status 'live'
      const sqlInsert = `
        INSERT INTO Videos (user_id, title, description, url, status, visibility, created_at)
        VALUES (?, ?, ?, ?, 'live', 'public', NOW())
      `;
      const [insertResult]: any = await db.query(sqlInsert, [streamUserId, liveTitle, liveDesc, hlsPlayUrl]);
      currentLiveVideoId = insertResult.insertId;
      console.log(`[DATABASE] Live Stream terdaftar di MySQL dengan VideoID: ${currentLiveVideoId}`);

      io.emit('live-status', {
        isLive: true,
        videoId: currentLiveVideoId,
        streamKey,
        title: liveTitle
      });

      if (typeof (global as any).renderDashboard === 'function') (global as any).renderDashboard();
      else if (typeof (global as any).drawInterface === 'function') (global as any).drawInterface();
    } catch (err) {
      console.error('[LIVE SYSTEM ERROR] Gagal inisialisasi sesi live stream:', err);
    }
  });

  // 2. donePublish: Terpicu saat streamer menekan "Stop Streaming" di OBS
  nms.on('donePublish', (session: any) => {
    try {
      console.log(`[LIVE SYSTEM] Siaran langsung dihentikan oleh streamer.`);
      isStreamActive = false;
      (global as any).isStreamActive = false;
      io.emit('live-status', { isLive: false });

      // Guard (Fase 5.4): Jika dalam 15 detik doneRecord tidak mengonversi currentLiveVideoId, periksa apakah video masih berstatus 'live'
      const activeLiveId = currentLiveVideoId;
      setTimeout(async () => {
        if (activeLiveId && activeLiveId === currentLiveVideoId) {
          try {
            const [rows]: any = await db.query("SELECT id, status FROM Videos WHERE id = ?", [activeLiveId]);
            if (rows.length > 0 && rows[0].status === 'live') {
              console.log(`[LIVE SYSTEM] Live video #${activeLiveId} tidak memiliki rekaman aktif. Menandai status sebagai 'failed'.`);
              await db.query("UPDATE Videos SET status = 'failed' WHERE id = ?", [activeLiveId]);
              if (currentLiveVideoId === activeLiveId) currentLiveVideoId = null;
            }
          } catch { }
        }
      }, 15000);

      if (typeof (global as any).renderDashboard === 'function') (global as any).renderDashboard();
      else if (typeof (global as any).drawInterface === 'function') (global as any).drawInterface();
    } catch (err) {
      console.error('[LIVE SYSTEM ERROR] Error pada donePublish:', err);
    }
  });

  // 3. doneRecord: Terpicu ketika file rekaman selesai ditulis secara utuh oleh RecordServer
  nms.on('doneRecord', async (recordSession: any) => {
    try {
      const recordedFilePath = recordSession?.filePath;
      const streamName = recordSession?.streamName || currentStreamKey || 'live';
      console.log(`[LIVE AUTO-ARCHIVE] File rekaman selesai ditulis: ${recordedFilePath}`);

      // Validasi file rekaman: jika file tidak ada atau terlalu kecil (< 100 KB = siaran coba-coba singkat), batalkan
      if (!recordedFilePath || !fs.existsSync(recordedFilePath) || fs.statSync(recordedFilePath).size < 100 * 1024) {
        console.log(`[LIVE AUTO-ARCHIVE] File rekaman kosong atau terlalu singkat (< 100 KB). Mengabaikan encoding VOD.`);
        if (currentLiveVideoId) {
          await db.query("UPDATE Videos SET status = 'failed' WHERE id = ? AND status = 'live'", [currentLiveVideoId]).catch(() => { });
          currentLiveVideoId = null;
        }
        if (recordedFilePath && fs.existsSync(recordedFilePath)) {
          try { fs.unlinkSync(recordedFilePath); } catch (e) { }
        }
        return;
      }

      const targetVideoId = currentLiveVideoId;
      currentLiveVideoId = null;

      if (!targetVideoId) {
        console.warn(`[LIVE AUTO-ARCHIVE] Tidak ditemukan videoId aktif untuk file rekaman ${recordedFilePath}`);
        return;
      }

      // Ubah status ke 'processing' (seperti YouTube Live VOD)
      await db.query("UPDATE Videos SET status = 'processing' WHERE id = ?", [targetVideoId]);
      io.emit('video-progress-' + targetVideoId, { status: 'processing', progress: 0 });

      console.log(`[LIVE AUTO-ARCHIVE] Memasukkan Video ID ${targetVideoId} ke antrean FFmpeg Multi-Resolution Encoding...`);
      // Masukkan ke antrean transcoding FFmpeg GPU Fair-Share (isObfuscated = false karena file FLV asli)
      queueTranscodeJob({
        videoId: targetVideoId,
        userId: currentLiveConfig?.userId || 1,
        inputPath: recordedFilePath,
        originalFilename: `live_record_${streamName}.flv`,
        isObfuscated: false
      });
    } catch (err) {
      console.error('[LIVE AUTO-ARCHIVE ERROR] Gagal memproses rekaman siaran langsung:', err);
      if (currentLiveVideoId) {
        await db.query("UPDATE Videos SET status = 'failed' WHERE id = ?", [currentLiveVideoId]).catch(() => { });
        currentLiveVideoId = null;
      }
    }
  });

  // Jalankan Media Server di background
  nms.run();

  // --- PERSISTENT QUEUE RECOVERY ON BOOT (STAGE 1.7 & FASE 5.1) ---
  const recoverUnfinishedQueue = async () => {
    try {
      console.log('[RECOVERY] Memulai rekonsiliasi dan pemulihan antrean video...');
      const result = await reconcileQueueZombieRecords();
      if (result.reconciledCount > 0) {
        console.log(`[RECOVERY] Selesai: ${result.reconciledCount} task zombie dibersihkan saat boot.`);
      }
    } catch (err) {
      console.error('[RECOVERY ERROR] Gagal memulihkan antrean video dari database:', err);
    }
  };

  // Cek ketersediaan port untuk OmniHub (HTTP, Vite Frontend, & Socket.IO)
  const desiredAppPort = Number(process.env.APP_PORT) || Number(process.env.PORT) || 3000;
  currentAppPort = await findAvailablePort(desiredAppPort, 'OmniHub HTTP & Socket.IO');

  server.listen(currentAppPort, '0.0.0.0', async () => {
    // Daftarkan konteks ke System Control Center
    registerSystemControlContext({
      server,
      io,
      nms,
      activeTranscodingJobs,
      transcodeQueue,
      encodingProgressMap,
      getAppPort: () => currentAppPort,
      getRtmpPort: () => currentRtmpPort,
      getNmsHttpPort: () => currentNmsHttpPort,
      getServerStartedAt: () => SERVER_STARTED_AT,
      getGpuProfile: () => gpuProfile,
      getHasNVENC: () => hasNVENC,
      getLiveState: () => ({ isStreamActive, currentStreamKey, currentLiveVideoId }),
      runArchiveCleanup,
      reconcileQueueZombies: reconcileQueueZombieRecords,
      rootDir: __dirname,
      activeTimers: activeServerTimers,
    });

    // Mulai render UI Terminal
    initDashboard();
    console.log(`[SYSTEM] 🚀 Server OmniHub berhasil aktif di port: ${currentAppPort}`);
    if (currentAppPort !== desiredAppPort) {
      console.log(`[PORT ALERT] ⚠️ Port default (${desiredAppPort}) sedang digunakan service lain.`);
      console.log(`[PORT ALERT] 👉 OmniHub dialihkan dan dapat diakses di: http://localhost:${currentAppPort}`);
    } else {
      console.log(`[SYSTEM] 👉 Akses web: http://localhost:${currentAppPort}`);
    }
    console.log(`[SYSTEM] 📡 RTMP Stream Ingest: rtmp://localhost:${currentRtmpPort}/live`);
    console.log(`[SYSTEM] 🌐 NMS HTTP Stream: http://localhost:${currentNmsHttpPort}`);
    await recoverUnfinishedQueue();
  });
}

// --- ROBOT PEMBERSIH ARSIP OTOMATIS (14 DAYS RETENTION) ---
async function runArchiveCleanup() {
  try {
    const [expiredVideos]: any = await db.query('SELECT * FROM videos_deleted WHERE expires_at <= NOW()');

    if (expiredVideos.length > 0) {
      console.log(`[CLEANUP] Menemukan ${expiredVideos.length} video kedaluwarsa. Memulai pembersihan permanen...`);

      for (const video of expiredVideos) {
        // Hapus fisik folder YYYY/MM/DD/ID
        if (video.archive_path && fs.existsSync(video.archive_path)) {
          fs.rmSync(video.archive_path, { recursive: true, force: true });
        }
        // Hapus baris dari database
        await db.query('DELETE FROM videos_deleted WHERE archive_id = ?', [video.archive_id]);
      }
      console.log('[CLEANUP] Pembersihan permanen selesai.');
    }
  } catch (err) {
    console.error('[CLEANUP ERROR]:', err);
  }
}

// Jalankan pembersihan dan start server jika bukan dalam environment test
if (process.env.NODE_ENV !== 'test' && !process.argv.some(a => a.includes('test'))) {
  setTimeout(runArchiveCleanup, 5000); // Tunggu 5 detik setelah boot
  setInterval(runArchiveCleanup, 43200000);
  startServer();
}
