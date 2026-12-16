import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const required = [
  'AppScope/app.json5',
  'AppScope/resources/base/element/string.json',
  'build-profile.json5',
  'hvigorfile.ts',
  'oh-package.json5',
  'entry/oh-package.json5',
  'entry/src/main/module.json5',
  'entry/src/main/ets/entryability/EntryAbility.ets',
  'entry/src/main/ets/vpnextension/HmVpnExtAbility.ets',
  'entry/src/main/ets/pages/Index.ets',
  'entry/src/main/resources/base/profile/main_pages.json',
  'core/clash-core/oh-package.json5',
  'core/clash-core/src/index.ts',
  'features/clash/oh-package.json5',
  'features/clash/src/index.ets',
  'features/clash/src/HomePage.ets',
  'storage/oh-package.json5',
  'storage/src/index.ts',
  'shared/oh-package.json5',
  'shared/src/index.ts',
];

const missing = [];
for (const relative of required) {
  const full = path.join(root, relative);
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) missing.push(relative);
}
if (missing.length > 0) {
  console.error(`[hap] missing or empty skeleton file(s): ${missing.join(', ')}`);
  process.exit(1);
}

const moduleJson = fs.readFileSync(path.join(root, 'entry/src/main/module.json5'), 'utf8');
if (!moduleJson.includes('ohos.permission.INTERNET')) {
  console.error('[hap] missing required permission: ohos.permission.INTERNET');
  process.exit(1);
}
if (!moduleJson.includes('"type": "vpn"')) {
  console.error('[hap] extensionAbilities must include a type: "vpn" ability');
  process.exit(1);
}

console.log(`[hap] OK: ${required.length} skeleton file(s) present`);
console.log('[hap] note: this gate does not compile ArkTS; run `npm run build:hap` to verify the HAP build.');
