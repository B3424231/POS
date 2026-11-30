const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function generateRecoveryCode() {
  return crypto.randomBytes(24).toString('hex').toUpperCase().match(/.{8}/g).join('-');
}

function userRecoveryScope(user) {
  return `user:${user.id}:${String(user.email || '').trim().toLowerCase()}`;
}

function codeDigest(code) {
  const normalized = String(code || '').replace(/[\s-]/g, '').toUpperCase();
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function createRecoveryStore(filePath, now = Date.now) {
  let queue = Promise.resolve();
  const read = () => {
    try {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (data.version !== 1 || !data.codes || typeof data.codes !== 'object') throw new Error('Invalid recovery data.');
      return data;
    } catch (error) {
      if (error.code === 'ENOENT') return { version: 1, codes: {} };
      throw error;
    }
  };
  const write = data => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporaryPath, filePath);
  };
  return {
    issue(scope, code, expiresInMs = 0) {
      const data = read();
      data.codes[scope] = { digest: codeDigest(code), expiresAt: expiresInMs ? now() + expiresInMs : 0, failures: 0, blockedUntil: 0 };
      write(data);
    },
    useCode(scope, code, operation) {
      const run = async () => {
        const data = read();
        const record = data.codes[scope];
        if (record?.blockedUntil > now()) throw new Error('Try again in 15 minutes after too many recovery attempts.');
        const supplied = Buffer.from(codeDigest(code), 'hex');
        const expected = Buffer.from(record?.digest || '0'.repeat(64), 'hex');
        if (!record || (record.expiresAt && record.expiresAt <= now()) || expected.length !== supplied.length || !crypto.timingSafeEqual(supplied, expected)) {
          if (record) {
            record.failures = (record.blockedUntil ? 0 : record.failures) + 1;
            record.blockedUntil = record.failures >= 5 ? now() + 15 * 60 * 1000 : 0;
            write(data);
          }
          throw new Error('Invalid or expired recovery code. Check your account and code.');
        }
        // Consume before the privileged operation. A crash cannot replay a code.
        delete data.codes[scope];
        write(data);
        try {
          return await operation();
        } catch (error) {
          // A rejected database write must not strand the account owner.
          const latest = read();
          if (!latest.codes[scope]) {
            latest.codes[scope] = record;
            write(latest);
          }
          throw error;
        }
      };
      const result = queue.then(run, run);
      queue = result.catch(() => undefined);
      return result;
    },
  };
}

module.exports = { createRecoveryStore, generateRecoveryCode, userRecoveryScope };
