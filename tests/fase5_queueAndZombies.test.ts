import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import db, { initDB, closeDB } from '../src/lib/db';
import {
  reconcileQueueZombieRecords,
  checkQueueWatchdog,
  activeTranscodingJobs,
  transcodeQueue,
  encodingProgressMap,
} from '../server';
import {
  registerSystemControlContext,
  runSystemCleanup,
} from '../lib/systemControl';

process.env.NODE_ENV = 'test';

async function runFase5Tests() {
  console.log('--- STARTING FASE 5 VERIFICATION SUITE: QUEUE & ZOMBIES ---');

  await initDB();

  // =========================================================================
  // TEST 5.1: Reconcile Live Stream Zombie Record (Specifically Video 307)
  // =========================================================================
  console.log('\n[TEST 5.1] Testing reconcileQueueZombieRecords() on orphan Live Stream (Video 307)...');

  // Verify Video 307 exists in DB
  const [v307Rows]: any = await db.query('SELECT id, title, status, url FROM Videos WHERE id = 307');
  if (v307Rows.length > 0) {
    console.log(`Initial Video 307 status: ${v307Rows[0].status}`);
  }

  // Execute reconciliation
  const result1 = await reconcileQueueZombieRecords();
  console.log(`Reconcile result: ${result1.reconciledCount} jobs reconciled.`);
  result1.details.forEach(d => console.log(` - ${d}`));

  assert.equal(result1.success, true, 'Reconciliation should succeed');

  // Verify Video 307 is now 'failed' (no longer stuck at 'processing')
  const [v307After]: any = await db.query('SELECT id, title, status FROM Videos WHERE id = 307');
  if (v307After.length > 0) {
    assert.equal(
      v307After[0].status,
      'failed',
      'Video 307 (zombie live stream without recording) must transition to failed'
    );
    console.log('✅ Video 307 successfully reconciled from processing -> failed.');
  }

  // Test idempotency: running again should reconcile 0 records
  const result2 = await reconcileQueueZombieRecords();
  assert.equal(result2.reconciledCount, 0, 'Second run should find 0 zombies');
  console.log('✅ TEST 5.1 PASSED: Live Stream zombie reconciled and idempotent.');

  // =========================================================================
  // TEST 5.2: Reconcile Soft-Deleted Zombie Video
  // =========================================================================
  console.log('\n[TEST 5.2] Testing reconcile on soft-deleted video...');
  const testDelTitle = `_Test_Deleted_Zombie_${Date.now()}`;
  const [delInsertResult]: any = await db.query(
    "INSERT INTO Videos (user_id, title, status, url, created_at, deleted_at) VALUES (1, ?, 'processing', '/uploads/test_del.mp4', NOW() - INTERVAL 1 HOUR, NOW())",
    [testDelTitle]
  );
  const delVidId = delInsertResult.insertId;

  const resultDel = await reconcileQueueZombieRecords();
  assert.ok(resultDel.reconciledCount >= 1, 'Should reconcile soft-deleted video');

  const [delCheck]: any = await db.query('SELECT status FROM Videos WHERE id = ?', [delVidId]);
  assert.equal(delCheck[0].status, 'failed', 'Soft-deleted video should be marked failed');

  // Clean up test record
  await db.query('DELETE FROM Videos WHERE id = ?', [delVidId]);
  console.log('✅ TEST 5.2 PASSED: Soft-deleted video reconciled to failed.');

  // =========================================================================
  // TEST 5.3: Reconcile Missing Source File VOD Video
  // =========================================================================
  console.log('\n[TEST 5.3] Testing reconcile on VOD with missing source file...');
  const testMissingTitle = `_Test_Missing_VOD_${Date.now()}`;
  const [missingInsertResult]: any = await db.query(
    "INSERT INTO Videos (user_id, title, status, url, created_at) VALUES (1, ?, 'waiting', '/uploads/nonexistent_file_999999.mp4', NOW() - INTERVAL 2 HOUR)",
    [testMissingTitle]
  );
  const missingVidId = missingInsertResult.insertId;

  const resultMissing = await reconcileQueueZombieRecords();
  assert.ok(resultMissing.reconciledCount >= 1, 'Should reconcile missing source file video');

  const [missingCheck]: any = await db.query('SELECT status FROM Videos WHERE id = ?', [missingVidId]);
  assert.equal(missingCheck[0].status, 'failed', 'Missing source video should be marked failed');

  // Clean up test record
  await db.query('DELETE FROM Videos WHERE id = ?', [missingVidId]);
  console.log('✅ TEST 5.3 PASSED: Missing VOD source reconciled to failed.');

  // =========================================================================
  // TEST 5.4: Queue Watchdog (Stalled Job Detection & Termination)
  // =========================================================================
  console.log('\n[TEST 5.4] Testing checkQueueWatchdog() timeout and process termination...');
  const testWatchdogVidId = 888888;
  let killSignalSent = '';

  // Insert test row into Videos so watchdog db query succeeds
  await db.query(
    "INSERT INTO Videos (id, user_id, title, status, created_at) VALUES (?, 1, 'Watchdog Stalled Job', 'processing', NOW()) ON DUPLICATE KEY UPDATE status = 'processing'",
    [testWatchdogVidId]
  );

  const mockFfmpeg: any = {
    kill: (signal: string) => {
      killSignalSent = signal;
    }
  };

  // Set up stalled job in memory (> 5 minutes without progress)
  const sixMinutesAgo = Date.now() - (6 * 60 * 1000);
  activeTranscodingJobs.set(testWatchdogVidId, {
    videoId: testWatchdogVidId,
    userId: 1,
    inputPath: '/dummy/path.mp4',
    originalFilename: 'watchdog_test.mp4',
    startedAt: sixMinutesAgo,
    lastProgressAt: sixMinutesAgo,
    progress: 25,
    ffmpegCommand: mockFfmpeg
  });

  // Run watchdog
  checkQueueWatchdog();

  // Verify kill signal was sent
  assert.equal(killSignalSent, 'SIGKILL', 'Watchdog must kill stalled ffmpeg process with SIGKILL');
  // Verify job was removed from active memory
  assert.equal(activeTranscodingJobs.has(testWatchdogVidId), false, 'Stalled job must be deleted from memory map');

  // Allow asynchronous DB update to complete
  await new Promise(r => setTimeout(r, 200));

  const [watchdogDbCheck]: any = await db.query('SELECT status FROM Videos WHERE id = ?', [testWatchdogVidId]);
  assert.equal(watchdogDbCheck[0].status, 'failed', 'Watchdog must update DB status to failed');

  // Clean up
  await db.query('DELETE FROM Videos WHERE id = ?', [testWatchdogVidId]);
  console.log('✅ TEST 5.4 PASSED: checkQueueWatchdog() correctly kills stalled jobs.');

  // =========================================================================
  // TEST 5.5: System Cleanup Integration with Queue Reconciliation
  // =========================================================================
  console.log('\n[TEST 5.5] Testing runSystemCleanup() with registered reconcileQueueZombies...');
  registerSystemControlContext({
    reconcileQueueZombies: reconcileQueueZombieRecords,
    activeTranscodingJobs,
    transcodeQueue,
    encodingProgressMap,
  });

  const cleanupRes = await runSystemCleanup({ dryRun: false });
  assert.ok(cleanupRes.queue !== undefined, 'CleanupResult should include queue metrics');
  assert.equal(typeof cleanupRes.queue?.queueZombiesReconciled, 'number', 'queueZombiesReconciled must be a number');
  console.log(`System Cleanup queue reconciliation reported: ${cleanupRes.queue?.queueZombiesReconciled} zombies cleaned.`);
  console.log('✅ TEST 5.5 PASSED: System cleanup successfully reconciles queue.');

  await closeDB();
  console.log('\n🎉 ALL FASE 5 TESTS PASSED SUCCESSFULLY! (100% Verified)');
  process.exit(0);
}

runFase5Tests().catch(err => {
  console.error('\n❌ FASE 5 TEST FAILED:', err);
  process.exit(1);
});
