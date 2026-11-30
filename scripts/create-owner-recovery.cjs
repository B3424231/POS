// Owner maintenance command. Run locally with access to the Windows POS profile.
// Does not reset accounts, create users, or print the secret to the terminal.
const fs = require('node:fs');
const path = require('node:path');
const { createRecoveryStore, generateRecoveryCode } = require('../src/account-recovery');
const args = process.argv.slice(2);
const value = name => args[args.indexOf(name) + 1];
if (!args.includes('--profile') || !args.includes('--output')) {
  console.error('Usage: node scripts/create-owner-recovery.cjs --profile <POS Windows profile> --output <private text file>');
  process.exit(1);
}
const profile = path.resolve(value('--profile'));
const output = path.resolve(value('--output'));
if (!fs.existsSync(path.join(profile, 'pb_data/data.db'))) throw new Error('The selected POS profile has no database.');
const code = generateRecoveryCode();
fs.writeFileSync(output, [
  'Hardware Shop POS - Owner Admin Recovery',
  '',
  'Keep this file private. This one-time code expires in 24 hours.',
  'It authorizes creating a new Admin on this Windows POS profile.',
  '',
  '1. Open the updated POS app.',
  '2. Click Create Admin with recovery code on the login screen.',
  '3. Enter your name, email, password and the owner code below.',
  '4. Click Create Admin. Existing accounts and store data are preserved.',
  '5. After login, open Profile and save your personal password recovery code.',
  '',
  code,
  '',
  'This code can create an Admin; share it only with the store owner.',
  'Staff must use their own personal recovery codes in Forgot password.',
].join('\n'), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
createRecoveryStore(path.join(profile, 'account-recovery.json')).issue('owner', code, 24 * 60 * 60 * 1000);
console.log('One-time Admin recovery instructions saved to: ' + output);
