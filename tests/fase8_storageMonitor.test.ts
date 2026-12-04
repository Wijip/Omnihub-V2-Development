import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { formatStorageSize } from '../src/lib/utils';
import {
  computeStorageMetrics,
  getStorageHealth,
  invalidateStorageCache,
  STORAGE_HEALTH_CACHE_TTL_MS,
} from '../lib/storageMonitor';

const JWT_SECRET = process.env.JWT_SECRET || 'OmniHub_Super_Secret_Key_2026_!@#_Permanent_Lock';
const ONE_MB = 1024 * 1024;
const ONE_GB = 1024 * 1024 * 1024;

async function runFase8Tests() {
  console.log('--- STARTING FASE 8: STORAGE USAGE, FREE SIZE & QUOTA VERIFICATION ---');

  // TEST 1: formatStorageSize (< 5 GB -> MB, >= 5 GB -> X.X GB)
  console.log('\n[TEST 1] Testing formatStorageSize (< 5 GB -> MB, >= 5 GB -> X.X GB)...');
  assert.equal(formatStorageSize(0), '0.0 MB');
  assert.equal(formatStorageSize(500 * ONE_MB), '500.0 MB');
  // Just below 5 GB (4.99 GB) must still be in MB
  const justBelow5GB = 5 * ONE_GB - 10 * ONE_MB;
  assert.ok(formatStorageSize(justBelow5GB).endsWith(' MB'), `Expected MB for <5GB, got ${formatStorageSize(justBelow5GB)}`);
  assert.equal(formatStorageSize(5 * ONE_GB), '5.0 GB');
  assert.equal(formatStorageSize(6 * ONE_GB), '6.0 GB');
  assert.equal(formatStorageSize(Math.round(6.1 * ONE_GB)), '6.1 GB');
  console.log('✅ TEST 1 PASSED: Dynamic formatter (<5GB MB, >=5GB X.X GB) verified.');

  // TEST 2: <= 5% low space warning & >= 100% over_quota threshold
  console.log('\n[TEST 2] Testing warning_low_space (<= 5% free) & over_quota thresholds...');
  const healthy = computeStorageMetrics({
    diskTotalBytes: 200 * ONE_GB,
    diskFreeBytes: 100 * ONE_GB,
    appUsedBytes: 20 * ONE_GB,
    storageQuotaGB: 100,
    folders: [{ name: 'processed', bytes: 20 * ONE_GB }],
  });
  assert.equal(healthy.status, 'healthy');
  assert.equal(healthy.freePercent, 80);

  const lowSpace = computeStorageMetrics({
    diskTotalBytes: 200 * ONE_GB,
    diskFreeBytes: 100 * ONE_GB,
    appUsedBytes: 96 * ONE_GB,
    storageQuotaGB: 100,
    folders: [{ name: 'processed', bytes: 96 * ONE_GB }],
  });
  assert.equal(lowSpace.status, 'warning_low_space');
  assert.ok(lowSpace.freePercent <= 5);

  const overQuota = computeStorageMetrics({
    diskTotalBytes: 200 * ONE_GB,
    diskFreeBytes: 100 * ONE_GB,
    appUsedBytes: 105 * ONE_GB,
    storageQuotaGB: 100,
    folders: [{ name: 'processed', bytes: 105 * ONE_GB }],
  });
  assert.equal(overQuota.status, 'over_quota');
  console.log('✅ TEST 2 PASSED: Thresholds healthy, warning_low_space (<=5%), and over_quota verified.');

  // TEST 3: getStorageHealth cache TTL (45s) & invalidation
  console.log('\n[TEST 3] Testing getStorageHealth cache TTL (45s) & invalidation...');
  assert.equal(STORAGE_HEALTH_CACHE_TTL_MS, 45_000);
  invalidateStorageCache();
  const s1 = await getStorageHealth();
  assert.equal(s1.cached, false);
  assert.ok(s1.diskTotalBytes > 0);
  assert.equal(s1.folders.length, 7);

  const s2 = await getStorageHealth();
  assert.equal(s2.cached, true);

  invalidateStorageCache();
  const s3 = await getStorageHealth();
  assert.equal(s3.cached, false);
  console.log('✅ TEST 3 PASSED: Storage cache TTL & invalidation verified.');

  // TEST 4: Live HTTP endpoints (/api/admin/storage-health & quota persistence)
  console.log('\n[TEST 4] Testing live /api/admin/storage-health & /api/admin/settings quota...');
  const unauth = await fetch('http://localhost:3000/api/admin/storage-health');
  assert.equal(unauth.status, 401);

  const userToken = jwt.sign({ id: 999, email: 'user@omnihub.com', role: 'user' }, JWT_SECRET);
  const nonAdmin = await fetch('http://localhost:3000/api/admin/storage-health', {
    headers: { Authorization: `Bearer ${userToken}` },
  });
  assert.equal(nonAdmin.status, 403);

  const adminToken = jwt.sign({ id: 1, email: 'admin@omnihub.com', role: 'admin' }, JWT_SECRET);
  const storageRes = await fetch('http://localhost:3000/api/admin/storage-health?refresh=1', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(storageRes.status, 200);
  const storageJson: any = await storageRes.json();
  assert.equal(storageJson.cached, false);
  assert.ok(storageJson.diskTotalBytes > 0);

  // Reject invalid quota (<= 0)
  const badQuotaRes = await fetch('http://localhost:3000/api/admin/settings', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ settings: [{ key: 'storage_quota_gb', value: '-5' }] }),
  });
  assert.equal(badQuotaRes.status, 400);

  // Save valid quota 25.5 GB
  const saveQuotaRes = await fetch('http://localhost:3000/api/admin/settings', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ settings: [{ key: 'storage_quota_gb', value: '25.5' }] }),
  });
  assert.equal(saveQuotaRes.status, 200);
  const diskSettings = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'encoding-settings.json'), 'utf-8'));
  assert.equal(diskSettings.storageQuotaGB, 25.5);

  // Restore unlimited quota
  const resetQuotaRes = await fetch('http://localhost:3000/api/admin/settings', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ settings: [{ key: 'storage_quota_gb', value: '' }] }),
  });
  assert.equal(resetQuotaRes.status, 200);
  const restoredSettings = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'encoding-settings.json'), 'utf-8'));
  assert.equal(restoredSettings.storageQuotaGB, null);
  console.log('✅ TEST 4 PASSED: Live storage-health & quota persistence verified.');

  console.log('\n🎉 ALL FASE 8 TESTS PASSED SUCCESSFULLY!');
}

runFase8Tests().catch((err) => {
  console.error('❌ FASE 8 TEST FAILED:', err);
  process.exit(1);
});
