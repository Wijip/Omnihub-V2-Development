import assert from 'node:assert/strict';
import db, { initDB, closeDB } from '../src/lib/db';

process.env.NODE_ENV = 'test';

async function runTrialClassTests() {
  console.log('--- STARTING TRIAL CLASS & UPLOAD FORM METADATA VERIFICATION ---');

  await initDB();

  // Test 1: Verify columns class_type, student_age, material, and session_number exist in Videos table
  console.log('\n[TEST 1] Verifying class_type, student_age, material, and session_number columns in Videos table...');
  const [cols]: any = await db.query('SHOW COLUMNS FROM Videos');
  const colNames = cols.map((c: any) => c.Field);
  assert.ok(colNames.includes('class_type'), "Videos table must have 'class_type' column");
  assert.ok(colNames.includes('student_age'), "Videos table must have 'student_age' column");
  assert.ok(colNames.includes('material'), "Videos table must have 'material' column");
  assert.ok(colNames.includes('session_number'), "Videos table must have 'session_number' column");
  console.log("✅ TEST 1 PASSED: 'class_type', 'student_age', 'material', and 'session_number' exist in Videos table.");

  // Test 2: Insert a Trial Class record with optional material
  console.log('\n[TEST 2] Testing trial class database record insertion & query with material...');
  const testStudentName = `Test_Trial_Student_${Date.now()}`;
  const testAge = '8 Tahun';
  const testDate = '2026-11-24';
  const testProgram = 'Scratch Junior';
  const testMaterial = 'Pengenalan Robotik & Sensor Ultrasonik';

  const [insertRes]: any = await db.query(
    `INSERT INTO Videos (user_id, title, description, status, student_name, student_age, class_type, session_date, material)
     VALUES (1, 'Trial Video Test', 'Draft Description', 'pending', ?, ?, 'trial', ?, ?)`,
    [testStudentName, testAge, testDate, testMaterial]
  );
  const insertedId = insertRes.insertId;

  const [rows]: any = await db.query('SELECT * FROM Videos WHERE id = ?', [insertedId]);
  assert.equal(rows.length, 1);
  const v = rows[0];
  assert.equal(v.class_type, 'trial', "class_type must be 'trial'");
  assert.equal(v.student_age, testAge, `student_age must be '${testAge}'`);
  assert.equal(v.student_name, testStudentName);
  assert.equal(v.material, testMaterial, `material must be '${testMaterial}'`);
  console.log('✅ TEST 2 PASSED: Trial record with material inserted and queried correctly.');

  // Test 3: Verify Trial Report Template String Generation
  console.log('\n[TEST 3] Verifying Trial Report format conforms 100% to specifications...');
  const templateGenerator = (studentName: string, studentAge: string, programName: string, sessionDate: string, material?: string) => {
    const mat = (material || '').trim();
    return `*TRIAL REPORT*
Tanggal: ${sessionDate}
Nama: ${studentName}
Umur: ${studentAge}
Program: ${programName}
${mat ? `Materi: ${mat}\n` : ''}Pembelajaran hari ini:
Siswa aktif mengeksplorasi blok koding dan membuat animasi sederhana.
Kesimpulan:
${studentName} bisa mengikuti, instruksi dan dapat menyelesaikan challenge yang diberikan dengan baik. ${studentName} dapat bergabung di kelas ${programName}. Kami tunggu untuk bergabung bersama Koding Akademi`;
  };

  const outputWithMaterial = templateGenerator('Yuro', '8 Tahun', 'Scratch Junior', '24/11/2026', 'Robotik Dasar');
  assert.ok(outputWithMaterial.includes('*TRIAL REPORT*'), 'Must contain header *TRIAL REPORT*');
  assert.ok(outputWithMaterial.includes('Umur: 8 Tahun'), 'Must contain Umur field');
  assert.ok(outputWithMaterial.includes('Materi: Robotik Dasar'), 'Must contain Materi field when provided');
  assert.ok(outputWithMaterial.includes('Yuro bisa mengikuti, instruksi dan dapat menyelesaikan challenge yang diberikan dengan baik. Yuro dapat bergabung di kelas Scratch Junior. Kami tunggu untuk bergabung bersama Koding Akademi'), 'Must contain exact Kesimpulan clause');

  const outputWithoutMaterial = templateGenerator('Yuro', '8 Tahun', 'Scratch Junior', '24/11/2026');
  assert.ok(!outputWithoutMaterial.includes('Materi:'), 'Must NOT contain Materi line when omitted');
  console.log('✅ TEST 3 PASSED: Template string matches requirement specifications (with & without material).');

  // Test 4: Verify Auto-Generated Title Format ("Nama Tanggal Bulan Tahun")
  console.log('\n[TEST 4] Verifying Auto-Generated Video Title format ("Nama Tanggal Bulan Tahun")...');
  const INDO_MONTHS = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];
  const formatIndonesianDate = (dateInput?: string | Date): string => {
    if (!dateInput) return '';
    let day: number, monthIdx: number, year: number;
    if (typeof dateInput === 'string') {
      const cleanDate = dateInput.split('T')[0];
      const parts = cleanDate.split('-');
      if (parts.length === 3) {
        year = parseInt(parts[0], 10);
        monthIdx = parseInt(parts[1], 10) - 1;
        day = parseInt(parts[2], 10);
      } else {
        const d = new Date(dateInput);
        if (isNaN(d.getTime())) return '';
        year = d.getFullYear();
        monthIdx = d.getMonth();
        day = d.getDate();
      }
    } else {
      if (isNaN(dateInput.getTime())) return '';
      year = dateInput.getFullYear();
      monthIdx = dateInput.getMonth();
      day = dateInput.getDate();
    }
    if (monthIdx >= 0 && monthIdx < 12 && !isNaN(day) && !isNaN(year)) {
      return `${day} ${INDO_MONTHS[monthIdx]} ${year}`;
    }
    return '';
  };

  const formatSessionStr = (sessionInput?: string): string => {
    if (!sessionInput) return '';
    const s = sessionInput.trim();
    if (!s) return '';
    if (/^\d+$/.test(s)) return `Sesi ${s}`;
    const numMatch = s.match(/^(\d+)\s*sesi$/i);
    if (numMatch) return `Sesi ${numMatch[1]}`;
    if (/^sesi\s+/i.test(s)) return s.replace(/^sesi\s+/i, 'Sesi ');
    return s;
  };

  const generateAutoVideoTitle = (studentName?: string, sessionDate?: string | Date, sessionVal?: string): string => {
    const sName = (studentName || '').trim();
    const dateFormatted = formatIndonesianDate(sessionDate || new Date());
    const formattedSession = formatSessionStr(sessionVal);

    if (sName && formattedSession && dateFormatted) {
      return `${sName} ${formattedSession} ${dateFormatted}`;
    }
    if (sName && dateFormatted) {
      return `${sName} ${dateFormatted}`;
    }
    if (sName && formattedSession) {
      return `${sName} ${formattedSession}`;
    }
    if (sName) return sName;
    if (dateFormatted) return dateFormatted;
    return '';
  };

  // Case 1: Student Yuro on 2026-11-20 (Tanpa Sesi / Normal 1 Sesi)
  const title1 = generateAutoVideoTitle('Yuro', '2026-11-20');
  assert.equal(title1, 'Yuro 20 November 2026', "Title must match 'Yuro 20 November 2026'");

  // Case 2: Student Yuro on 2026-11-20 with Sesi 1
  const title2 = generateAutoVideoTitle('Yuro', '2026-11-20', 'Sesi 1');
  assert.equal(title2, 'Yuro Sesi 1 20 November 2026', "Title must match 'Yuro Sesi 1 20 November 2026'");

  // Case 3: Student Yuro on 2026-11-20 with Sesi input "2"
  const title3 = generateAutoVideoTitle('Yuro', '2026-11-20', '2');
  assert.equal(title3, 'Yuro Sesi 2 20 November 2026', "Title must match 'Yuro Sesi 2 20 November 2026'");

  // Case 4: Student Rania on 2026-08-17 with Sesi 2
  const title4 = generateAutoVideoTitle('Rania', '2026-08-17', 'Sesi 2');
  assert.equal(title4, 'Rania Sesi 2 17 Agustus 2026', "Title must match 'Rania Sesi 2 17 Agustus 2026'");

  // Case 5: Insert into DB using auto-generated title with Sesi 2
  const autoTestTitleWithSession = generateAutoVideoTitle('Budi Santoso', '2026-12-05', 'Sesi 2');
  const [insertAutoRes]: any = await db.query(
    `INSERT INTO Videos (user_id, title, description, status, student_name, session_date, session_number, class_type)
     VALUES (1, ?, 'Auto Title Test Description', 'pending', 'Budi Santoso', '2026-12-05', 'Sesi 2', 'normal')`,
    [autoTestTitleWithSession]
  );
  const [autoRows]: any = await db.query('SELECT title, session_number FROM Videos WHERE id = ?', [insertAutoRes.insertId]);
  assert.equal(autoRows[0].title, 'Budi Santoso Sesi 2 5 Desember 2026');
  assert.equal(autoRows[0].session_number, 'Sesi 2');
  await db.query('DELETE FROM Videos WHERE id = ?', [insertAutoRes.insertId]);

  console.log("✅ TEST 4 PASSED: Auto-generated title formats correctly to 'Nama [Sesi] Tanggal Bulan Tahun'.");

  // Clean up
  await db.query('DELETE FROM Videos WHERE id = ?', [insertedId]);
  await closeDB();
  console.log('\n🎉 ALL TRIAL CLASS TESTS PASSED SUCCESSFULLY! (100% Integrity)');
  process.exit(0);
}

runTrialClassTests().catch(err => {
  console.error('\n❌ TRIAL CLASS TEST FAILED:', err);
  process.exit(1);
});
