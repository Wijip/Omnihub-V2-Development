import db, { getPoolStatus } from '../src/lib/db';

export const DATABASE_HEALTH_CACHE_TTL_MS = 45_000;

export interface DatabaseTableStat {
  name: string;
  totalBytes: number;
  dataBytes: number;
  indexBytes: number;
  estimatedRows: number;
}

export interface DatabaseHealthReport {
  connected: boolean;
  latencyMs: number | null;
  engineVersion: string | null;
  schemaName: string;
  pool: {
    isReady: boolean;
    hasPool: boolean;
    connectionLimit: number;
  };
  size: {
    totalBytes: number;
    dataBytes: number;
    indexBytes: number;
    tableCount: number;
  };
  topTables: DatabaseTableStat[];
  checkedAt: string;
  cached: boolean;
  cacheTtlSeconds: number;
  error?: string;
}

let cachedHealth: { report: DatabaseHealthReport; expiresAt: number } | null = null;

export function clearDatabaseHealthCache(): void {
  cachedHealth = null;
}

/**
 * Sanitasi pesan error database agar tidak pernah membocorkan kredensial (.env / host / user / password).
 */
export function sanitizeDbError(err: any): string {
  const raw = String(err?.message || err || 'Database connection unavailable');
  return raw
    .replace(/mysql:\/\/[^\s]+/gi, 'mysql://[REDACTED]')
    .replace(/(password|pwd|pass|user|host)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .slice(0, 180);
}

export function formatDbBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export interface DatabaseHealthDeps {
  queryFn?: (sql: string, params?: any[]) => Promise<any>;
  poolStatusFn?: () => { isReady: boolean; hasPool: boolean; connectionLimit: number; databaseName: string };
}

export async function getDatabaseHealth(
  options: { forceRefresh?: boolean } = {},
  deps: DatabaseHealthDeps = {}
): Promise<DatabaseHealthReport> {
  const now = Date.now();
  if (!options.forceRefresh && cachedHealth && now < cachedHealth.expiresAt) {
    return {
      ...cachedHealth.report,
      cached: true,
    };
  }

  const queryFn = deps.queryFn || ((sql: string, params: any[] = []) => db.query(sql, params));
  const poolInfo = (deps.poolStatusFn || getPoolStatus)();
  const defaultSchema = poolInfo.databaseName || 'omnihub_reporting';
  const checkedAt = new Date().toISOString();

  const t0 = Date.now();
  try {
    // 1. Ping koneksi & ukur latensi
    await queryFn('SELECT 1');
    const latencyMs = Math.max(0, Date.now() - t0);

    // 2. Ambil versi engine & nama schema aktif (tanpa kredensial)
    let engineVersion: string | null = null;
    let schemaName = defaultSchema;
    try {
      const [metaRows]: any = await queryFn('SELECT VERSION() AS version, DATABASE() AS schemaName');
      if (metaRows && metaRows[0]) {
        engineVersion = metaRows[0].version ? String(metaRows[0].version) : null;
        if (metaRows[0].schemaName) schemaName = String(metaRows[0].schemaName);
      }
    } catch {
      /* fallback ke defaultSchema */
    }

    // 3. Hitung ukuran seluruh tabel dari information_schema.TABLES
    const [tableRows]: any = await queryFn(
      `SELECT 
        TABLE_NAME AS tableName,
        COALESCE(DATA_LENGTH, 0) AS dataLength,
        COALESCE(INDEX_LENGTH, 0) AS indexLength,
        COALESCE(TABLE_ROWS, 0) AS tableRows
      FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ?
      ORDER BY (COALESCE(DATA_LENGTH, 0) + COALESCE(INDEX_LENGTH, 0)) DESC`,
      [schemaName]
    );

    let dataBytes = 0;
    let indexBytes = 0;
    const allTables: DatabaseTableStat[] = [];

    if (Array.isArray(tableRows)) {
      for (const row of tableRows) {
        const dLen = Number(row.dataLength ?? row.DATA_LENGTH ?? 0) || 0;
        const iLen = Number(row.indexLength ?? row.INDEX_LENGTH ?? 0) || 0;
        const tRows = Number(row.tableRows ?? row.TABLE_ROWS ?? 0) || 0;
        const tName = String(row.tableName ?? row.TABLE_NAME ?? 'unknown');
        dataBytes += dLen;
        indexBytes += iLen;
        allTables.push({
          name: tName,
          dataBytes: dLen,
          indexBytes: iLen,
          totalBytes: dLen + iLen,
          estimatedRows: tRows,
        });
      }
    }

    const report: DatabaseHealthReport = {
      connected: true,
      latencyMs,
      engineVersion,
      schemaName,
      pool: {
        isReady: poolInfo.isReady,
        hasPool: poolInfo.hasPool,
        connectionLimit: poolInfo.connectionLimit,
      },
      size: {
        totalBytes: dataBytes + indexBytes,
        dataBytes,
        indexBytes,
        tableCount: allTables.length,
      },
      topTables: allTables.slice(0, 5),
      checkedAt,
      cached: false,
      cacheTtlSeconds: Math.round(DATABASE_HEALTH_CACHE_TTL_MS / 1000),
    };

    cachedHealth = {
      report,
      expiresAt: Date.now() + DATABASE_HEALTH_CACHE_TTL_MS,
    };

    return report;
  } catch (err: any) {
    const offlineReport: DatabaseHealthReport = {
      connected: false,
      latencyMs: null,
      engineVersion: null,
      schemaName: defaultSchema,
      pool: {
        isReady: false,
        hasPool: poolInfo.hasPool,
        connectionLimit: poolInfo.connectionLimit,
      },
      size: {
        totalBytes: 0,
        dataBytes: 0,
        indexBytes: 0,
        tableCount: 0,
      },
      topTables: [],
      checkedAt,
      cached: false,
      cacheTtlSeconds: Math.round(DATABASE_HEALTH_CACHE_TTL_MS / 1000),
      error: sanitizeDbError(err),
    };

    cachedHealth = {
      report: offlineReport,
      expiresAt: Date.now() + DATABASE_HEALTH_CACHE_TTL_MS,
    };

    return offlineReport;
  }
}
