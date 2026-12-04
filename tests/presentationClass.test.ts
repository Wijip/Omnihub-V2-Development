import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import db, { initDB, closeDB } from '../src/lib/db';
import { generateAutoVideoTitle, getPresentationTemplate } from '../src/pages/Upload';

const JWT_SECRET = process.env.JWT_SECRET || 'OmniHub_Super_Secret_Key_2026_!@#_Permanent_Lock';

async function runTests() {
  console.log('--- TEST 1: Frontend Helper generateAutoVideoTitle for Presentasi ---');
  const sessionDate = '2026-11-24';
  const titlePresentasi = generateAutoVideoTitle('Albi', sessionDate, 'Sesi 1', 'presentasi');
  console.log('Result titlePresentasi:', titlePresentasi);
  assert.strictEqual(titlePresentasi, 'Presentasi Albi 24 November 2026');

  const titleNoDate = generateAutoVideoTitle('Albi', undefined, undefined, 'presentasi');
  console.log('Result titleNoDate:', titleNoDate);
  assert(titleNoDate.startsWith('Presentasi Albi'));

  const titleNormal = generateAutoVideoTitle('Albi', sessionDate, '2', 'normal');
  console.log('Result titleNormal:', titleNormal);
  assert.strictEqual(titleNormal, 'Albi Sesi 2 24 November 2026');
  console.log('✅ TEST 1 PASSED: generateAutoVideoTitle formats titles correctly.');

  console.log('\n--- TEST 2: Frontend Helper getPresentationTemplate ---');
  const template = getPresentationTemplate('Albi', 'Game Programming Beginner', sessionDate);
  console.log('Result template:\n' + template);
  assert.ok(template.includes('*PRESENTASI PROJECT*'));
  assert.ok(template.includes('Tanggal: 24 November 2026'));
  assert.ok(template.includes('Nama: Albi'));
  assert.ok(template.includes('Program: Game Programming Beginner'));
  assert.ok(template.includes('Video dokumentasi presentasi hasil karya dan project siswa di Koding Akademi.'));
  console.log('✅ TEST 2 PASSED: getPresentationTemplate generates expected presentation format.');

  console.log('\n--- TEST 3: Backend API /api/videos/draft with Presentasi (Live HTTP API) ---');
  await initDB();

  // Find or use user ID 1
  const [users]: any = await db.query('SELECT id, email, role FROM Users LIMIT 1');
  const testUser = users && users.length > 0 ? users[0] : { id: 1, email: 'admin@omnihub.com', role: 'admin' };
  const token = jwt.sign({ id: testUser.id, email: testUser.email, role: testUser.role }, JWT_SECRET);

  const testUploadId = `test_pres_${Date.now()}`;
  const draftRes = await fetch('http://localhost:3000/api/videos/draft', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      title: '', // Empty: server must auto-generate "Presentasi Jessica 24 November 2026"
      description: '', // Empty: server must auto-generate presentation template
      student_name: 'Jessica',
      session_date: '2026-11-24',
      class_type: 'presentasi',
      uploadId: testUploadId
    })
  });

  assert.ok(draftRes.ok, `Draft creation failed with status ${draftRes.status}`);
  const draftJson: any = await draftRes.json();
  console.log('Draft created successfully:', draftJson);
  assert.ok(draftJson.id, 'Draft id must be returned');

  // Verify created video in database
  const [videoRows]: any = await db.query('SELECT * FROM Videos WHERE id = ?', [draftJson.id]);
  assert.strictEqual(videoRows.length, 1);
  const videoData = videoRows[0];
  console.log('Verified database record for Presentasi:', {
    id: videoData.id,
    title: videoData.title,
    class_type: videoData.class_type,
    meeting_number: videoData.meeting_number,
    description: videoData.description
  });

  assert.strictEqual(videoData.class_type, 'presentasi', 'class_type in DB must be presentasi');
  assert.strictEqual(videoData.title, 'Presentasi Jessica 24 November 2026', 'Auto-generated title must follow "Presentasi Nama Tanggal Bulan Tahun"');
  assert.strictEqual(videoData.meeting_number, null, 'meeting_number must be null for presentasi');
  assert.ok(videoData.description.includes('*PRESENTASI PROJECT*'), 'Description must contain *PRESENTASI PROJECT* template');
  assert.ok(videoData.description.includes('Nama: Jessica'), 'Description must contain Nama: Jessica');

  console.log('✅ TEST 3 PASSED: Backend /api/videos/draft creates and persists Presentasi video correctly.');

  // Clean up test video
  await db.execute('DELETE FROM Videos WHERE id = ?', [draftJson.id]).catch(() => {});
  await closeDB();

  console.log('\n========================================');
  console.log('ALL TESTS PASSED SUCCESSFULLY! ✅');
  console.log('========================================');
}

runTests().catch((err) => {
  console.error('TEST FAILED ❌:', err);
  process.exit(1);
});
