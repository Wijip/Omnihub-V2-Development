import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {
  getDatabaseHealth,
  clearDatabaseHealthCache,
  sanitizeDbError,
  formatDbBytes,
  DATABASE_HEALTH_CACHE_TTL_MS,
} from '../lib/databaseHealth';

const JWT_SECRET = process.env.JWT_SECRET || 'OmniHub_Super_Secret_Key_2026_!@#_Permanent_Lock';

async function runFase7Tests() {
  console.log('--- STARTING FASE 7: DATABASE HEALTH & STORAGE TELEMETRY VERIFICATION ---');

  // TEST 1: Cache TTL (45s) vs forceRefresh + Size Calculation
  console.log('\n[TEST 1] Testing DB telemetry size calculation, 45s cache TTL, and forceRefresh...');
  clearDatabaseHealthCache();
  assert.equal(DATABASE_HEALTH_CACHE_TTL_MS, 45_000);

  let queryCalls = 0;
  const mockQuery = async (sql: string) => {
    queryCalls++;
    if (sql.includes('SELECT 1')) return [[{ 1: 1 }]];
    if (sql.includes('SELECT VERSION()')) return [[{ version: '8.0.36', schemaName: 'omnihub_reporting' }]];
    if (sql.includes('information_schema.TABLES')) {
      return [[
        { tableName: 'Videos', dataLength: 2048000, indexLength: 512000, tableRows: 120 },
        { tableName: 'SystemLogs', dataLength: 1024000, indexLength: 256000, tableRows: 500 },
        { tableName: 'Users', dataLength: 65536, indexLength: 32768, tableRows: 15 },
      ]];
    }
    return [[]];
  };
  const mockPool = () => ({ isReady: true, hasPool: true, connectionLimit: 50, databaseName: 'omnihub_reporting' });

  const first = await getDatabaseHealth({}, { queryFn: mockQuery, poolStatusFn: mockPool });
  assert.equal(first.connected, true);
  assert.equal(first.cached, false);
  assert.equal(first.engineVersion, '8.0.36');
  assert.equal(first.schemaName, 'omnihub_reporting');
  assert.equal(first.size.dataBytes, 2048000 + 1024000 + 65536);
  assert.equal(first.size.indexBytes, 512000 + 256000 + 32768);
  assert.equal(first.size.totalBytes, first.size.dataBytes + first.size.indexBytes);
  assert.equal(first.size.tableCount, 3);
  assert.equal(first.topTables[0].name, 'Videos');

  const callsAfterFirst = queryCalls;
  const second = await getDatabaseHealth({}, { queryFn: mockQuery, poolStatusFn: mockPool });
  assert.equal(second.cached, true, 'Second call within 45s must hit cache');
  assert.equal(queryCalls, callsAfterFirst, 'Cached call must not hit DB');

  const forced = await getDatabaseHealth({ forceRefresh: true }, { queryFn: mockQuery, poolStatusFn: mockPool });
  assert.equal(forced.cached, false, 'forceRefresh must bypass cache');
  assert.ok(queryCalls > callsAfterFirst, 'forceRefresh must re-query DB');
  console.log('✅ TEST 1 PASSED: Size calculation, 45s cache TTL, and forceRefresh verified.');

  // TEST 2: Offline simulation & zero credential leakage
  console.log('\n[TEST 2] Testing offline DB graceful degradation & credential sanitization...');
  clearDatabaseHealthCache();
  const leakedErr = 'Connection failed for mysql://root:SuperSecretPwd123@10.0.0.5:3306/omnihub_reporting password=SuperSecretPwd123';
  const sanitized = sanitizeDbError(new Error(leakedErr));
  assert.ok(!sanitized.includes('SuperSecretPwd123'), 'Sanitized error must never expose password');
  assert.ok(!sanitized.includes('10.0.0.5'), 'Sanitized error must redact connection URI');

  const offline = await getDatabaseHealth(
    { forceRefresh: true },
    {
      queryFn: async () => {
        throw new Error(leakedErr);
      },
      poolStatusFn: () => ({ isReady: false, hasPool: false, connectionLimit: 50, databaseName: 'omnihub_reporting' }),
    }
  );
  assert.equal(offline.connected, false);
  assert.equal(offline.latencyMs, null);
  assert.equal(offline.size.totalBytes, 0);
  assert.equal((offline as any).host, undefined);
  assert.equal((offline as any).user, undefined);
  assert.equal((offline as any).password, undefined);
  assert.ok(offline.error && !offline.error.includes('SuperSecretPwd123'));
  assert.equal(formatDbBytes(1536), '1.5 KB');
  console.log('✅ TEST 2 PASSED: Offline fallback returns safe Disconnected state with zero credential leakage.');

  // TEST 3: Live HTTP Endpoint Verification (port 3000)
  console.log('\n[TEST 3] Testing live /api/admin/database-health & /api/admin/stats...');
  const unauth = await fetch('http://localhost:3000/api/admin/database-health');
  assert.equal(unauth.status, 401, 'Unauthenticated request must return 401');

  const userToken = jwt.sign({ id: 999, email: 'user@omnihub.com', role: 'user' }, JWT_SECRET);
  const nonAdmin = await fetch('http://localhost:3000/api/admin/database-health', {
    headers: { Authorization: `Bearer ${userToken}` },
  });
  assert.equal(nonAdmin.status, 403, 'Non-admin request must return 403');

  const adminToken = jwt.sign({ id: 1, email: 'admin@omnihub.com', role: 'admin' }, JWT_SECRET);
  const liveHealthRes = await fetch('http://localhost:3000/api/admin/database-health?refresh=1', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(liveHealthRes.status, 200);
  const liveHealth: any = await liveHealthRes.json();
  assert.equal(liveHealth.connected, true);
  assert.equal(liveHealth.cached, false);
  assert.ok(typeof liveHealth.latencyMs === 'number');
  assert.ok(liveHealth.size.tableCount > 0);
  assert.equal(liveHealth.host, undefined);
  assert.equal(liveHealth.password, undefined);

  const cachedHealthRes = await fetch('http://localhost:3000/api/admin/database-health', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const cachedHealth: any = await cachedHealthRes.json();
  assert.equal(cachedHealth.cached, true);

  const statsRes = await fetch('http://localhost:3000/api/admin/stats', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(statsRes.status, 200);
  const statsJson: any = await statsRes.json();
  assert.ok(statsJson.storageUsedGB && statsJson.storageUsedGB !== '12.4 GB', 'storageUsedGB must no longer be hardcoded 12.4 GB');
  assert.equal(statsJson.databaseConnected, true);

  console.log('✅ TEST 3 PASSED: Live endpoints verified (401/403/200, ?refresh=1, cache, real DB size).');
  console.log('\n🎉 ALL FASE 7 TESTS PASSED SUCCESSFULLY!');
}

runFase7Tests().catch((err) => {
  console.error('❌ FASE 7 TEST FAILED:', err);
  process.exit(1);
});
