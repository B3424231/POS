const crypto = require('node:crypto');

const LICENSE_FORMAT = 'primeah-offline-license';
const LICENSE_VERSION = 1;
const LICENSE_PRODUCT = 'primeah-range-pos';
const DEVICE_REQUEST_PREFIX = 'PRH1';

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function encodeBase64Url(value) {
  return Buffer.from(value).toString('base64url');
}

function decodeBase64Url(value) {
  return Buffer.from(String(value || ''), 'base64url').toString('utf8');
}

function createDeviceRequest({ deviceId, computerName = '' }) {
  const normalizedDeviceId = String(deviceId || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedDeviceId)) {
    throw new Error('The device identifier is invalid.');
  }
  const payload = {
    version: LICENSE_VERSION,
    product: LICENSE_PRODUCT,
    deviceId: normalizedDeviceId,
    computerName: String(computerName || '').trim().slice(0, 100),
  };
  return `${DEVICE_REQUEST_PREFIX}.${encodeBase64Url(canonicalJson(payload))}`;
}

function parseDeviceRequest(requestCode) {
  const normalized = String(requestCode || '').trim();
  const [prefix, encoded, ...extra] = normalized.split('.');
  if (prefix !== DEVICE_REQUEST_PREFIX || !encoded || extra.length) {
    throw new Error('The device request code is invalid.');
  }
  let payload;
  try {
    payload = JSON.parse(decodeBase64Url(encoded));
  } catch {
    throw new Error('The device request code could not be decoded.');
  }
  if (
    payload?.version !== LICENSE_VERSION
    || payload?.product !== LICENSE_PRODUCT
    || !/^[a-f0-9]{64}$/.test(String(payload?.deviceId || ''))
  ) {
    throw new Error('The device request code is for a different product or version.');
  }
  return {
    version: LICENSE_VERSION,
    product: LICENSE_PRODUCT,
    deviceId: String(payload.deviceId).toLowerCase(),
    computerName: String(payload.computerName || '').slice(0, 100),
  };
}

function normalizeLicensePayload(payload = {}) {
  const licenseId = String(payload.licenseId || '').trim().slice(0, 100);
  const customer = String(payload.customer || '').trim().slice(0, 200);
  const deviceId = String(payload.deviceId || '').trim().toLowerCase();
  const issuedAt = String(payload.issuedAt || '').trim();
  const expiresAt = payload.expiresAt ? String(payload.expiresAt).trim() : null;
  const licenseType = String(payload.licenseType || 'perpetual').trim().toLowerCase();
  const features = [...new Set(
    (Array.isArray(payload.features) ? payload.features : ['all'])
      .map((feature) => String(feature || '').trim().toLowerCase())
      .filter(Boolean),
  )].sort();

  if (!licenseId || !customer) {
    throw new Error('The license ID and customer name are required.');
  }
  if (!/^[a-f0-9]{64}$/.test(deviceId)) {
    throw new Error('The license device identifier is invalid.');
  }
  if (!issuedAt || Number.isNaN(Date.parse(issuedAt))) {
    throw new Error('The license issue date is invalid.');
  }
  if (expiresAt && Number.isNaN(Date.parse(expiresAt))) {
    throw new Error('The license expiration date is invalid.');
  }
  if (!['perpetual', 'temporary'].includes(licenseType)) {
    throw new Error('The license type is invalid.');
  }

  return {
    licenseId,
    customer,
    product: LICENSE_PRODUCT,
    deviceId,
    licenseType,
    issuedAt: new Date(issuedAt).toISOString(),
    expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
    features: features.length ? features : ['all'],
  };
}

function createLicenseDocument(payload, privateKeyPem) {
  const normalizedPayload = normalizeLicensePayload(payload);
  const signature = crypto.sign(
    null,
    Buffer.from(canonicalJson(normalizedPayload), 'utf8'),
    privateKeyPem,
  );
  return {
    format: LICENSE_FORMAT,
    version: LICENSE_VERSION,
    payload: normalizedPayload,
    signature: signature.toString('base64url'),
  };
}

function verifyLicenseDocument(document, publicKeyPem, expectedDeviceId, now = new Date()) {
  try {
    if (
      document?.format !== LICENSE_FORMAT
      || document?.version !== LICENSE_VERSION
      || !document.payload
      || !document.signature
    ) {
      return { valid: false, state: 'invalid-format', message: 'The license file format is invalid.' };
    }
    const payload = normalizeLicensePayload(document.payload);
    const signature = Buffer.from(String(document.signature), 'base64url');
    const signatureValid = crypto.verify(
      null,
      Buffer.from(canonicalJson(payload), 'utf8'),
      publicKeyPem,
      signature,
    );
    if (!signatureValid) {
      return { valid: false, state: 'invalid-signature', message: 'The license signature is invalid.' };
    }
    if (payload.product !== LICENSE_PRODUCT) {
      return { valid: false, state: 'wrong-product', message: 'This license is for a different product.' };
    }
    if (payload.deviceId !== String(expectedDeviceId || '').toLowerCase()) {
      return {
        valid: false,
        state: 'wrong-device',
        message: 'This license belongs to a different computer.',
        payload,
      };
    }
    const currentTime = now instanceof Date ? now.getTime() : new Date(now).getTime();
    if (payload.expiresAt && currentTime > Date.parse(payload.expiresAt)) {
      return { valid: false, state: 'expired', message: 'This license has expired.', payload };
    }
    if (Date.parse(payload.issuedAt) > currentTime + (24 * 60 * 60 * 1000)) {
      return {
        valid: false,
        state: 'future-license',
        message: 'The computer date is earlier than the license issue date.',
        payload,
      };
    }
    return { valid: true, state: 'licensed', message: 'License verified.', payload };
  } catch (error) {
    return {
      valid: false,
      state: 'invalid-license',
      message: error?.message || 'The license could not be verified.',
    };
  }
}

module.exports = {
  DEVICE_REQUEST_PREFIX,
  LICENSE_FORMAT,
  LICENSE_PRODUCT,
  LICENSE_VERSION,
  canonicalJson,
  createDeviceRequest,
  createLicenseDocument,
  parseDeviceRequest,
  verifyLicenseDocument,
};
