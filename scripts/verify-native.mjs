/**
 * v0.2.4 构建产物核对：确认内核确实链接进 libhmclash_napi.so 并打进 HAP。
 *   node scripts/verify-native.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const libs = path.join(root, 'entry', 'build', 'default', 'intermediates', 'stripped_native_libs', 'default', 'arm64-v8a');
const lib = path.join(libs, 'libhmclash_napi.so');
const hap = path.join(root, 'entry', 'build', 'default', 'outputs', 'default', 'entry-default-unsigned.hap');

const failures = [];
if (!fs.existsSync(lib)) failures.push(`missing ${lib}`);
if (!fs.existsSync(hap)) failures.push(`missing ${hap}`);
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}

const bin = fs.readFileSync(lib);
const markers = [
  'hmclash_kernel_start',
  'hmclash_kernel_stop',
  'hmclash_kernel_select',
  'hmclash_kernel_set_mode',
  'hmclash_kernel_test_delay',
  'hmclash_kernel_probe_delays',
  'hmclash_kernel_connections',
  'hmclash_kernel_groups',
  'hmclash_kernel_set_home_dir',
  'hmclash_kernel_traffic_collect',
  'hmclash_kernel_traffic',
  'socket protector hook is not registered',
  'bootstrap resolver hook is not registered',
  'hmclash-kernel',
];
for (const marker of markers) {
  if (!bin.includes(Buffer.from(marker, 'utf8'))) {
    failures.push(`libhmclash_napi.so missing marker: ${marker}`);
  }
}
if (!bin.includes(Buffer.from('napi_module_register', 'utf8'))) {
  failures.push('libhmclash_napi.so missing NAPI module registration');
}

const archive = fs.readFileSync(hap);
for (const needle of ['libs/arm64-v8a/libhmclash_napi.so', 'libs/arm64-v8a/libc++_shared.so']) {
  if (!archive.includes(Buffer.from(needle, 'utf8'))) {
    failures.push(`HAP missing entry: ${needle}`);
  }
}

if (failures.length > 0) {
  console.error(`[verify] FAIL:\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log(`[verify] OK: ${path.relative(root, lib)} (${(bin.length / 1024 / 1024).toFixed(1)} MB) 含内核符号与 NAPI 注册；HAP 含 libhmclash_napi.so`);
