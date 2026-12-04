import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import {
  ALLOWED_RESOLUTION_KEYS,
  RESOLUTION_PROFILES,
  mergeWithDefaultEncodingSettings,
  validateResolutionsInput,
  applyResolutionsUpdate,
  selectTargetResolutions,
  getTargetDimensions,
  buildMasterHlsPlaylist,
  parseResolutionHeight,
} from '../lib/encodingConfig';

const JWT_SECRET = process.env.JWT_SECRET || 'OmniHub_Super_Secret_Key_2026_!@#_Permanent_Lock';

async function runFase6Tests() {
  console.log('--- STARTING FASE 6: DYNAMIC ENCODING RESOLUTIONS (144p - 2K) VERIFICATION ---');

  // TEST 1: All 7 resolution profiles exist with valid dimensions & NVENC cq
  console.log('\n[TEST 1] Verifying RESOLUTION_PROFILES (144p - 1440p / 2K)...');
  assert.deepEqual(
    [...ALLOWED_RESOLUTION_KEYS],
    ['144p', '240p', '360p', '480p', '720p', '1080p', '1440p']
  );
  for (const key of ALLOWED_RESOLUTION_KEYS) {
    const p = RESOLUTION_PROFILES[key];
    assert.ok(p, `Profile ${key} must exist`);
    assert.ok(p.width > 0 && p.height > 0);
    assert.ok(p.cq >= 20 && p.cq <= 40);
    assert.ok(p.bitrate.endsWith('k'));
    assert.ok(p.audioBitrate.endsWith('k'));
  }
  assert.equal(RESOLUTION_PROFILES['1440p'].width, 2560);
  assert.equal(RESOLUTION_PROFILES['1440p'].height, 1440);
  assert.equal(RESOLUTION_PROFILES['1440p'].label, '2K (1440p)');
  console.log('✅ TEST 1 PASSED: All 7 resolution profiles (144p - 1440p 2K) are valid.');

  // TEST 2: Backward compatibility with legacy encoding-settings.json missing 1440p
  console.log('\n[TEST 2] Testing backward compatibility for legacy config missing 1440p...');
  const legacySettings = {
    maxUploadSizeGB: 8,
    '360p': { active: true, width: 640, height: 360, videoBitrate: '1000k', audioBitrate: '96k' },
    '720p': { active: true, width: 1280, height: 720, videoBitrate: '4000k', audioBitrate: '128k' },
  };
  const merged = mergeWithDefaultEncodingSettings(legacySettings);
  assert.equal(merged.maxUploadSizeGB, 8);
  assert.equal(merged['1440p'].active, false);
  assert.equal(merged['1440p'].width, 2560);
  assert.equal(merged['1440p'].height, 1440);
  assert.equal(merged['144p'].active, false);
  assert.equal(merged['720p'].active, true);
  console.log('✅ TEST 2 PASSED: Legacy config merges cleanly with 1440p defaults.');

  // TEST 3: Validation whitelist & minimum 1 active resolution guard
  console.log('\n[TEST 3] Testing resolution validation (whitelist & >=1 active)...');
  const invalidKeyRes = validateResolutionsInput({ '4k': true });
  assert.equal(invalidKeyRes.valid, false, 'Unknown resolution key must be rejected');

  const invalidTypeRes = validateResolutionsInput({ '720p': 'yes' });
  assert.equal(invalidTypeRes.valid, false, 'Non-boolean value must be rejected');

  const allFalseApplied = applyResolutionsUpdate(mergeWithDefaultEncodingSettings({}), {
    '144p': false,
    '240p': false,
    '360p': false,
    '480p': false,
    '720p': false,
    '1080p': false,
    '1440p': false,
  });
  assert.equal(allFalseApplied.ok, false, 'Disabling all resolutions must be rejected');
  console.log('✅ TEST 3 PASSED: Validation rejects unknown keys and empty active sets.');

  // TEST 4: Anti-upscale guard & portrait/landscape dimensions + HLS Master Playlist
  console.log('\n[TEST 4] Testing FFmpeg portrait/landscape dimensions, anti-upscale & HLS Master Playlist...');
  const full2kSettings = mergeWithDefaultEncodingSettings({});
  applyResolutionsUpdate(full2kSettings, {
    '144p': true, '240p': true, '360p': true, '480p': true, '720p': true, '1080p': true, '1440p': true,
  });

  // Source 720p landscape -> must NOT include 1080p or 1440p
  const selected720 = selectTargetResolutions(full2kSettings, 1280, 720).map(([k]) => k);
  assert.ok(selected720.includes('144p'));
  assert.ok(selected720.includes('720p'));
  assert.ok(!selected720.includes('1080p'));
  assert.ok(!selected720.includes('1440p'));

  // Source 2K portrait (1440x2560) -> includes 1440p
  const selected2kPortrait = selectTargetResolutions(full2kSettings, 1440, 2560);
  assert.ok(selected2kPortrait.some(([k]) => k === '1440p'));

  // Portrait & Landscape target boxes for 144p & 1440p
  assert.deepEqual(getTargetDimensions(RESOLUTION_PROFILES['1440p'], false), { targetW: 2560, targetH: 1440 });
  assert.deepEqual(getTargetDimensions(RESOLUTION_PROFILES['1440p'], true), { targetW: 1440, targetH: 2560 });
  assert.deepEqual(getTargetDimensions(RESOLUTION_PROFILES['144p'], false), { targetW: 256, targetH: 144 });
  assert.deepEqual(getTargetDimensions(RESOLUTION_PROFILES['144p'], true), { targetW: 144, targetH: 256 });

  // Fallback when source 480p and only 1080p & 1440p are active -> picks smallest active (1080p)
  const highOnlySettings = mergeWithDefaultEncodingSettings({});
  applyResolutionsUpdate(highOnlySettings, {
    '144p': false, '240p': false, '360p': false, '480p': false, '720p': false, '1080p': true, '1440p': true,
  });
  const fallbackSelected = selectTargetResolutions(highOnlySettings, 854, 480);
  assert.equal(fallbackSelected.length, 1);
  assert.equal(fallbackSelected[0][0], '1080p');

  // HLS Master Playlist
  const m3u8 = buildMasterHlsPlaylist(selected2kPortrait, 999, true);
  assert.ok(m3u8.includes('#EXT-X-STREAM-INF:'));
  assert.ok(m3u8.includes('RESOLUTION=1440x2560'));
  assert.ok(m3u8.includes('NAME="2K (1440p)"'));
  assert.equal(parseResolutionHeight('1440p'), 1440);
  console.log('✅ TEST 4 PASSED: Portrait/Landscape, anti-upscale, fallback, and Master HLS Playlist verified.');

  // TEST 5: Live HTTP Endpoint Security & Persistence Check (if server is listening on 3000)
  console.log('\n[TEST 5] Testing Admin Settings & Config HTTP endpoints (auth, validation, sync)...');
  let serverReachable = false;
  try {
    const ping = await fetch('http://localhost:3000/api/settings/upload-limit');
    serverReachable = ping.ok;
  } catch {
    serverReachable = false;
  }

  if (!serverReachable) {
    console.log('ℹ️ Server not listening on port 3000; skipping live HTTP check (run server to test live endpoints).');
  } else {
    const unauthConfig = await fetch('http://localhost:3000/api/admin/config');
    assert.equal(unauthConfig.status, 401, 'GET /api/admin/config without token must return 401');

    const userToken = jwt.sign({ id: 999, email: 'user@omnihub.com', role: 'user' }, JWT_SECRET);
    const nonAdminConfig = await fetch('http://localhost:3000/api/admin/config', {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(nonAdminConfig.status, 403, 'GET /api/admin/config as non-admin must return 403');

    const adminToken = jwt.sign({ id: 1, email: 'admin@omnihub.com', role: 'admin' }, JWT_SECRET);
    const origConfigRes = await fetch('http://localhost:3000/api/admin/config', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(origConfigRes.status, 200);
    const origConfig = await origConfigRes.json();

    // Reject invalid key
    const badKeyRes = await fetch('http://localhost:3000/api/admin/config', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolutions: { '8k': true } }),
    });
    assert.equal(badKeyRes.status, 400);

    // Reject all false
    const allFalseRes = await fetch('http://localhost:3000/api/admin/config', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resolutions: { '144p': false, '240p': false, '360p': false, '480p': false, '720p': false, '1080p': false, '1440p': false },
      }),
    });
    assert.equal(allFalseRes.status, 400);

    // Save 1440p active via /api/admin/settings and verify both files sync
    const saveRes = await fetch('http://localhost:3000/api/admin/settings', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        settings: [
          { key: 'encoding_resolutions', value: JSON.stringify({ ...origConfig.resolutions, '1440p': true, '144p': true }) },
        ],
      }),
    });
    assert.equal(saveRes.status, 200);

    const diskEnc = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'encoding-settings.json'), 'utf-8'));
    const diskCfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'omnihub.config.json'), 'utf-8'));
    assert.equal(diskEnc['1440p'].active, true);
    assert.equal(diskCfg.resolutions['1440p'], true);
    assert.equal(diskEnc['144p'].active, true);
    assert.equal(diskCfg.resolutions['144p'], true);

    // Restore original config
    await fetch('http://localhost:3000/api/admin/config', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolutions: origConfig.resolutions }),
    });
    console.log('✅ TEST 5 PASSED: Live HTTP endpoints secured (401/403), validated (400), and synced across files.');
  }

  console.log('\n🎉 ALL FASE 6 TESTS PASSED SUCCESSFULLY!');
}

runFase6Tests().catch((err) => {
  console.error('❌ FASE 6 TEST FAILED:', err);
  process.exit(1);
});
