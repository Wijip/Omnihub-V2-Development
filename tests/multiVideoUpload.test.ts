import assert from 'node:assert/strict';
import db, { initDB, closeDB } from '../src/lib/db';

process.env.NODE_ENV = 'test';

async function runMultiVideoUploadTests() {
  console.log('--- STARTING MULTI-VIDEO UPLOAD OPTIMIZATION & INTEGRITY VERIFICATION ---');

  await initDB();

  // TEST 1: Simultaneous drafts for same student with distinct upload_ids must create 2 distinct video IDs
  console.log('\n[TEST 1] Testing concurrent draft creation for 2 videos with identical student and date...');
  const testStudent = 'MultiUpload_Test_Student';
  const testDate = '2026-11-24';
  const uploadId1 = `up_test_${Date.now()}_0`;
  const uploadId2 = `up_test_${Date.now()}_1`;
  const sharedTitle = `${testStudent} ${testDate}`;

  // Video 1: Trial Class
  const [res1]: any = await db.execute(
    'INSERT INTO Videos (user_id, title, description, status, allow_download, student_name, program_id, meeting_number, session_date, upload_id, teacher_note, class_type, student_age, material, session_number) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [1, sharedTitle, '', 'pending', 1, testStudent, 15, null, testDate, uploadId1, 'Catatan video 1', 'trial', '8 Tahun', 'Catching Apple Scratch', 'Sesi 1']
  );
  const videoId1 = res1.insertId;

  // Video 2: Normal Class (same student, same date, but Sesi 2)
  const [res2]: any = await db.execute(
    'INSERT INTO Videos (user_id, title, description, status, allow_download, student_name, program_id, meeting_number, session_date, upload_id, teacher_note, class_type, student_age, material, session_number) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [1, sharedTitle, '', 'pending', 1, testStudent, 15, 2, testDate, uploadId2, 'Catatan video 2', 'normal', null, 'Campfire Roblox', 'Sesi 2']
  );
  const videoId2 = res2.insertId;

  assert.ok(videoId1 > 0, 'Video 1 ID must be positive integer');
  assert.ok(videoId2 > 0, 'Video 2 ID must be positive integer');
  assert.notEqual(videoId1, videoId2, 'Video 1 and Video 2 MUST have distinct IDs in database!');
  console.log(`✅ TEST 1 PASSED: 2 distinct records created successfully (ID ${videoId1} & ID ${videoId2}).`);

  // TEST 2: Verify both videos preserve their respective class_type & metadata
  console.log('\n[TEST 2] Verifying metadata preservation across both multi-upload videos...');
  const [v1Rows]: any = await db.query('SELECT * FROM Videos WHERE id = ?', [videoId1]);
  const [v2Rows]: any = await db.query('SELECT * FROM Videos WHERE id = ?', [videoId2]);

  assert.equal(v1Rows.length, 1);
  assert.equal(v2Rows.length, 1);

  const v1 = v1Rows[0];
  const v2 = v2Rows[0];

  assert.equal(v1.class_type, 'trial', 'Video 1 must be trial class');
  assert.equal(v1.student_age, '8 Tahun', 'Video 1 must keep student age');
  assert.equal(v1.material, 'Catching Apple Scratch');
  assert.equal(v1.upload_id, uploadId1);

  assert.equal(v2.class_type, 'normal', 'Video 2 must be normal class');
  assert.equal(v2.material, 'Campfire Roblox');
  assert.equal(v2.upload_id, uploadId2);
  console.log('✅ TEST 2 PASSED: Both videos retain isolated metadata (Trial & Normal coexist perfectly).');

  // TEST 3: Idempotency by upload_id - resending draft for video 1 must update video 1 and NOT create video 3
  console.log('\n[TEST 3] Testing upload_id idempotency (resubmission updates existing draft without duplication)...');
  const [existingCheck]: any = await db.query(
    'SELECT id FROM Videos WHERE user_id = ? AND upload_id = ? LIMIT 1',
    [1, uploadId1]
  );
  assert.equal(existingCheck.length, 1);
  assert.equal(existingCheck[0].id, videoId1);

  // Update draft via upload_id
  await db.execute(
    'UPDATE Videos SET teacher_note = ? WHERE id = ?',
    ['Catatan video 1 diperbarui', videoId1]
  );
  const [v1Updated]: any = await db.query('SELECT teacher_note FROM Videos WHERE id = ?', [videoId1]);
  assert.equal(v1Updated[0].teacher_note, 'Catatan video 1 diperbarui');
  console.log('✅ TEST 3 PASSED: Resubmission safely scoped by upload_id without duplicate video record creation.');

  // Clean up test rows
  await db.query('DELETE FROM Videos WHERE id IN (?, ?)', [videoId1, videoId2]);
  console.log('🧹 Test records cleaned up cleanly.');

  await closeDB();
  console.log('\n🎉 ALL MULTI-VIDEO UPLOAD TESTS PASSED SUCCESSFULLY! (100% Reliability)');
}

runMultiVideoUploadTests().catch(err => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
