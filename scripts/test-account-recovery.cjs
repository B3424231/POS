const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');
const project = process.env.POS_TEST_PROJECT || path.resolve(__dirname, '..');
const modulePath = path.join(project, 'src/account-recovery.js');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-account-recovery-'));
after(() => {
  assert.ok(path.dirname(scratch) === os.tmpdir());
  fs.rmSync(scratch, { recursive: true, force: true });
});
test('the application provides offline account recovery', () => assert.ok(fs.existsSync(modulePath), 'Account recovery is missing'));
if (fs.existsSync(modulePath)) {
  const { createRecoveryStore, generateRecoveryCode, userRecoveryScope } = require(modulePath);
  const file = path.join(scratch, 'recovery.json');
  let clock = Date.now();
  const store = createRecoveryStore(file, () => clock);
  const user = { id: 'aaaaaaaaaaaaaaa', email: 'cashier@example.test' };
  const scope = userRecoveryScope(user);
  test('codes are random and stored only as hashes', () => {
    const code = generateRecoveryCode();
    assert.match(code, /^[A-F0-9]{8}(?:-[A-F0-9]{8}){5}$/);
    assert.notEqual(code, generateRecoveryCode());
    store.issue(scope, code);
    assert.ok(!fs.readFileSync(file, 'utf8').includes(code.replaceAll('-', '')));
    assert.ok(!fs.readFileSync(file, 'utf8').includes(code));
  });
  test('a code cannot recover a different account', async () => {
    const code = generateRecoveryCode(); store.issue(scope, code);
    let calls = 0;
    await assert.rejects(store.useCode(userRecoveryScope({ ...user, id: 'bbbbbbbbbbbbbbb' }), code, () => { calls++; }), /Invalid or expired/);
    assert.equal(calls, 0);
  });
  test('personal code cannot create an Admin', async () => {
    const code = generateRecoveryCode(); store.issue(scope, code);
    await assert.rejects(store.useCode('owner', code, () => assert.fail('Unexpected authorization')), /Invalid or expired/);
  });
  test('valid codes survive application restart and are used once', async () => {
    const code = generateRecoveryCode(); store.issue(scope, code);
    const restarted = createRecoveryStore(file, () => clock);
    assert.equal(await restarted.useCode(scope, code.toLowerCase(), async () => 'saved'), 'saved');
    await assert.rejects(restarted.useCode(scope, code, () => assert.fail('Code replayed')), /Invalid or expired/);
  });
  test('failed database saves leave the recovery code usable', async () => {
    const code = generateRecoveryCode(); store.issue(scope, code);
    await assert.rejects(store.useCode(scope, code, async () => { throw new Error('Database unavailable'); }), /Database unavailable/);
    assert.equal(await store.useCode(scope, code, async () => 'retried'), 'retried');
  });
  test('concurrent uses cannot reuse a consumed code', async () => {
    const code = generateRecoveryCode(); store.issue(scope, code);
    let calls = 0;
    const use = () => store.useCode(scope, code, async () => { calls++; await new Promise(resolve => setTimeout(resolve, 5)); });
    const results = await Promise.allSettled([use(), use()]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(calls, 1);
  });
  test('owner recovery codes expire', async () => {
    const code = generateRecoveryCode(); store.issue('owner', code, 1000);
    clock += 1001;
    await assert.rejects(store.useCode('owner', code, () => assert.fail('Expired code accepted')), /Invalid or expired/);
  });
  test('five wrong attempts lock recovery across application restarts', async () => {
    const code = generateRecoveryCode(); store.issue(scope, code);
    for (let i = 0; i < 5; i++) await assert.rejects(store.useCode(scope, 'wrong', () => assert.fail()), /Invalid or expired/);
    await assert.rejects(createRecoveryStore(file, () => clock).useCode(scope, code, () => assert.fail()), /Try again/);
    clock += 15 * 60 * 1000 + 1;
    assert.equal(await store.useCode(scope, code, async () => 'unlocked'), 'unlocked');
  });
  test('changing account email invalidates its old code', async () => {
    const code = generateRecoveryCode(); store.issue(scope, code);
    await assert.rejects(store.useCode(userRecoveryScope({ ...user, email: 'other@example.test' }), code, () => assert.fail()), /Invalid or expired/);
  });
}
