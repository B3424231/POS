const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const root = process.env.POS_TEST_PROJECT || path.resolve(__dirname, '..');
const { createRecoveryStore, generateRecoveryCode, userRecoveryScope } = require(path.join(root, 'src/account-recovery.js'));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-auth-integration-'));
const executable = path.join(root, 'pocketbase/pocketbase.exe');
const profile = path.join(scratch, 'profile');
const data = path.join(profile, 'pb_data');
const migrations = path.join(root, 'pb_migrations');
const password = crypto.randomBytes(20).toString('hex');
let child, base, authorization, context, failReset = false;
let checks = 0;
async function check(name, fn) { await fn(); checks++; console.log('PASS:', name); }
async function request(method, route, body, token = authorization) {
  const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10000) });
  const value = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(value.message || 'Request rejected');
  return value;
}
const login = (email, pass = password) => request('POST', '/api/collections/app_users/auth-with-password', { identity: email, password: pass }, '');
async function main() {
  const cli = spawnSync(executable, ['superuser', 'upsert', 'qa@example.test', password, '--dir=' + data, '--migrationsDir=' + migrations], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(cli.status, 0, cli.stderr || cli.stdout);
  const listener = net.createServer(); listener.listen(0, '127.0.0.1'); await once(listener, 'listening');
  const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
  assert.notEqual(port, 8090); base = 'http://127.0.0.1:' + port;
  child = spawn(executable, ['serve', '--http=127.0.0.1:' + port, '--dir=' + data, '--migrationsDir=' + migrations], { windowsHide: true, stdio: 'ignore' });
  for (let i = 0; i < 150; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch {} await new Promise(resolve => setTimeout(resolve, 50)); }
  authorization = (await request('POST', '/api/collections/_superusers/auth-with-password', { identity: 'qa@example.test', password }, '')).token;
  const source = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
  const start = source.indexOf('async function readPocketBaseResponse(');
  const end = source.indexOf('async function requestInternalSuperuserAuthorization(', start);
  const store = createRecoveryStore(path.join(profile, 'account-recovery.json'));
  let saveDialogCount = 0;
  let confirmRegistration = false;
  let registrationConfirmations = 0;
  context = vm.createContext({
    console, fs, path, AbortSignal, Buffer, createRecoveryStore, generateRecoveryCode, userRecoveryScope,
    localAdminRegistrationAvailable:false,localAdminRecoveryEmail:'',localRegistrationTestMode:false,
    accountRecoveryStore: store, app: { getPath: () => profile }, mainWindow: { webContents: { id: 7 } },
    POCKETBASE_HOST: '127.0.0.1', POCKETBASE_PORT: String(port),
    fetch: async (url, options) => {
      assert.equal(new URL(url).origin, base);
      if (failReset && options?.method === 'PATCH') return new Response(JSON.stringify({ message: 'Injected database failure' }), { status: 500 });
      return fetch(url, options);
    },
    assertOwnedPocketBaseService: async () => {}, getInternalSuperuserAuthorization: async () => authorization,
    fetchPocketBaseJson: route => request('GET', route),
    escapePocketBaseFilterString: value => String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"'),
    getRememberedAuthSession: () => null, clearRememberedAuthSession: () => {},
    requireActiveAppUser: async (token, role) => {
      if (!token) throw new Error('Sign in again');
      const { record } = await request('POST', '/api/collections/app_users/auth-refresh', {}, token);
      if (record.status !== 'Active' || (role && record.role !== role)) throw new Error('Admin authorization required');
      return record;
    },
    dialog: { showMessageBox: async () => { registrationConfirmations++; return { response: confirmRegistration ? 0 : 1 }; }, showSaveDialog: async () => { saveDialogCount++; return { filePath: path.join(scratch, 'saved-code.txt') }; } },
  });
  vm.runInContext(source.slice(start, end) + '\nglobalThis.register=registerLocalAppUser;globalThis.reset=resetAppUserPassword;globalThis.saveCode=saveAccountRecoveryCode;', context);
  const registration = { fullname: 'Owner QA', email: 'owner@example.test', password, passwordConfirm: password };
  let first;
  await check('first-run registration still creates the initial Admin', async () => {
    first = (await context.register(registration)).record; assert.equal(first.role, 'Admin');
  });
  await check('canceling local Admin confirmation creates no account', async () => {
    const result = await context.register({ ...registration, email: 'canceled@example.test' });
    assert.equal(result.canceled, true);
    assert.equal((await request('GET', '/api/collections/app_users/records?perPage=1')).totalItems, 1);
    assert.equal(registrationConfirmations, 1);
  });
  const cashier = await request('POST', '/api/collections/app_users/records', { ...registration, email: 'cashier@example.test', role: 'Cashier', status: 'Active' });
  await check('confirmed local registration creates an Admin without a recovery code', async () => {
    confirmRegistration = true;
    try {
      const created = (await context.register({ ...registration, email: 'additional@example.test' })).record;
      assert.equal(created.role, 'Admin');
      assert.equal((await request('GET', '/api/collections/app_users/records?perPage=1')).totalItems, 3);
      assert.equal((await request('GET', '/api/collections/app_users/records/' + cashier.id)).role, 'Cashier');
      await login(created.email);
    } finally { confirmRegistration = false; }
  });
  await check('a supplied old owner code cannot bypass local confirmation', async () => {
    const ownerCode = generateRecoveryCode(); store.issue('owner', ownerCode, 86400000);
    const result = await context.register({ ...registration, email: 'unconfirmed@example.test', recoveryCode: ownerCode });
    assert.equal(result.canceled, true);
    assert.equal((await request('GET', '/api/collections/app_users/records?perPage=1')).totalItems, 3);
  });
  let cashierAuth = await login(cashier.email);
  await check('Cashier cannot export an Admin access code', async () => {
    await assert.rejects(context.saveCode({ authToken: cashierAuth.token, kind: 'owner' }), /Admin/);
    assert.equal(saveDialogCount, 0);
  });
  await check('recovery code export requires an active login', async () => {
    await assert.rejects(context.saveCode({ kind: 'personal' }), /Sign in/);
    assert.equal(saveDialogCount, 0);
  });
  let personal;
  await check('Cashier can save only their own code and no secret enters the renderer response', async () => {
    const result = await context.saveCode({ authToken: cashierAuth.token, kind: 'personal', userId: first.id });
    personal = fs.readFileSync(result.filePath, 'utf8').match(/[A-F0-9]{8}(?:-[A-F0-9]{8}){5}/)[0];
    assert.ok(!JSON.stringify(result).includes(personal));
    assert.ok(fs.readFileSync(result.filePath, 'utf8').includes(cashier.email));
  });
  const reset = { email: cashier.email, recoveryCode: personal, password: password + 'new', passwordConfirm: password + 'new', role: 'Admin', userId: first.id, status: 'Active' };
  await check('personal code cannot reset another account', async () => {
    await assert.rejects(context.reset({ ...reset, email: first.email }), /Invalid or expired/);
    await login(first.email);
  });
  await check('invalid password confirmation leaves the code available', async () => {
    await assert.rejects(context.reset({ ...reset, passwordConfirm: 'mismatch' }), /Passwords must match/);
  });
  await check('failed database reset leaves password unchanged and code available', async () => {
    failReset = true;
    try { await assert.rejects(context.reset(reset), /Injected database failure/); } finally { failReset = false; }
    await login(cashier.email);
  });
  await check('Cashier resets their own password without changing role or another account', async () => {
    assert.equal((await context.reset(reset)).success, true);
    await login(cashier.email, reset.password);
    await assert.rejects(login(cashier.email));
    assert.equal((await request('GET', '/api/collections/app_users/records/' + cashier.id)).role, 'Cashier');
    await login(first.email);
  });
  await check('password reset invalidates existing authentication tokens', async () => {
    await assert.rejects(request('POST', '/api/collections/app_users/auth-refresh', {}, cashierAuth.token));
  });
  await check('password recovery code cannot be reused', async () => {
    await assert.rejects(context.reset(reset), /Invalid or expired/);
  });
  await check('password recovery cannot reactivate a disabled account', async () => {
    const code = generateRecoveryCode(); store.issue(userRecoveryScope(cashier), code);
    await request('PATCH', '/api/collections/app_users/records/' + cashier.id, { status: 'Inactive' });
    await assert.rejects(context.reset({ ...reset, recoveryCode: code }), /Invalid or expired/);
    assert.equal((await request('GET', '/api/collections/app_users/records/' + cashier.id)).status, 'Inactive');
  });
  await check('email input cannot inject a query to select another account', async () => {
    await assert.rejects(context.reset({ ...reset, email: 'x@example.test" || role="Admin' }));
    await login(first.email);
  });
  await check('Admin can save an owner code through their authenticated Profile', async () => {
    const ownerAuth = await login(first.email);
    const result = await context.saveCode({ authToken: ownerAuth.token, kind: 'owner' });
    assert.equal(result.success, true);
  });
  const userManagementStart = source.indexOf('async function listAllAppUsers(');
  const userManagementEnd = source.indexOf('function stopPocketBase(', userManagementStart);
  vm.runInContext(source.slice(userManagementStart, userManagementEnd) + '\nglobalThis.manage=manageAppUser;', context);
  const managed = await request('POST', '/api/collections/app_users/records', {
    username:'managed-staff',fullname:'Managed Staff',email:'managed@example.test',password,passwordConfirm:password,role:'Cashier',status:'Active',
  });
  const adminAuth = await login(first.email);
  const managedPassword = password + '-managed';
  await check('Admin Edit User changes the real password while preserving role and status', async () => {
    await context.manage({action:'update',authToken:adminAuth.token,userId:managed.id,
      data:{username:'managed-staff',password:managedPassword,passwordConfirm:managedPassword,role:'Cashier',status:'Active'}});
    await assert.rejects(login(managed.email));
    const result = await login(managed.email,managedPassword);
    assert.equal(result.record.role,'Cashier');assert.equal(result.record.status,'Active');
  });
  await check('Blank Admin Edit password preserves the existing password', async () => {
    await context.manage({action:'update',authToken:adminAuth.token,userId:managed.id,
      data:{username:'managed-staff',fullname:'Updated Staff',password:'',passwordConfirm:'',role:'Cashier',status:'Active'}});
    await login(managed.email,managedPassword);
  });
  await check('Invalid Admin Edit password is rejected before changing the account', async () => {
    await assert.rejects(context.manage({action:'update',authToken:adminAuth.token,userId:managed.id,
      data:{password:'short',passwordConfirm:'short'}}),/8 characters/);
    await assert.rejects(context.manage({action:'update',authToken:adminAuth.token,userId:managed.id,
      data:{password:managedPassword,passwordConfirm:'mismatched'}}),/match/);
    await login(managed.email,managedPassword);
  });
  await check('Cashier cannot change another account through Admin Edit User', async () => {
    const staffAuth=await login(managed.email,managedPassword);
    await assert.rejects(context.manage({action:'update',authToken:staffAuth.token,userId:first.id,
      data:{password:managedPassword,passwordConfirm:managedPassword}}),/Admin/);
    await login(first.email);
  });
  await check('recovery IPC rejects requests from an unrelated application window', async () => {
    const handlers = {};
    context.ipcMain = { handle: (name, handler) => { handlers[name] = handler; } };
    const s = source.indexOf("  ipcMain.handle('reset-app-user-password'");
    const e = source.indexOf("  ipcMain.handle('get-registration-status'", s);
    vm.runInContext(source.slice(s, e), context);
    for (const handler of Object.values(handlers)) await assert.rejects(handler({ sender: { id: 99 } }, reset), /application window/);
  });
  console.log(`Verified ${checks} isolated PocketBase account recovery workflows.`);
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; }).finally(async () => {
  if (child && child.exitCode === null) { const closed = once(child, 'exit'); child.kill(); await closed; }
  assert.equal(path.dirname(scratch), os.tmpdir()); fs.rmSync(scratch, { recursive: true, force: true });
});
