const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  createDeviceRequest,
  createLicenseDocument,
  parseDeviceRequest,
  verifyLicenseDocument,
} = require('../src/license-core');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
const deviceId = crypto.createHash('sha256').update('licensed-test-device').digest('hex');
const otherDeviceId = crypto.createHash('sha256').update('other-test-device').digest('hex');
const requestCode = createDeviceRequest({ deviceId, computerName: 'TEST-PC' });
const request = parseDeviceRequest(requestCode);

assert.equal(request.deviceId, deviceId);
assert.equal(request.computerName, 'TEST-PC');

const perpetual = createLicenseDocument({
  licenseId: 'TEST-0001',
  customer: 'Test Customer',
  deviceId,
  licenseType: 'perpetual',
  issuedAt: '2026-07-24T00:00:00.000Z',
  expiresAt: null,
  features: ['all'],
}, privateKeyPem);

assert.equal(
  verifyLicenseDocument(perpetual, publicKeyPem, deviceId, '2026-07-24T12:00:00Z').valid,
  true,
);
assert.equal(
  verifyLicenseDocument(perpetual, publicKeyPem, otherDeviceId, '2026-07-24T12:00:00Z').state,
  'wrong-device',
);

const tampered = JSON.parse(JSON.stringify(perpetual));
tampered.payload.customer = 'Tampered Customer';
assert.equal(
  verifyLicenseDocument(tampered, publicKeyPem, deviceId, '2026-07-24T12:00:00Z').state,
  'invalid-signature',
);

const expired = createLicenseDocument({
  ...perpetual.payload,
  licenseId: 'TEST-EXPIRED',
  licenseType: 'temporary',
  expiresAt: '2026-07-23T23:59:59.999Z',
}, privateKeyPem);
assert.equal(
  verifyLicenseDocument(expired, publicKeyPem, deviceId, '2026-07-24T12:00:00Z').state,
  'expired',
);

console.log('Offline license tests passed.');
