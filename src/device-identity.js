const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { LICENSE_PRODUCT, createDeviceRequest } = require('./license-core');

const INSTALL_ID_FILE = 'device-install-id.txt';

function readWindowsMachineGuid() {
  if (process.platform !== 'win32') return '';
  const result = spawnSync(
    'reg.exe',
    ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
    { encoding: 'utf8', windowsHide: true, shell: false },
  );
  if (result.status !== 0) return '';
  const match = String(result.stdout || '').match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
  return match ? match[1].trim() : '';
}

function getOrCreateInstallationId(userDataPath) {
  fs.mkdirSync(userDataPath, { recursive: true });
  const filePath = path.join(userDataPath, INSTALL_ID_FILE);
  try {
    const existing = fs.readFileSync(filePath, 'utf8').trim();
    if (/^[a-f0-9-]{20,}$/i.test(existing)) return existing;
  } catch {
    // A new installation ID is created below.
  }
  const installationId = crypto.randomUUID();
  const temporaryPath = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(temporaryPath, installationId, { encoding: 'utf8', flag: 'wx' });
  fs.renameSync(temporaryPath, filePath);
  return installationId;
}

function getDeviceIdentity(userDataPath) {
  const machineGuid = readWindowsMachineGuid();
  const stableSource = machineGuid || getOrCreateInstallationId(userDataPath);
  const deviceId = crypto
    .createHash('sha256')
    .update(`${LICENSE_PRODUCT}|${stableSource}`, 'utf8')
    .digest('hex');
  return {
    deviceId,
    deviceLabel: deviceId.slice(0, 8).toUpperCase(),
    computerName: os.hostname(),
    requestCode: createDeviceRequest({
      deviceId,
      computerName: os.hostname(),
    }),
    source: machineGuid ? 'windows-machine' : 'installation',
  };
}

module.exports = {
  getDeviceIdentity,
  readWindowsMachineGuid,
};
