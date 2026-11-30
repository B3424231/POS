const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const asar = require('@electron/asar');
const root = path.resolve(__dirname, '..');
const output = path.resolve(root, process.argv[2] || 'dist/reported-pos-fixes-2026-11-16');
const resources = path.join(output, 'win-unpacked', 'resources');
const archive = path.join(resources, 'app.asar');
const manifest = JSON.parse(asar.extractFile(archive, 'package.json').toString());
const checks = [];
const pass = name => { checks.push(name); console.log('PASS ' + name); };
for (const file of [manifest.main, '.webpack/x64/renderer/main_window/index.js',
  '.webpack/x64/renderer/main_window/preload.js', '.webpack/x64/renderer/main_window/index.html']) {
  assert.deepEqual(asar.extractFile(archive, path.normalize(file)), fs.readFileSync(path.join(root, file)), file);
}
pass('Packaged main, renderer, preload and HTML match the final build');
for (const file of ['app-icon.ico', 'app-icon.png', 'license-public-key.pem']) {
  assert.deepEqual(fs.readFileSync(path.join(resources, 'assets', file)), fs.readFileSync(path.join(root, 'assets', file)));
}
pass('Windows ICO, PNG fallback and public license key are packaged correctly');
const renderer = asar.extractFile(archive, path.normalize('.webpack/x64/renderer/main_window/index.js')).toString();
for (const label of ['Daily Items Sold', 'transaction-expanded-dialog', 'Search product, transaction, invoice, customer...',
  'Reason (required for price override)', 'Enter a reason for the price override.']) assert.ok(renderer.includes(label), label);
pass('Packaged UI includes the new search, expanded details, daily summary and override validation');
const main = asar.extractFile(archive, path.normalize(manifest.main)).toString();
assert.ok(main.includes('com.primeah-range.construction-supply.pos'));
assert.ok(main.includes('overriddenById'));
assert.ok(!main.includes('Price overrides require an Admin account'));
pass('Packaged backend contains cashier override audit fields and Windows application identity');
for (const name of fs.readdirSync(path.join(root, 'pb_migrations')).filter(name => name.endsWith('.js'))) {
  assert.deepEqual(fs.readFileSync(path.join(resources, 'pb_migrations', name)), fs.readFileSync(path.join(root, 'pb_migrations', name)));
}
pass('Packaged migrations match the existing project migrations');
const entries = asar.listPackage(archive).map(entry => entry.replaceAll('\\', '/'));
assert.ok(!entries.some(entry => /(^|\/)pb_data(\/|$)|private-key\.pem|account-recovery\.json/.test(entry)));
pass('Application archive contains no store database or private recovery/signing files');
const installer = path.join(output, 'my-pos-inventory-Setup-1.0.0.exe');
assert.ok(fs.statSync(installer).size > 10000000);
const sha256 = crypto.createHash('sha256').update(fs.readFileSync(installer)).digest('hex');
fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify({ checks, installer, bytes:fs.statSync(installer).size, sha256 }, null, 2));
console.log(JSON.stringify({ installer, sha256 }));
