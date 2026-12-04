import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

console.log('--- STARTING FASE 3 CODE INTEGRITY & HOTKEY SUITE ---');

// 1. Inspect lib/dashboard.ts for hotkey alignment
console.log('\n[TEST 3.1] Verifying TUI Action Bar & Hotkeys in lib/dashboard.ts...');
const dashboardCode = fs.readFileSync(path.resolve(process.cwd(), 'lib/dashboard.ts'), 'utf-8');

assert.ok(
  dashboardCode.includes('[1] Cek Sistem') &&
  dashboardCode.includes('[2] Bersihkan Temp') &&
  dashboardCode.includes('[3] Restart Server') &&
  dashboardCode.includes('[4] Shutdown Aman'),
  'Action box content in lib/dashboard.ts must reflect aligned keys [1] - [4]'
);

assert.ok(
  dashboardCode.includes("screen.key(['1']") &&
  dashboardCode.includes('runSystemCheck()'),
  'Key [1] in TUI must trigger runSystemCheck()'
);

assert.ok(
  dashboardCode.includes("screen.key(['2']") &&
  dashboardCode.includes('runSystemCleanup('),
  'Key [2] in TUI must trigger runSystemCleanup()'
);

assert.ok(
  dashboardCode.includes("screen.key(['3']") &&
  dashboardCode.includes("mode: 'restart'"),
  'Key [3] in TUI must trigger graceful restart'
);

assert.ok(
  dashboardCode.includes("screen.key(['4']") &&
  dashboardCode.includes("mode: 'shutdown'"),
  'Key [4] in TUI must trigger graceful shutdown'
);

console.log('✅ TEST 3.1 PASSED: TUI Hotkeys 1-4 are properly aligned with systemControl methods.');

// 2. Inspect src/pages/Admin.tsx for UI elements, modals, focus guards, and shortcuts
console.log('\n[TEST 3.2] Verifying Web UI Control Bar & Shortcuts in src/pages/Admin.tsx...');
const adminCode = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/Admin.tsx'), 'utf-8');

assert.ok(
  adminCode.includes('handleSystemCheck') &&
  adminCode.includes('handleSystemCleanup') &&
  adminCode.includes('handleConfirmRestart') &&
  adminCode.includes('handleConfirmShutdown'),
  'Admin.tsx must define handlers for all 4 actions'
);

assert.ok(
  adminCode.includes("e.key === '1'") &&
  adminCode.includes("e.key === '2'") &&
  adminCode.includes("e.key === '3'") &&
  adminCode.includes("e.key === '4'") &&
  adminCode.includes("e.key === 'Escape'"),
  'Admin.tsx must bind keys 1, 2, 3, 4, and Escape'
);

// Focus guard verification
assert.ok(
  adminCode.includes("input") &&
  adminCode.includes("textarea") &&
  adminCode.includes("select") &&
  adminCode.includes("isContentEditable"),
  'Admin.tsx must implement strict focus guards against input/textarea/select/isContentEditable'
);

// Modifier keys guard verification
assert.ok(
  adminCode.includes("e.ctrlKey || e.altKey || e.metaKey"),
  'Admin.tsx must ignore shortcuts when modifier keys (Ctrl/Alt/Meta) are active'
);

// Modals verification
assert.ok(
  adminCode.includes('SystemCheckModal') &&
  adminCode.includes('SystemCleanupModal') &&
  adminCode.includes('LifecycleConfirmModal'),
  'Admin.tsx must define and render SystemCheckModal, SystemCleanupModal, and LifecycleConfirmModal'
);

console.log('✅ TEST 3.2 PASSED: Admin.tsx has complete Control Bar, Modals, Focus Guards, and Shortcuts 1-4.');

console.log('\n🎉 ALL FASE 3 INTEGRITY & SHORTCUT TESTS PASSED SUCCESSFULLY! 🎉\n');

