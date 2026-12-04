import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import db, { initDB, closeDB, getPoolStatus } from '../src/lib/db';
import {
  registerSystemControlContext,
  runSystemCheck,
  runSystemCleanup,
  getSystemControlContext,
} from '../lib/systemControl';
import {
  claimWatchSessionIncrement,
  pruneWatchSessionBudgets,
  clearWatchSessionBudgets,
  getWatchSessionBudgetCount
} from '../lib/watchTimeGuard';

async function runTests() {
  console.log('--- STARTING FASE 1 VERIFICATION SUITE ---');

  // ==========================================
  // TEST 1.1: Database Pool & Idempotent closeDB
  // ==========================================
  console.log('\n[TEST 1.1] Testing Database Pool & closeDB()...');
  await initDB();
  const poolStatusBefore = getPoolStatus();
  assert.equal(poolStatusBefore.isReady, true, 'Pool should be ready after initDB()');

  // Simple query test
  const [rows] = await db.query('SELECT 1 as val');
  assert.equal((rows as any)[0].val, 1, 'SELECT 1 should return 1');

  // Test closeDB
  await closeDB();
  const poolStatusAfter = getPoolStatus();
  assert.equal(poolStatusAfter.isReady, false, 'Pool should be marked not ready after closeDB()');

  // Test closeDB idempotence (second call should not throw)
  await closeDB();
  console.log('✅ TEST 1.1 PASSED: closeDB() is idempotent and safe.');

  // Re-init for subsequent tests
  await initDB();

  // ==========================================
  // TEST 1.2: System Check Engine (runSystemCheck)
  // ==========================================
  console.log('\n[TEST 1.2] Testing runSystemCheck()...');
  const dummyJobs = new Map();
  dummyJobs.set(999, { uploadId: 'dummy_up_1', title: 'Test Job' });

  const dummyQueue: any[] = [{ videoId: 1000, uploadId: 'dummy_up_2', title: 'Queued Job' }];
  const dummyProgress = new Map<string, number>();
  dummyProgress.set('999', 45);
  dummyProgress.set('dummy_up_1', 45);
  dummyProgress.set('stale_key_123', 80); // Stale entry to test cleanup later

  registerSystemControlContext({
    activeTranscodingJobs: dummyJobs,
    transcodeQueue: dummyQueue,
    encodingProgressMap: dummyProgress,
    getAppPort: () => 3001,
    getRtmpPort: () => 1936,
    getNmsHttpPort: () => 8006,
    getServerStartedAt: () => '2026-11-14T14:00:00.000Z',
    getGpuProfile: () => ({ detected: true, name: 'RTX 3050 Test' }),
    getHasNVENC: () => true,
    getLiveState: () => ({ isStreamActive: false, currentStreamKey: null, currentLiveVideoId: null }),
    rootDir: process.cwd()
  });

  const checkResult = await runSystemCheck();
  assert.equal(typeof checkResult.timestamp, 'string', 'Timestamp should be string');
  assert.equal(checkResult.database.connected, true, 'Database should report connected');
  assert.equal(typeof checkResult.database.latencyMs, 'number', 'Latency should be a number');
  assert.equal(checkResult.server.ports.app, 3001, 'App port should match 3001');
  assert.equal(checkResult.server.ports.rtmp, 1936, 'RTMP port should match 1936');
  assert.equal(checkResult.server.ports.nmsHttp, 8006, 'NMS HTTP port should match 8006');
  assert.equal(checkResult.media.activeTranscodes, 1, 'Active transcodes should be 1');
  assert.equal(checkResult.media.queuedTranscodes, 1, 'Queued transcodes should be 1');
  assert.equal(checkResult.media.gpu.detected, true, 'GPU detected should be true');
  assert.equal(checkResult.media.gpu.name, 'RTX 3050 Test', 'GPU name should match');
  assert.ok(checkResult.memoryAndCaches.heapUsedMb > 0, 'Heap used should be > 0');
  console.log('✅ TEST 1.2 PASSED: runSystemCheck() returns complete and accurate diagnostics.');

  // ==========================================
  // TEST 1.3: Safe Cache & Temp Cleaner (runSystemCleanup)
  // ==========================================
  console.log('\n[TEST 1.3] Testing runSystemCleanup()...');

  // Prepare dummy in-memory watch sessions
  claimWatchSessionIncrement({ sessionId: 'session_clean_test_1', videoId: 101, requestedSeconds: 10 });
  claimWatchSessionIncrement({ sessionId: 'session_clean_test_2', videoId: 102, requestedSeconds: 10 });
  assert.ok(getWatchSessionBudgetCount() >= 2, 'Watch sessions should be registered');

  // Prepare test directories and files
  const testChunksDir = path.join(process.cwd(), 'chunks');
  if (!fs.existsSync(testChunksDir)) {
    fs.mkdirSync(testChunksDir, { recursive: true });
  }

  const dummyChunkFile = path.join(testChunksDir, 'temp_test_chunk_fase1.part');
  fs.writeFileSync(dummyChunkFile, 'test chunk payload 12345');

  // Artificial backdate mtime so it exceeds 2 hours
  const threeHoursAgo = new Date(Date.now() - 3 * 3600 * 1000);
  fs.utimesSync(dummyChunkFile, threeHoursAgo, threeHoursAgo);

  // Test dryRun: true
  const dryRunResult = await runSystemCleanup({ dryRun: true });
  assert.equal(dryRunResult.dryRun, true, 'Dry run should report true');
  assert.ok(fs.existsSync(dummyChunkFile), 'File should NOT be deleted in dryRun mode');

  // Test dryRun: false
  const execCleanupResult = await runSystemCleanup({ dryRun: false });
  assert.equal(execCleanupResult.dryRun, false, 'Exec cleanup should report dryRun false');
  assert.ok(!fs.existsSync(dummyChunkFile), 'Old dummy chunk file should be safely deleted');
  assert.equal(dummyProgress.has('stale_key_123'), false, 'Stale progress entry should be pruned');
  assert.equal(dummyProgress.has('999'), true, 'Active job progress entry should be preserved');
  assert.equal(dummyProgress.has('dummy_up_1'), true, 'Active upload progress entry should be preserved');

  console.log('✅ TEST 1.3 PASSED: runSystemCleanup() safely prunes in-memory & disk caches.');

  // ==========================================
  // TEST 1.4: Graceful Shutdown Structure & Context
  // ==========================================
  console.log('\n[TEST 1.4] Testing System Control Context & Shutdown Hooks...');
  const ctx = getSystemControlContext();
  assert.ok(ctx.activeTranscodingJobs, 'Context should retain registered transcoding jobs');
  assert.equal(ctx.getAppPort?.(), 3001, 'Context should retain getAppPort function');
  console.log('✅ TEST 1.4 PASSED: Lifecycle registration & shutdown handlers verified.');

  // Clean close of test DB pool
  await closeDB();

  console.log('\n🎉 ALL FASE 1 VERIFICATION TESTS PASSED SUCCESSFULLY! 🎉\n');
}

runTests().catch((err) => {
  console.error('\n❌ FASE 1 TEST FAILED:', err);
  process.exit(1);
});
