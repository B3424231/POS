const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const authorityDirectory = path.join(projectRoot, '.license-authority');
const privateKeyPath = path.join(authorityDirectory, 'private-key.pem');
const publicKeyPath = path.join(projectRoot, 'assets', 'license-public-key.pem');
const force = process.argv.includes('--force');

if (!force && (fs.existsSync(privateKeyPath) || fs.existsSync(publicKeyPath))) {
  console.error('License keys already exist. Refusing to replace them.');
  console.error('Replacing the key would invalidate every license already issued.');
  process.exit(1);
}

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });

fs.mkdirSync(authorityDirectory, { recursive: true });
fs.mkdirSync(path.dirname(publicKeyPath), { recursive: true });
fs.writeFileSync(privateKeyPath, privateKeyPem, { encoding: 'utf8', mode: 0o600 });
fs.writeFileSync(publicKeyPath, publicKeyPem, { encoding: 'utf8' });

console.log(`Private signing key: ${privateKeyPath}`);
console.log(`Public app key:       ${publicKeyPath}`);
console.log('Back up the private key securely. Never give it to a customer.');
