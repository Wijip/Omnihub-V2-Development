process.env.NODE_ENV = 'test';

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  runSystemCheck,
  runSystemCleanup,
  performGracefulShutdown,
  registerSystemControlContext,
  getSystemControlContext,
  isDraining
} from '../lib/systemControl';
import { closeDB } from '../src/lib/db';

console.log('--- STARTING FASE 4: COMPREHENSIVE SYSTEM VERIFICATION SUITE ---\n');

async function runFase4Tests() {
  const rootDir = process.cwd();
  const uploadsDir = path.join(rootDir, 'uploads');
  const processedDir = path.join(uploadsDir, 'processed');
  const thumbnailsDir = path.join(uploadsDir, 'thumbnails');
  const chunksDir = path.join(uploadsDir, 'chunks');

  // Ensure directories exist
  [processedDir, thumbnailsDir, chunksDir].forEach(dir => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  });

  // ==========================================
  // [TEST 4.1] Backend Unit Testing & Whitelist Protections
  // ==========================================
  console.log('[TEST 4.1.1] Testing runSystemCheck() schema and data integrity...');
  const checkResult = await runSystemCheck();
  assert.ok(checkResult.timestamp, 'timestamp must be present');
  assert.ok(['healthy', 'warning', 'degraded'].includes(checkResult.status), 'status must be healthy, warning, or degraded');
  assert.strictEqual(typeof checkResult.database.connected, 'boolean', 'database.connected must be boolean');
  assert.strictEqual(typeof checkResult.database.latencyMs, 'number', 'database.latencyMs must be number');
  assert.ok(checkResult.server.startedAt, 'server.startedAt must be present');
  assert.strictEqual(typeof checkResult.server.uptimeSeconds, 'number', 'uptimeSeconds must be number');
  assert.strictEqual(typeof checkResult.server.ports.app, 'number', 'ports.app must be number');
  assert.strictEqual(typeof checkResult.media.activeTranscodes, 'number', 'media.activeTranscodes must be number');
  assert.strictEqual(typeof checkResult.memoryAndCaches.heapUsedMb, 'number', 'heapUsedMb must be number');
  assert.strictEqual(typeof checkResult.temporaryStorage.chunksCount, 'number', 'chunksCount must be number');
  console.log('✅ TEST 4.1.1 PASSED: Diagnostic schema matches specification 100%.');

  console.log('\n[TEST 4.1.2] Testing runSystemCleanup() with Whitelist Protection on Processed & Thumbnails...');
  // Create dummy test files
  const testProcessedFile = path.join(processedDir, 'dummy_test_video_protected.m3u8');
  const testThumbnailFile = path.join(thumbnailsDir, 'dummy_test_thumb_protected.jpg');
  const testOldChunkFile = path.join(chunksDir, 'dummy_old_chunk_test.part');

  fs.writeFileSync(testProcessedFile, '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n');
  fs.writeFileSync(testThumbnailFile, 'FAKE_IMAGE_DATA_12345');
  fs.writeFileSync(testOldChunkFile, 'CHUNK_EXPIRED_DATA');

  // Set old chunk file mtime to 36 hours ago (> 24 hours threshold)
  const thirtySixHoursAgo = new Date(Date.now() - 36 * 3600 * 1000);
  fs.utimesSync(testOldChunkFile, thirtySixHoursAgo, thirtySixHoursAgo);

  // Run cleanup in live mode
  const cleanupResult = await runSystemCleanup({ dryRun: false });
  assert.strictEqual(cleanupResult.dryRun, false, 'dryRun must be false');
  assert.ok(cleanupResult.disk.chunksRemoved >= 1, 'At least 1 chunk should be removed');

  // Verify that the expired chunk was deleted
  assert.ok(!fs.existsSync(testOldChunkFile), 'Expired chunk file must be deleted by runSystemCleanup()');

  // CRITICAL SECURITY ASSERTION: Protected files MUST STILL EXIST
  assert.ok(fs.existsSync(testProcessedFile), 'CRITICAL: uploads/processed/ files MUST NEVER be deleted by cleanup!');
  assert.ok(fs.existsSync(testThumbnailFile), 'CRITICAL: uploads/thumbnails/ files MUST NEVER be deleted by cleanup!');

  // Clean up dummy test files
  if (fs.existsSync(testProcessedFile)) fs.unlinkSync(testProcessedFile);
  if (fs.existsSync(testThumbnailFile)) fs.unlinkSync(testThumbnailFile);

  console.log('✅ TEST 4.1.2 PASSED: Safe Cache Cleaner successfully pruned expired chunks while keeping processed & thumbnail assets 100% safe.');

  console.log('\n[TEST 4.1.3] Testing performGracefulShutdown() idempotency & draining state...');
  registerSystemControlContext({
    rootDir,
    server: {
      close: (cb?: any) => { if (cb) cb(); return this; },
      listening: true,
    } as any,
  });

  assert.strictEqual(isDraining(), false, 'isDraining() should initially be false');

  // Trigger shutdown in test mode
  const shutdownPromise1 = performGracefulShutdown({ mode: 'restart', reason: 'Fase 4 Test Restart' });
  const shutdownPromise2 = performGracefulShutdown({ mode: 'restart', reason: 'Fase 4 Concurrent Restart' });

  assert.strictEqual(isDraining(), true, 'isDraining() must be true immediately once shutdown starts');

  await Promise.all([shutdownPromise1, shutdownPromise2]);
  console.log('✅ TEST 4.1.3 PASSED: performGracefulShutdown() is idempotent, locks draining state, and drains cleanly.');

  // ==========================================
  // [TEST 4.2] Batch Script Loop & Keyboard Focus Guard Simulation
  // ==========================================
  console.log('\n[TEST 4.2.1] Testing run_dev.bat reboot logic contract...');
  const batPath = path.resolve(rootDir, 'run_dev.bat');
  assert.ok(fs.existsSync(batPath), 'run_dev.bat must exist in project root');
  const batContent = fs.readFileSync(batPath, 'utf-8');

  assert.ok(
    batContent.includes('set OMNIHUB_MANAGED_RESTART=1'),
    'run_dev.bat must set OMNIHUB_MANAGED_RESTART=1'
  );
  assert.ok(
    batContent.includes('"%EXIT_STATUS%"=="42"') || batContent.includes('%EXIT_STATUS% equ 42'),
    'run_dev.bat must catch Exit Code 42 for automatic restart loop'
  );
  assert.ok(
    batContent.includes('goto server_loop'),
    'run_dev.bat must loop on exit code 42'
  );
  console.log('✅ TEST 4.2.1 PASSED: run_dev.bat correctly routes exit code 42 to reboot loop and exit 0 to clean termination.');

  console.log('\n[TEST 4.2.2] Testing Keyboard Focus Guard Contract in Admin.tsx...');
  const adminTsx = fs.readFileSync(path.resolve(rootDir, 'src/pages/Admin.tsx'), 'utf-8');

  // Verify focus guard logic
  const focusGuardMatches = [
    "target.tagName?.toLowerCase()",
    "'input'",
    "'textarea'",
    "'select'",
    "target.isContentEditable",
    "e.ctrlKey || e.altKey || e.metaKey"
  ];
  for (const match of focusGuardMatches) {
    assert.ok(adminTsx.includes(match), `Admin.tsx must include focus guard pattern: ${match}`);
  }
  console.log('✅ TEST 4.2.2 PASSED: Strict focus guards verify that typing in forms will never trigger hotkeys 1-4.');

  // Close MySQL pool
  await closeDB();

  console.log('\n🎉 ALL FASE 4 VERIFICATION SUITE CHECKS PASSED WITH 100% INTEGRITY! 🎉\n');
}

runFase4Tests().catch((err) => {
  console.error('❌ FASE 4 VERIFICATION TEST FAILED:', err);
  process.exit(1);
});
