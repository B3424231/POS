const path = require('node:path');
const { getDeviceIdentity } = require('../src/device-identity');

const appData = process.env.APPDATA;
if (!appData) {
  console.error('APPDATA is unavailable.');
  process.exit(1);
}

const identity = getDeviceIdentity(path.join(appData, 'my-pos-inventory'));
console.log(`Computer:    ${identity.computerName}`);
console.log(`Device code: ${identity.deviceLabel}`);
console.log('Request code:');
console.log(identity.requestCode);
