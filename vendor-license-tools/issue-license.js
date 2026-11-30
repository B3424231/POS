const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  createLicenseDocument,
  parseDeviceRequest,
  verifyLicenseDocument,
} = require('../src/license-core');

function parseArguments(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith('--')) continue;
    const key = argument.slice(2);
    if (key === 'force') {
      result.force = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`Missing value for --${key}.`);
    }
    result[key] = value;
    index += 1;
  }
  return result;
}

function normalizeExpiration(value) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return `${value}T23:59:59.999Z`;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('The expiration date is invalid.');
  return date.toISOString();
}

try {
  const options = parseArguments(process.argv.slice(2));
  if (!options.request || !options.customer) {
    console.error(
      'Usage: node vendor-license-tools/issue-license.js '
      + '--request "PRH1..." --customer "Business Name" '
      + '[--license-id "PRIMEAH-2026-0001"] [--expires "2027-12-31"] [--output "file.license"]',
    );
    process.exit(1);
  }

  const projectRoot = path.resolve(__dirname, '..');
  const privateKeyPath = path.join(projectRoot, '.license-authority', 'private-key.pem');
  const publicKeyPath = path.join(projectRoot, 'assets', 'license-public-key.pem');
  if (!fs.existsSync(privateKeyPath) || !fs.existsSync(publicKeyPath)) {
    throw new Error('License keys are missing. Run generate-keypair.js first.');
  }

  const privateKey = fs.readFileSync(privateKeyPath, 'utf8');
  const publicKey = fs.readFileSync(publicKeyPath, 'utf8');
  const derivedPublicKey = crypto
    .createPublicKey(privateKey)
    .export({ type: 'spki', format: 'pem' });
  if (derivedPublicKey.trim() !== publicKey.trim()) {
    throw new Error('The private signing key does not match the public application key.');
  }

  const request = parseDeviceRequest(options.request);
  const licenseId = String(options['license-id'] || `PRIMEAH-${Date.now()}`)
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '-')
    .slice(0, 100);
  const licenseType = options.expires ? 'temporary' : 'perpetual';
  const document = createLicenseDocument({
    licenseId,
    customer: options.customer,
    deviceId: request.deviceId,
    licenseType,
    issuedAt: new Date().toISOString(),
    expiresAt: normalizeExpiration(options.expires),
    features: ['all'],
  }, privateKey);

  const verification = verifyLicenseDocument(document, publicKey, request.deviceId);
  if (!verification.valid) {
    throw new Error(`Generated license failed verification: ${verification.message}`);
  }

  const issuedDirectory = path.join(projectRoot, '.license-authority', 'issued');
  const outputPath = path.resolve(
    options.output || path.join(issuedDirectory, `${licenseId}.license`),
  );
  if (fs.existsSync(outputPath) && !options.force) {
    throw new Error(`The output already exists: ${outputPath}`);
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');

  console.log(`License created: ${outputPath}`);
  console.log(`Customer:        ${document.payload.customer}`);
  console.log(`License ID:      ${document.payload.licenseId}`);
  console.log(`Computer:        ${request.computerName || 'Unknown'}`);
  console.log(`Device code:     ${request.deviceId.slice(0, 8).toUpperCase()}`);
  console.log(`Type:            ${document.payload.licenseType}`);
  console.log(`Expires:         ${document.payload.expiresAt || 'Never'}`);
} catch (error) {
  console.error(error?.message || error);
  process.exit(1);
}
