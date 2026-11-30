const fs = require('node:fs');
const path = require('node:path');

const targetPath = path.resolve(process.argv[2] || '');
if (!targetPath || !fs.existsSync(targetPath)) {
  throw new Error('Pass the path of an existing Windows PE executable.');
}

const executable = fs.readFileSync(targetPath);
if (executable.toString('ascii', 0, 2) !== 'MZ') {
  throw new Error(`${targetPath} is not a Windows PE executable.`);
}

const peOffset = executable.readUInt32LE(0x3c);
if (executable.toString('ascii', peOffset, peOffset + 4) !== 'PE\u0000\u0000') {
  throw new Error(`${targetPath} has an invalid PE signature.`);
}

const characteristicsOffset = peOffset + 22;
const currentCharacteristics = executable.readUInt16LE(characteristicsOffset);
const largeAddressAware = 0x20;
executable.writeUInt16LE(currentCharacteristics | largeAddressAware, characteristicsOffset);
fs.writeFileSync(targetPath, executable);

console.log(`Enabled large-address-aware mode: ${targetPath}`);
