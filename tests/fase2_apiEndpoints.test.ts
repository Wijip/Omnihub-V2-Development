import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import db, { initDB, closeDB } from '../src/lib/db';
import { app } from '../server';

const JWT_SECRET = process.env.JWT_SECRET || 'OmniHub_Super_Secret_Key_2026_!@#_Permanent_Lock';

async function runTests() {
  console.log('--- STARTING FASE 2 API ENDPOINTS VERIFICATION SUITE ---');

  // Initialize DB so handlers have pool ready
  await initDB();

  // Create tokens
  const adminToken = jwt.sign({ id: 1, email: 'admin@omnihub.local', role: 'admin' }, JWT_SECRET, { expiresIn: '1h' });
  const userToken = jwt.sign({ id: 2, email: 'regular@omnihub.local', role: 'user' }, JWT_SECRET, { expiresIn: '1h' });

  // Start test server on random free port
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as any;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  console.log(`[TEST SERVER] Running on ${baseUrl}`);

  try {
    // ==========================================
    // TEST 2.1: GET /api/admin/system-check
    // ==========================================
    console.log('\n[TEST 2.1] Testing GET /api/admin/system-check...');
    // Unauthenticated
    const resNoAuth = await fetch(`${baseUrl}/api/admin/system-check`);
    assert.equal(resNoAuth.status, 401, 'Should reject unauthenticated request with 401');

    // Forbidden (regular user)
    const resForbidden = await fetch(`${baseUrl}/api/admin/system-check`, {
      headers: { Authorization: `Bearer ${userToken}` }
    });
    assert.equal(resForbidden.status, 403, 'Should reject non-admin user with 403');

    // Authorized (admin)
    const resAdmin = await fetch(`${baseUrl}/api/admin/system-check`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(resAdmin.status, 200, 'Should allow admin request with 200');
    const dataCheck = await resAdmin.json();
    assert.ok(dataCheck.status, 'Report should contain status');
    assert.ok(dataCheck.database, 'Report should contain database details');
    assert.equal(dataCheck.database.connected, true, 'Database should be connected');
    assert.ok(dataCheck.server, 'Report should contain server metrics');
    assert.ok(dataCheck.temporaryStorage, 'Report should contain temp storage details');
    console.log('✅ TEST 2.1 PASSED: GET /api/admin/system-check authorization & payload verified.');

    // ==========================================
    // TEST 2.2: POST /api/admin/system-cleanup
    // ==========================================
    console.log('\n[TEST 2.2] Testing POST /api/admin/system-cleanup...');
    // Unauthenticated
    const resCleanupNoAuth = await fetch(`${baseUrl}/api/admin/system-cleanup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dryRun: true })
    });
    assert.equal(resCleanupNoAuth.status, 401, 'Should reject unauthenticated request with 401');

    // Forbidden (regular user)
    const resCleanupForbidden = await fetch(`${baseUrl}/api/admin/system-cleanup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`
      },
      body: JSON.stringify({ dryRun: true })
    });
    assert.equal(resCleanupForbidden.status, 403, 'Should reject non-admin user with 403');

    // Authorized (admin dryRun)
    const resCleanupAdmin = await fetch(`${baseUrl}/api/admin/system-cleanup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`
      },
      body: JSON.stringify({ dryRun: true })
    });
    assert.equal(resCleanupAdmin.status, 200, 'Should allow admin cleanup with 200');
    const dataCleanup = await resCleanupAdmin.json();
    assert.equal(dataCleanup.dryRun, true, 'Should report dryRun: true');
    assert.ok(dataCleanup.memory, 'Should report memory details');
    assert.ok(dataCleanup.disk, 'Should report disk details');

    // Verify audit log in SystemLogs table
    const [auditLogs]: any = await db.query(
      "SELECT * FROM SystemLogs WHERE source = 'Admin' ORDER BY created_at DESC LIMIT 1"
    );
    assert.ok(auditLogs.length > 0, 'Audit log should be written to SystemLogs table');
    assert.ok(auditLogs[0].message.includes('Pembersihan sistem'), 'Log message should mention system cleanup');
    console.log('✅ TEST 2.2 PASSED: POST /api/admin/system-cleanup authorization, execution & audit log verified.');

    // ==========================================
    // TEST 2.3: POST /api/admin/restart
    // ==========================================
    console.log('\n[TEST 2.3] Testing POST /api/admin/restart...');
    const resRestartNoAuth = await fetch(`${baseUrl}/api/admin/restart`, { method: 'POST' });
    assert.equal(resRestartNoAuth.status, 401, 'Should reject unauthenticated restart with 401');

    const resRestartForbidden = await fetch(`${baseUrl}/api/admin/restart`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userToken}` }
    });
    assert.equal(resRestartForbidden.status, 403, 'Should reject non-admin restart with 403');

    const resRestartAdmin = await fetch(`${baseUrl}/api/admin/restart`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(resRestartAdmin.status, 200, 'Should allow admin restart with 200');
    const dataRestart = await resRestartAdmin.json();
    assert.equal(dataRestart.success, true, 'Restart response should be success: true');
    assert.equal(dataRestart.message, 'Server is restarting...', 'Restart message should match');
    console.log('✅ TEST 2.3 PASSED: POST /api/admin/restart proper response & authorization verified.');

    // ==========================================
    // TEST 2.4: POST /api/admin/shutdown
    // ==========================================
    console.log('\n[TEST 2.4] Testing POST /api/admin/shutdown...');
    const resShutdownNoAuth = await fetch(`${baseUrl}/api/admin/shutdown`, { method: 'POST' });
    assert.equal(resShutdownNoAuth.status, 401, 'Should reject unauthenticated shutdown with 401');

    const resShutdownForbidden = await fetch(`${baseUrl}/api/admin/shutdown`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userToken}` }
    });
    assert.equal(resShutdownForbidden.status, 403, 'Should reject non-admin shutdown with 403');

    const resShutdownAdmin = await fetch(`${baseUrl}/api/admin/shutdown`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(resShutdownAdmin.status, 200, 'Should allow admin shutdown with 200');
    const dataShutdown = await resShutdownAdmin.json();
    assert.equal(dataShutdown.success, true, 'Shutdown response should be success: true');
    assert.equal(dataShutdown.message, 'Server shutdown initiated', 'Shutdown message should match');
    console.log('✅ TEST 2.4 PASSED: POST /api/admin/shutdown proper response & authorization verified.');

  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDB();
  }

  console.log('\n🎉 ALL FASE 2 API ENDPOINT TESTS PASSED SUCCESSFULLY! 🎉\n');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('\n❌ FASE 2 TEST FAILED:', err);
  process.exit(1);
});
