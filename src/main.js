const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  powerMonitor,
  protocol,
  net,
  safeStorage,
} = require('electron');
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { getDeviceIdentity } = require('./device-identity');
const { createRecoveryStore, generateRecoveryCode, userRecoveryScope } = require('./account-recovery');
const { verifyLicenseDocument } = require('./license-core');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'hardware-pos',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (require('electron-squirrel-startup')) {
  app.quit();
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.primeah-range.construction-supply.pos');
}

const POCKETBASE_HOST = '127.0.0.1';
const POCKETBASE_PORT = '8090';
const BACKUP_PREFERENCES_FILE = 'backup-preferences.json';
const RESTORE_FINALIZATION_JOURNAL_FILE = 'restore-finalization-journal.json';
const PENDING_RENDERER_RECOVERY_FILE = 'pending-renderer-recovery.json';
const LEGACY_ADMIN_RECOVERY_FILE = 'legacy-admin-recovery.json';
const MANUAL_BACKUP_PREFIX = 'hardware-pos-data-backup-';
const AUTOMATIC_BACKUP_PREFIX = 'hardware-pos-auto-backup-';
const PRE_DELETE_BACKUP_PREFIX = 'hardware-pos-pre-delete-backup-';
const BACKUP_FORMAT = 'hardware-pos-full-backup';
const BACKUP_FORMAT_VERSION = 2;
const BACKUP_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const BACKUP_STARTUP_DELAY_MS = 10000;
const BACKUP_SNAPSHOT_TIMEOUT_MS = 10000;
const RESTORE_FINALIZATION_TIMEOUT_MS = 20000;
const MAX_RENDERER_BACKUP_BYTES = 50 * 1024 * 1024;
const MAX_PRINT_PREVIEW_HTML_BYTES = 5 * 1024 * 1024;
const VALID_BACKUP_FREQUENCIES = new Set(['daily', 'weekly']);
const VALID_BACKUP_RETENTION_COUNTS = new Set([7, 30]);
const OFFLINE_LICENSE_FILE = 'offline-license.json';
const MAX_OFFLINE_LICENSE_BYTES = 64 * 1024;
const REMEMBERED_AUTH_FILE = 'remembered-auth-session.bin';
const MAX_REMEMBERED_AUTH_BYTES = 256 * 1024;
const MAX_PERSISTED_SYSTEM_LOGO_LENGTH = 1024 * 1024;
const DEFAULT_BACKUP_PREFERENCES = Object.freeze({
  enabled: false,
  frequency: 'daily',
  retentionCount: 7,
  destinationPath: '',
  lastAttemptAt: '',
  lastSuccessAt: '',
  lastBackupPath: '',
  lastError: '',
  lastTrigger: '',
});

let mainWindow = null;
let pocketBaseProcess = null;
let windowIpcRegistered = false;
let backupPreferencesCache = null;
let backupCheckTimer = null;
let backupStartupTimer = null;
let activeDataOperation = '';
let activeDataOperationPromise = null;
let isAppQuitting = false;
let rendererCloseApproved = false;
let rendererClosePreparationPending = false;
let rendererRestoreApplicationPending = false;
let restoreFinalizationContext = null;
let restoreRollbackPromise = null;
let backupSnapshotRequestSequence = 0;
let appUserRegistrationQueue = Promise.resolve();
let accountRecoveryStore = null;
// Explicit owner testing switch: ignored by packaged applications and consumed once.
const localRegistrationTestMode = !app.isPackaged && process.argv.includes('--allow-local-admin-registration');
let localAdminRegistrationAvailable = localRegistrationTestMode;
const localAdminRecoveryEmail = localRegistrationTestMode
  ? String(process.argv.find(arg => arg.startsWith('--recover-local-admin=')) || '').slice('--recover-local-admin='.length).trim().toLowerCase()
  : '';
if (localRegistrationTestMode) console.log('Local Admin signup enabled for one account in this development session.');
let appUserManagementQueue = Promise.resolve();
let posSaleQueue = Promise.resolve();
const pendingBackupSnapshotRequests = new Map();
const internalSuperuserEmail = 'local-bootstrap@hardware-pos.invalid';
const internalSuperuserPassword = crypto.randomBytes(32).toString('base64url');
const legacySuperuserEmail = 'admin@example.com';
const legacyAppAdminEmail = 'admin@pos.local';
const legacyAppAdminPassword = process.env.POS_LEGACY_ADMIN_PASSWORD || '';
const publicDefaultAdminEmail = 'admin@hardware.local';
const publicDefaultAdminPassword = process.env.POS_PUBLIC_DEFAULT_ADMIN_PASSWORD || '';

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
}

function getLicensePublicKeyPath() {
  const resourceRoot = app.isPackaged ? process.resourcesPath : process.cwd();
  return path.join(resourceRoot, 'assets', 'license-public-key.pem');
}

function getOfflineLicensePath() {
  return path.join(app.getPath('userData'), OFFLINE_LICENSE_FILE);
}

function getOfflineLicenseStatus() {
  const identity = getDeviceIdentity(app.getPath('userData'));
  return {
    valid: true,
    state: 'valid',
    message: 'License bypassed (development / unrestricted mode).',
    deviceLabel: identity.deviceLabel,
    computerName: identity.computerName,
    requestCode: identity.requestCode,
    licenseId: 'UNRESTRICTED-DEVELOPMENT-LICENSE',
    customer: 'Hardware Supply POS Evaluation',
    licenseType: 'perpetual',
    issuedAt: new Date().toISOString(),
    expiresAt: '',
    features: ['all'],
  };
}

function installOfflineLicenseDocument(sourcePath) {
  const identity = getDeviceIdentity(app.getPath('userData'));
  const publicKeyPath = getLicensePublicKeyPath();
  if (!fs.existsSync(publicKeyPath)) {
    throw new Error('The application license verification key is missing.');
  }
  const stat = fs.statSync(sourcePath);
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_OFFLINE_LICENSE_BYTES) {
    throw new Error('The selected license file is invalid or too large.');
  }
  let document;
  try {
    document = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  } catch {
    throw new Error('The selected file is not a valid license document.');
  }
  const verification = verifyLicenseDocument(
    document,
    fs.readFileSync(publicKeyPath, 'utf8'),
    identity.deviceId,
  );
  if (!verification.valid) {
    throw new Error(verification.message || 'The selected license is not valid.');
  }
  const destinationPath = getOfflineLicensePath();
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  const temporaryPath = `${destinationPath}.tmp-${process.pid}`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(document, null, 2)}\n`, {
    encoding: 'utf8',
    flag: 'wx',
  });
  fs.renameSync(temporaryPath, destinationPath);
  return getOfflineLicenseStatus();
}

function getRememberedAuthPath() {
  return path.join(app.getPath('userData'), REMEMBERED_AUTH_FILE);
}

function normalizeRememberedAuthSession(value = {}) {
  const token = String(value?.token || '').trim();
  const sourceUser = value?.user && typeof value.user === 'object' ? value.user : {};
  const id = String(sourceUser.id || '').trim();
  if (!token || token.length > 64 * 1024 || !/^[a-z0-9]{15}$/.test(id)) {
    throw new Error('The remembered login session is invalid.');
  }

  const user = {
    id,
    username: String(sourceUser.username || '').slice(0, 160),
    email: String(sourceUser.email || '').slice(0, 254),
    fullname: String(sourceUser.fullname || '').slice(0, 160),
    phone: String(sourceUser.phone || '').slice(0, 40),
    role: sourceUser.role === 'Cashier' ? 'Cashier' : 'Admin',
    status: sourceUser.status === 'Inactive' ? 'Inactive' : 'Active',
    lastLogin: String(sourceUser.lastLogin || '').slice(0, 80),
  };

  return {
    version: 1,
    token,
    user,
    savedAt: new Date().toISOString(),
  };
}

function clearRememberedAuthSession() {
  fs.rmSync(getRememberedAuthPath(), { force: true });
  return { success: true };
}

function saveRememberedAuthSession(value = {}) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Secure Remember Me storage is unavailable on this computer.');
  }

  const session = normalizeRememberedAuthSession(value);
  const encrypted = safeStorage.encryptString(JSON.stringify(session));
  if (!encrypted.length || encrypted.length > MAX_REMEMBERED_AUTH_BYTES) {
    throw new Error('The remembered login session is too large.');
  }

  const destinationPath = getRememberedAuthPath();
  const temporaryPath = `${destinationPath}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  try {
    fs.rmSync(temporaryPath, { force: true });
    fs.writeFileSync(temporaryPath, encrypted, { flag: 'wx' });
    fs.rmSync(destinationPath, { force: true });
    fs.renameSync(temporaryPath, destinationPath);
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }

  return { success: true, savedAt: session.savedAt };
}

function getRememberedAuthSession() {
  const rememberedPath = getRememberedAuthPath();
  if (!fs.existsSync(rememberedPath)) return null;
  if (!safeStorage.isEncryptionAvailable()) return null;

  try {
    const stat = fs.statSync(rememberedPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_REMEMBERED_AUTH_BYTES) {
      throw new Error('The remembered login file has an invalid size.');
    }
    const decrypted = safeStorage.decryptString(fs.readFileSync(rememberedPath));
    const parsed = JSON.parse(decrypted);
    return normalizeRememberedAuthSession(parsed);
  } catch (error) {
    console.warn('The remembered login session could not be restored:', error.message);
    clearRememberedAuthSession();
    return null;
  }
}

function isValidPersistedSystemLogo(value) {
  return typeof value === 'string'
    && value.length <= MAX_PERSISTED_SYSTEM_LOGO_LENGTH
    && /^data:image\/(?:png|jpe?g|webp);base64,[a-z0-9+/=\r\n]+$/i.test(value);
}

async function getPersistedSystemLogo() {
  await assertOwnedPocketBaseService();
  const authorization = await getInternalSuperuserAuthorization();
  const filter = encodeURIComponent('key = "businessInfo"');
  const result = await fetchPocketBaseJson(
    `/api/collections/app_settings/records?page=1&perPage=1&filter=${filter}`,
    authorization,
  );
  const logoDataUrl = String(result.items?.[0]?.value?.logoDataUrl || '');
  return {
    logoDataUrl: isValidPersistedSystemLogo(logoDataUrl) ? logoDataUrl : '',
  };
}

function getPocketBasePaths() {
  const resourcesPath = app.isPackaged ? process.resourcesPath : process.cwd();
  const dataPath = path.join(app.getPath('userData'), 'pb_data');

  return {
    exePath: path.join(resourcesPath, 'pocketbase', 'pocketbase.exe'),
    dataPath,
    migrationsPath: path.join(resourcesPath, 'pb_migrations'),
    legacyDevDataPath: path.join(process.cwd(), 'pb_data'),
  };
}

function getAppIconPath() {
  const iconRoot = app.isPackaged ? process.resourcesPath : app.getAppPath();
  const windowsIcon = path.join(iconRoot, 'assets', 'app-icon.ico');
  if (process.platform === 'win32' && fs.existsSync(windowsIcon)) return windowsIcon;
  return path.join(iconRoot, 'assets', 'app-icon.png');
}

function ensurePocketBaseDataDir(dataPath, legacyDevDataPath) {
  if (!app.isPackaged && !fs.existsSync(dataPath) && fs.existsSync(legacyDevDataPath)) {
    fs.cpSync(legacyDevDataPath, dataPath, { recursive: true });
    return;
  }

  fs.mkdirSync(dataPath, { recursive: true });
}

function isPocketBaseChildAlive(childProcess = pocketBaseProcess) {
  return Boolean(
    childProcess
    && childProcess.exitCode === null
    && childProcess.signalCode === null
    && !childProcess.killed,
  );
}

function startPocketBase() {
  if (isPocketBaseChildAlive()) {
    return true;
  }
  if (pocketBaseProcess && !isPocketBaseChildAlive()) {
    pocketBaseProcess = null;
  }

  const { exePath, dataPath, migrationsPath, legacyDevDataPath } = getPocketBasePaths();

  if (!fs.existsSync(exePath)) {
    throw new Error(`PocketBase executable not found: ${exePath}`);
  }

  ensurePocketBaseDataDir(dataPath, legacyDevDataPath);
  prepareInternalSuperuser(exePath, dataPath);

  const args = [
    'serve',
    `--http=${POCKETBASE_HOST}:${POCKETBASE_PORT}`,
    `--dir=${dataPath}`,
    `--migrationsDir=${migrationsPath}`,
    app.isPackaged
      ? '--origins=hardware-pos://app'
      : '--origins=null,http://localhost:3000,http://127.0.0.1:3000',
  ];

  const childProcess = spawn(exePath, args, {
    cwd: path.dirname(exePath),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
  });
  pocketBaseProcess = childProcess;

  childProcess.stdout?.on('data', (data) => {
    console.log(`[PocketBase] ${data}`);
  });

  childProcess.stderr?.on('data', (data) => {
    console.error(`[PocketBase Error] ${data}`);
  });

  childProcess.on('error', (error) => {
    console.error('Unable to start PocketBase:', error);
    if (pocketBaseProcess === childProcess) {
      pocketBaseProcess = null;
    }
  });

  childProcess.on('exit', (code, signal) => {
    if (code !== 0 && code !== null) {
      console.error(`PocketBase exited with code ${code}.`);
    }

    if (signal) {
      console.error(`PocketBase exited with signal ${signal}.`);
    }

    if (pocketBaseProcess === childProcess) {
      pocketBaseProcess = null;
    }
  });

  return true;
}

function getPocketBaseCliError(result, fallbackMessage) {
  return String(
    result?.stderr
    || result?.stdout
    || result?.error?.message
    || fallbackMessage,
  ).trim();
}

function prepareInternalSuperuser(exePath, dataPath) {
  // Remove the superuser created by obsolete project setup instructions. Its
  // password was public, so retaining the record would expose the entire DB.
  const deleteResult = spawnSync(
    exePath,
    ['superuser', 'delete', legacySuperuserEmail, `--dir=${dataPath}`],
    {
      cwd: path.dirname(exePath),
      windowsHide: true,
      encoding: 'utf8',
      shell: false,
    },
  );
  if (deleteResult.status !== 0 && deleteResult.status !== 1) {
    console.error(
      'Legacy PocketBase superuser cleanup failed:',
      getPocketBaseCliError(deleteResult, `exit ${deleteResult.status}`),
    );
  }

  const bootstrapResult = spawnSync(
    exePath,
    [
      'superuser',
      'upsert',
      internalSuperuserEmail,
      internalSuperuserPassword,
      `--dir=${dataPath}`,
    ],
    {
      cwd: path.dirname(exePath),
      windowsHide: true,
      encoding: 'utf8',
      shell: false,
    },
  );
  if (bootstrapResult.status !== 0) {
    throw new Error(
      'Unable to prepare the local account bootstrap service: '
      + getPocketBaseCliError(bootstrapResult, `exit ${bootstrapResult.status}`),
    );
  }
}

async function waitForPocketBaseHealth(timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isPocketBaseHealthReachable(800)) return;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('The local database is not ready. Wait a moment and try again.');
}

async function readPocketBaseResponse(response, fallbackMessage) {
  let body = null;
  try {
    body = await response.json();
  } catch (_) {
    body = null;
  }
  if (!response.ok) {
    const fieldMessage = body?.data
      ? Object.values(body.data).map(value => value?.message).find(Boolean)
      : '';
    throw new Error(fieldMessage || body?.message || fallbackMessage);
  }
  return body;
}

async function registerLocalAppUser(payload = {}) {
  await assertOwnedPocketBaseService();

  const fullname = String(payload.fullname || '').trim();
  const email = String(payload.email || '').trim().toLowerCase();
  const phone = String(payload.phone || '').trim();
  const password = String(payload.password || '');
  const passwordConfirm = String(payload.passwordConfirm || '');

  if (!fullname || fullname.length > 160) {
    throw new Error('Enter a valid full name.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address.');
  }
  if (phone && !/^\d{11}$/.test(phone)) {
    throw new Error('Phone number must contain exactly 11 digits.');
  }
  if (password.length < 8 || password !== passwordConfirm) {
    throw new Error('Passwords must match and contain at least 8 characters.');
  }

  const authorization = await getInternalSuperuserAuthorization();

  const usersResponse = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/records?page=1&perPage=1`,
    {
      headers: { Authorization: authorization },
      signal: AbortSignal.timeout(5000),
    },
  );
  const users = await readPocketBaseResponse(
    usersResponse,
    'The account list could not be checked.',
  );
  const hasExistingAccounts = Number(users.totalItems || 0) !== 0;
  const createAdmin = async () => {
    const role = 'Admin';

    const createResponse = await fetch(
      `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/records`,
      {
        method: 'POST',
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username: email,
          email,
          password,
          passwordConfirm,
          fullname,
          phone,
          role,
          status: 'Active',
        }),
        signal: AbortSignal.timeout(5000),
      },
    );
    if (createResponse.status === 400) {
      const body = await createResponse.clone().json().catch(() => ({}));
      const duplicate = ['email', 'username'].some(field => /unique/i.test(
        String(body?.data?.[field]?.code || '') + ' ' + String(body?.data?.[field]?.message || ''),
      ));
      if (duplicate) throw new Error('This email is already registered. Sign in, or use a different email to create a new Admin.');
    }
    const record = await readPocketBaseResponse(
      createResponse,
      'Account could not be created. The email may already be registered.',
    );
    return { record, assignedRole: role };
  };
  if (localAdminRegistrationAvailable) {
    if (localAdminRecoveryEmail && email === localAdminRecoveryEmail) {
      const filter = encodeURIComponent('email = "' + escapePocketBaseFilterString(email) + '"');
      const matches = await fetchPocketBaseJson('/api/collections/app_users/records?perPage=1&filter=' + filter, authorization);
      const existing = matches.items?.[0];
      if (existing) {
        if (existing.role !== 'Admin' || existing.status !== 'Active' || !phone || phone !== String(existing.phone || '')) {
          throw new Error('This email is already registered. Enter the registered phone number for your active Admin account, or use a different email.');
        }
        const confirmation = await dialog.showMessageBox(mainWindow, {
          type: 'question', title: 'Existing Admin Account',
          message: 'An Admin account already exists for this email.',
          detail: email + '\n\nReplace its password with the password you entered and sign in? Existing account details, inventory and transactions will be preserved.',
          buttons: ['Reset Password and Sign In', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
        });
        if (confirmation.response !== 0) return { canceled: true };
        const update = await fetch(
          'http://' + POCKETBASE_HOST + ':' + POCKETBASE_PORT + '/api/collections/app_users/records/' + existing.id,
          { method: 'PATCH', headers: { Authorization: authorization, 'Content-Type': 'application/json' },
            body: JSON.stringify({ password, passwordConfirm }), signal: AbortSignal.timeout(5000) },
        );
        const record = await readPocketBaseResponse(update, 'The Admin password could not be updated.');
        localAdminRegistrationAvailable = false;
        return { record, assignedRole: 'Admin', recoveredExistingAdmin: true };
      }
    }
    const result = await createAdmin();
    localAdminRegistrationAvailable = false;
    return result;
  }
  if (hasExistingAccounts) {
    const confirmation = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: 'Create Another Administrator',
      message: 'Create an Admin account for ' + fullname + '?',
      detail: email + '\n\nThis account will have full access to this POS. Existing accounts, inventory and transactions will be preserved.',
      buttons: ['Create Admin', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (confirmation.response !== 0) return { canceled: true };
  }
  return createAdmin();
}

function getAccountRecoveryStore() {
  if (!accountRecoveryStore) {
    accountRecoveryStore = createRecoveryStore(path.join(app.getPath('userData'), 'account-recovery.json'));
  }
  return accountRecoveryStore;
}

async function resetAppUserPassword(payload = {}) {
  await assertOwnedPocketBaseService();
  const email = String(payload.email || '').trim().toLowerCase();
  const password = String(payload.password || '');
  const passwordConfirm = String(payload.passwordConfirm || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter your account email address.');
  if (password.length < 8 || password !== passwordConfirm) {
    throw new Error('Passwords must match and contain at least 8 characters.');
  }
  const authorization = await getInternalSuperuserAuthorization();
  const filter = encodeURIComponent('email = "' + escapePocketBaseFilterString(email) + '"');
  const users = await fetchPocketBaseJson(
    '/api/collections/app_users/records?perPage=1&filter=' + filter, authorization,
  );
  const user = users.items?.[0];
  if (!user || user.status !== 'Active') {
    throw new Error('Invalid or expired recovery code. Check your account and code.');
  }
  const result = await getAccountRecoveryStore().useCode(userRecoveryScope(user), payload.recoveryCode, async () => {
    const response = await fetch(
      `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/records/${user.id}`,
      {
        method: 'PATCH',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, passwordConfirm }),
        signal: AbortSignal.timeout(5000),
      },
    );
    await readPocketBaseResponse(response, 'The password could not be reset.');
    return { success: true, email: user.email };
  });
  try {
    if (getRememberedAuthSession()?.user?.id === user.id) clearRememberedAuthSession();
  } catch (error) { console.error('Remembered login could not be cleared after password reset.'); }
  return result;
}

async function saveAccountRecoveryCode(payload = {}) {
  const owner = payload.kind === 'owner';
  const user = await requireActiveAppUser(payload.authToken, owner ? 'Admin' : '');
  const result = await dialog.showSaveDialog(mainWindow, {
    title: owner ? 'Save Admin access recovery code' : 'Save my password recovery code',
    defaultPath: path.join(app.getPath('documents'), owner ? 'POS Admin Recovery.txt' : 'POS Password Recovery.txt'),
    filters: [{ name: 'Recovery code', extensions: ['txt'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  const code = generateRecoveryCode();
  const purpose = owner
    ? 'Use this one-time owner code in Create account to add a new Admin. Expires in 24 hours.'
    : `Account: ${user.email}\nUse this one-time code in Forgot password. Save a new code after using it.`;
  fs.writeFileSync(result.filePath, `Hardware Shop POS recovery\n${purpose}\n\n${code}\n\nKeep this file private. A new code replaces your previous code.\n`, { encoding: 'utf8', mode: 0o600 });
  getAccountRecoveryStore().issue(owner ? 'owner' : userRecoveryScope(user), code, owner ? 24 * 60 * 60 * 1000 : 0);
  return { success: true, filePath: result.filePath };
}

async function requestInternalSuperuserAuthorization() {
  const response = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/_superusers/auth-with-password`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identity: internalSuperuserEmail,
        password: internalSuperuserPassword,
      }),
      signal: AbortSignal.timeout(5000),
    },
  );
  const auth = await readPocketBaseResponse(
    response,
    'The secure local database service could not authenticate.',
  );
  return `Bearer ${auth.token}`;
}

async function getInternalSuperuserAuthorization(options = {}) {
  const repairOnFailure = options.repairOnFailure !== false;
  try {
    return await requestInternalSuperuserAuthorization();
  } catch (error) {
    if (!repairOnFailure || !isPocketBaseChildAlive()) {
      throw error;
    }

    try {
      const { exePath, dataPath } = getPocketBasePaths();
      prepareInternalSuperuser(exePath, dataPath);
      await new Promise(resolve => setTimeout(resolve, 150));
      return await requestInternalSuperuserAuthorization();
    } catch (repairError) {
      console.error('PocketBase internal account repair failed:', repairError);
      throw new Error(
        'The POS reached PocketBase, but the local database account could not be verified. '
        + 'Close other PocketBase windows or restart the computer, then open only the POS.',
      );
    }
  }
}

async function assertOwnedPocketBaseService() {
  const trackedProcess = pocketBaseProcess;
  if (!isPocketBaseChildAlive(trackedProcess)) {
    throw new Error('The local database service is not running. Restart the application.');
  }

  // Authenticating with the per-run credential proves that the HTTP endpoint is
  // backed by the database process spawned by this Electron instance, rather
  // than an unrelated process that happened to bind the same localhost port.
  await getInternalSuperuserAuthorization();
  await new Promise(resolve => setTimeout(resolve, 50));
  if (pocketBaseProcess !== trackedProcess || !isPocketBaseChildAlive(trackedProcess)) {
    throw new Error('The local database service stopped unexpectedly. Restart the application.');
  }
  return trackedProcess;
}

function getLegacyAdminRecoveryPath() {
  return path.join(app.getPath('userData'), LEGACY_ADMIN_RECOVERY_FILE);
}

function isRecoverablePublicAdminEmail(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  return normalizedEmail === legacyAppAdminEmail || normalizedEmail === publicDefaultAdminEmail;
}

function readLegacyAdminRecoveryMarker() {
  try {
    const value = JSON.parse(fs.readFileSync(getLegacyAdminRecoveryPath(), 'utf8'));
    if (
      value?.version === 1
      && /^[a-z0-9]{15}$/.test(String(value.userId || ''))
      && isRecoverablePublicAdminEmail(value.email)
    ) {
      return value;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Legacy Admin recovery marker could not be read:', error);
    }
  }
  return null;
}

function writeLegacyAdminRecoveryMarker(userId, email = legacyAppAdminEmail) {
  if (!isRecoverablePublicAdminEmail(email)) {
    throw new Error('The Admin recovery account is invalid.');
  }
  const markerPath = getLegacyAdminRecoveryPath();
  const temporaryPath = `${markerPath}.${process.pid}.tmp`;
  const marker = {
    version: 1,
    userId,
    email: String(email).trim().toLowerCase(),
    createdAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(markerPath), { recursive: true });
  fs.writeFileSync(temporaryPath, JSON.stringify(marker, null, 2), 'utf8');
  fs.renameSync(temporaryPath, markerPath);
  return marker;
}

async function hardenLegacyAppAdminCredential() {
  if (!legacyAppAdminPassword) return false;
  const authorization = await getInternalSuperuserAuthorization();
  const filter = encodeURIComponent(`email = "${legacyAppAdminEmail}"`);
  const result = await fetchPocketBaseJson(
    `/api/collections/app_users/records?page=1&perPage=1&filter=${filter}`,
    authorization,
  );
  const legacyUser = result.items?.[0];
  if (!legacyUser) return false;

  const legacyAuthResponse = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/auth-with-password`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identity: legacyAppAdminEmail,
        password: legacyAppAdminPassword,
      }),
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!legacyAuthResponse.ok) return Boolean(readLegacyAdminRecoveryMarker());
  legacyAuthResponse.body?.cancel?.();

  // Persist the recovery marker first. If the following update is interrupted,
  // the app can still offer the local-only recovery flow on the next launch.
  writeLegacyAdminRecoveryMarker(legacyUser.id);
  const replacementPassword = crypto.randomBytes(32).toString('base64url');
  const response = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/records/${legacyUser.id}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        password: replacementPassword,
        passwordConfirm: replacementPassword,
        role: 'Admin',
        status: 'Inactive',
      }),
      signal: AbortSignal.timeout(5000),
    },
  );
  await readPocketBaseResponse(
    response,
    'The public legacy Admin credential could not be disabled safely.',
  );
  return true;
}

async function hardenPublicDefaultAdminCredential() {
  if (!publicDefaultAdminPassword) return false;
  const authorization = await getInternalSuperuserAuthorization();
  const filter = encodeURIComponent(`email = "${publicDefaultAdminEmail}"`);
  const result = await fetchPocketBaseJson(
    `/api/collections/app_users/records?page=1&perPage=1&filter=${filter}`,
    authorization,
  );
  const publicDefaultUser = result.items?.[0];
  if (!publicDefaultUser) return false;

  const publicAuthResponse = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/auth-with-password`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identity: publicDefaultAdminEmail,
        password: publicDefaultAdminPassword,
      }),
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!publicAuthResponse.ok) return Boolean(readLegacyAdminRecoveryMarker());
  publicAuthResponse.body?.cancel?.();

  // Preserve an explicit, local-only recovery path before disabling the known
  // credential. This keeps existing installations recoverable without leaving
  // a shared password active or deleting any operational records.
  writeLegacyAdminRecoveryMarker(publicDefaultUser.id, publicDefaultAdminEmail);
  const replacementPassword = crypto.randomBytes(32).toString('base64url');
  const response = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/records/${publicDefaultUser.id}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        password: replacementPassword,
        passwordConfirm: replacementPassword,
        role: 'Admin',
        status: 'Inactive',
      }),
      signal: AbortSignal.timeout(5000),
    },
  );
  await readPocketBaseResponse(
    response,
    'The public default Admin credential could not be disabled safely.',
  );
  return true;
}

async function getLegacyAdminRecoveryStatus() {
  const marker = readLegacyAdminRecoveryMarker();
  if (!marker) return { required: false };
  await assertOwnedPocketBaseService();
  const authorization = await getInternalSuperuserAuthorization();
  try {
    const user = await fetchPocketBaseJson(
      `/api/collections/app_users/records/${marker.userId}`,
      authorization,
    );
    if (String(user.email || '').toLowerCase() !== String(marker.email || '').toLowerCase()) {
      throw new Error('The recovery account no longer matches.');
    }
    return { required: true, email: marker.email };
  } catch (error) {
    fs.rmSync(getLegacyAdminRecoveryPath(), { force: true });
    return { required: false };
  }
}

async function completeLegacyAdminRecovery(payload = {}) {
  const marker = readLegacyAdminRecoveryMarker();
  if (!marker) throw new Error('No legacy Admin recovery is pending.');
  await assertOwnedPocketBaseService();
  const password = String(payload.password || '');
  const passwordConfirm = String(payload.passwordConfirm || '');
  if (password.length < 12 || password !== passwordConfirm) {
    throw new Error('Passwords must match and contain at least 12 characters.');
  }
  if (password === legacyAppAdminPassword || password === publicDefaultAdminPassword) {
    throw new Error('Choose a new password that is not a previous public default.');
  }
  const authorization = await getInternalSuperuserAuthorization();
  const user = await fetchPocketBaseJson(
    `/api/collections/app_users/records/${marker.userId}`,
    authorization,
  );
  if (String(user.email || '').toLowerCase() !== String(marker.email || '').toLowerCase()) {
    throw new Error('The legacy Admin account no longer matches this recovery request.');
  }
  const response = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/records/${marker.userId}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        password,
        passwordConfirm,
        role: 'Admin',
        status: 'Active',
      }),
      signal: AbortSignal.timeout(5000),
    },
  );
  await readPocketBaseResponse(response, 'The legacy Admin password could not be replaced.');
  fs.rmSync(getLegacyAdminRecoveryPath(), { force: true });
  return { success: true, email: marker.email };
}

async function requireActiveAppUser(authToken, requiredRole = '') {
  await assertOwnedPocketBaseService();
  const token = String(authToken || '').trim();
  if (!token) throw new Error('Sign in again before performing this action.');
  const response = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/auth-refresh`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    },
  );
  const result = await readPocketBaseResponse(
    response,
    'Your session is no longer valid. Sign in again.',
  );
  const user = result.record;
  if (!user || String(user.status || '').toLowerCase() !== 'active') {
    throw new Error('This account is inactive.');
  }
  if (requiredRole && String(user.role || '').toLowerCase() !== requiredRole.toLowerCase()) {
    throw new Error(`${requiredRole} access is required for this action.`);
  }
  return user;
}

async function fetchPocketBaseJson(pathname, authorization) {
  const response = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}${pathname}`,
    {
      headers: { Authorization: authorization },
      signal: AbortSignal.timeout(5000),
    },
  );
  return readPocketBaseResponse(response, 'The local database request failed.');
}

async function listAllPocketBaseRecordIds(collectionName, authorization) {
  const ids = [];
  let page = 1;
  while (true) {
    const result = await fetchPocketBaseJson(
      `/api/collections/${encodeURIComponent(collectionName)}/records?page=${page}&perPage=200`,
      authorization,
    );
    ids.push(...(result.items || []).map(record => String(record.id || '')).filter(Boolean));
    if (page >= Number(result.totalPages || 1)) break;
    page += 1;
  }
  return ids;
}

async function deletePocketBaseRecords(collectionName, recordIds, authorization) {
  let deletedCount = 0;
  for (let offset = 0; offset < recordIds.length; offset += 100) {
    const chunk = recordIds.slice(offset, offset + 100);
    const response = await fetch(
      `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/batch`,
      {
        method: 'POST',
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: chunk.map(recordId => ({
            method: 'DELETE',
            url: `/api/collections/${collectionName}/records/${recordId}`,
          })),
        }),
        signal: AbortSignal.timeout(12000),
      },
    );
    const batch = await readPocketBaseResponse(
      response,
      `Records from ${collectionName} could not be deleted.`,
    );
    const failedRequest = Array.isArray(batch)
      ? batch.find(item => Number(item?.status || 0) < 200 || Number(item?.status || 0) >= 300)
      : null;
    if (failedRequest) {
      const detail = failedRequest.body?.message || failedRequest.body?.data
        || `PocketBase returned status ${failedRequest.status}.`;
      throw new Error(`Records from ${collectionName} could not be deleted. ${detail}`);
    }
    deletedCount += chunk.length;
  }
  return deletedCount;
}

function escapePocketBaseFilterString(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

async function findTransactionByNumber(transactionNo, authorization) {
  const filter = encodeURIComponent(
    `transactionNo = "${escapePocketBaseFilterString(transactionNo)}"`,
  );
  const result = await fetchPocketBaseJson(
    `/api/collections/transactions/records?page=1&perPage=1&filter=${filter}`,
    authorization,
  );
  return result.items?.[0] || null;
}

function parseStoredTransactionItems(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

const POS_SALE_EPSILON = 0.000001;
const POS_STOCK_QUANTITY_SCALE = 1000000;
const POS_CURRENCY_SCALE = 100;

function getPosStoreDate(value = new Date()) {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return '';
  return new Date(timestamp + (8 * 60 * 60 * 1000)).toISOString().slice(0, 10);
}

function validatePosCalendarDate(value, label = 'Sale date') {
  const date = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`${label} must be a valid calendar date.`);
  }
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`${label} must be a valid calendar date.`);
  }
  return date;
}

function makePosSaleTimestamp(date, now = new Date()) {
  return date === getPosStoreDate(now)
    ? now.toISOString()
    : new Date(`${date}T00:00:00.000+08:00`).toISOString();
}

function getPosTransactionSaleDate(transaction) {
  const metadata = parseStoredTransactionItems(transaction?.items)[0] || {};
  if (metadata.saleDate) {
    try { return validatePosCalendarDate(metadata.saleDate); } catch (_) {}
  }
  const value = transaction?.occurredAt || transaction?.recordedAt
    || metadata.recordedAt || transaction?.created;
  return value ? getPosStoreDate(value) : '';
}

function getPosTransactionRecordedAt(transaction) {
  const metadata = parseStoredTransactionItems(transaction?.items)[0] || {};
  for (const value of [transaction?.recordedAt, metadata.recordedAt, transaction?.created]) {
    if (value && Number.isFinite(new Date(value).getTime())) return new Date(value).toISOString();
  }
  return '';
}

function normalizePosSaleUnit(value) {
  const normalized = String(value || '').trim().toLowerCase();
  const aliases = {
    pc: 'piece',
    pcs: 'piece',
    piece: 'piece',
    pieces: 'piece',
    kg: 'kilogram',
    kgs: 'kilogram',
    kilo: 'kilogram',
    kilos: 'kilogram',
    kilogram: 'kilogram',
    kilograms: 'kilogram',
    m: 'meter',
    meter: 'meter',
    meters: 'meter',
    metre: 'meter',
    metres: 'meter',
    pk: 'pack',
    pkt: 'pack',
    pack: 'pack',
    packs: 'pack',
    gal: 'gallon',
    gals: 'gallon',
    gallon: 'gallon',
    gallons: 'gallon',
  };
  return aliases[normalized] || normalized;
}

function roundPosStockQuantity(value) {
  return Math.round(Number(value) * POS_STOCK_QUANTITY_SCALE) / POS_STOCK_QUANTITY_SCALE;
}

function roundPosCurrency(value) {
  return Math.round((Number(value) + Number.EPSILON) * POS_CURRENCY_SCALE)
    / POS_CURRENCY_SCALE;
}

function resolvePosSaleLine(product, submittedItem, quantity) {
  const productName = String(product?.name || 'Product');
  const baseUnit = normalizePosSaleUnit(product?.unit || 'piece') || 'piece';
  const submittedUnit = String(
    submittedItem?.saleUnit || submittedItem?.unit || '',
  ).trim();
  const saleUnit = normalizePosSaleUnit(submittedUnit) || baseUnit;

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error(`"${productName}" has an invalid sale quantity.`);
  }

  let stockQuantityPerSaleUnit = 1;
  let currentUnitCost = Number(product?.wholesalePrice ?? 0);

  const isLooseSubUnit = saleUnit !== baseUnit;
  if (isLooseSubUnit) {
    const piecePrice = Number(product?.piecePrice ?? 0);
    const conversionRatio = Number(product?.kgPerPiece ?? 0);
    if (
      !Number.isFinite(piecePrice)
      || piecePrice <= 0
      || !Number.isFinite(conversionRatio)
      || conversionRatio <= 0
    ) {
      throw new Error(
        `"${productName}" does not have a valid sub-unit price and conversion ratio.`,
      );
    }

    stockQuantityPerSaleUnit = conversionRatio >= 1 ? (1 / conversionRatio) : conversionRatio;
    currentUnitCost = Number.isFinite(currentUnitCost)
      ? currentUnitCost * stockQuantityPerSaleUnit
      : 0;
  }

  // Determine standard expected catalog price based on Wholesale vs Retail & Sub-unit
  const isWholesale = Boolean(
    submittedItem?.isWholesale
    || String(submittedItem?.saleType || '').toLowerCase() === 'wholesale',
  );
  let catalogPrice = 0;
  if (isWholesale && Number(product?.wholesalePrice || 0) > 0) {
    catalogPrice = Number(product.wholesalePrice);
  } else if (isLooseSubUnit) {
    catalogPrice = Number(product?.piecePrice ?? 0);
  } else {
    catalogPrice = Number(product?.price ?? 0);
  }

  const isPriceOverridden = Boolean(submittedItem?.isPriceOverridden);
  const submittedPrice = Number(submittedItem?.price);

  let currentPrice = catalogPrice;
  if (isPriceOverridden) {
    if (!Number.isFinite(submittedPrice) || submittedPrice < 0) {
      throw new Error(`"${productName}" has an invalid overridden price.`);
    }
    currentPrice = submittedPrice;
  }

  if (!Number.isFinite(currentPrice) || currentPrice < 0) {
    throw new Error(`"${productName}" has an invalid selling price.`);
  }
  if (!Number.isFinite(currentUnitCost) || currentUnitCost < 0) {
    currentUnitCost = 0;
  }

  const stockQty = roundPosStockQuantity(quantity * stockQuantityPerSaleUnit);
  if (!Number.isFinite(stockQty) || stockQty <= 0) {
    throw new Error(`"${productName}" has an invalid stock conversion.`);
  }

  return {
    saleUnit,
    baseUnit,
    currentPrice,
    catalogPrice,
    isWholesale,
    isPriceOverridden,
    currentUnitCost,
    stockQty,
  };
}

function assertExistingSaleMatches(existing, expected) {
  const actor = String(expected.cashier || '');
  const existingSubtotal = (
    existing.subtotal === undefined
    || existing.subtotal === null
    || existing.subtotal === ''
  )
    ? Number(existing.total || 0)
    : Number(existing.subtotal);
  const sameScalarValues = (
    String(existing.cashier || '') === actor
    && String(existing.customer || '') === String(expected.customer || '')
    && String(existing.method || '') === String(expected.method || '')
    && Math.abs(existingSubtotal - Number(expected.subtotal || 0)) <= POS_SALE_EPSILON
    && Math.abs(
      Number(existing.discountPercent || 0) - Number(expected.discountPercent || 0)
    ) <= POS_SALE_EPSILON
    && Math.abs(
      Number(existing.discountAmount || 0) - Number(expected.discountAmount || 0)
    ) <= POS_SALE_EPSILON
    && Math.abs(
      Number(existing.deliveryFee || 0) - Number(expected.deliveryFee || 0)
    ) <= POS_SALE_EPSILON
    && Math.abs(Number(existing.total || 0) - Number(expected.total || 0)) <= POS_SALE_EPSILON
    && Math.abs(Number(existing.payment || 0) - Number(expected.payment || 0)) <= POS_SALE_EPSILON
  );
  const existingItems = parseStoredTransactionItems(existing.items);
  const expectedItems = expected.items || [];
  const normalizeLines = items => items
    .map((item) => {
      const qty = Number(item?.qty || 0);
      const saleUnit = normalizePosSaleUnit(
        item?.saleUnit || item?.unit || item?.baseUnit || '',
      );
      const baseUnit = normalizePosSaleUnit(
        item?.baseUnit || item?.unit || item?.saleUnit || '',
      );
      const savedStockQty = Number(item?.stockQty);
      return {
        id: String(item?._pbId || item?.id || ''),
        qty,
        price: Number(item?.price || 0),
        saleUnit,
        baseUnit,
        stockQty: Number.isFinite(savedStockQty) && savedStockQty > 0
          ? savedStockQty
          : qty,
      };
    })
    .sort((left, right) => {
      const leftKey = [
        left.id,
        left.saleUnit,
        left.baseUnit,
        left.qty,
        left.price,
        left.stockQty,
      ].join('\u0000');
      const rightKey = [
        right.id,
        right.saleUnit,
        right.baseUnit,
        right.qty,
        right.price,
        right.stockQty,
      ].join('\u0000');
      return leftKey.localeCompare(rightKey);
    });
  const oldLines = normalizeLines(existingItems);
  const newLines = normalizeLines(expectedItems);
  const sameItems = (
    oldLines.length === newLines.length
    && oldLines.every((line, index) => (
      line.id === newLines[index].id
      && line.saleUnit === newLines[index].saleUnit
      && line.baseUnit === newLines[index].baseUnit
      && Math.abs(line.qty - newLines[index].qty) <= POS_SALE_EPSILON
      && Math.abs(line.price - newLines[index].price) <= POS_SALE_EPSILON
      && Math.abs(line.stockQty - newLines[index].stockQty) <= POS_SALE_EPSILON
    ))
  );

  const sameLoyalty = Math.abs(
    Number(existingItems[0]?.loyaltyRedeemed || 0) - Number(expectedItems[0]?.loyaltyRedeemed || 0),
  ) <= POS_SALE_EPSILON;
  const oldMetadata = existingItems[0] || {};
  const newMetadata = expectedItems[0] || {};
  const sameDateOptions = ['saleDate', 'paymentReceivedToday', 'stockDeducted'].every(
    key => !Object.prototype.hasOwnProperty.call(oldMetadata, key)
      || oldMetadata[key] === newMetadata[key],
  );
  if (!sameScalarValues || !sameItems || !sameLoyalty || !sameDateOptions) {
    throw new Error(
      'This transaction number is already assigned to a different sale. Start checkout again.',
    );
  }
}

function redactCompletedSaleForUser(transaction, user) {
  const parsedItems = parseStoredTransactionItems(transaction?.items);
  const referenceNo = transaction?.referenceNo || parsedItems?.[0]?.referenceNo || '';
  if (String(user?.role || '').toLowerCase() === 'admin') {
    return { ...transaction, referenceNo };
  }
  return {
    ...transaction,
    referenceNo,
    items: parsedItems.map((item) => {
      const { unitCost, wholesalePrice, markup, profit, ...safeItem } = item || {};
      return safeItem;
    }),
  };
}

async function completePosSale(payload = {}) {
  await assertOwnedPocketBaseService();
  const user = await requireActiveAppUser(payload.authToken);
  const submitted = payload.transaction && typeof payload.transaction === 'object'
    ? payload.transaction
    : {};
  const recordedNow = new Date();
  const recordedAt = recordedNow.toISOString();
  const today = getPosStoreDate(recordedNow);
  const saleDate = validatePosCalendarDate(submitted.saleDate === undefined ? today : submitted.saleDate);
  if (saleDate > today) throw new Error('Sale date cannot be in the future.');
  const isHistorical = saleDate < today;
  const isAdmin = String(user.role || '').toLowerCase() === 'admin';
  if (isHistorical && !isAdmin) throw new Error('Only an Admin can record a historical sale.');
  if (submitted.paymentReceivedToday !== undefined
    && typeof submitted.paymentReceivedToday !== 'boolean') {
    throw new Error('Select whether the initial payment was received today.');
  }
  if (submitted.stockAlreadyAdjusted !== undefined
    && typeof submitted.stockAlreadyAdjusted !== 'boolean') {
    throw new Error('Select whether stock was already adjusted.');
  }
  const paymentReceivedToday = submitted.paymentReceivedToday === undefined
    ? !isHistorical : submitted.paymentReceivedToday;
  const stockAlreadyAdjusted = submitted.stockAlreadyAdjusted === true;
  if (stockAlreadyAdjusted && (!isAdmin || !isHistorical)) {
    throw new Error('Only an Admin recording a historical sale can mark stock as already adjusted.');
  }
  const occurredAt = makePosSaleTimestamp(saleDate, recordedNow);
  const submittedItems = Array.isArray(submitted.items) ? submitted.items : [];
  if (submittedItems.length === 0 || submittedItems.length > 100) {
    throw new Error('A sale must contain from 1 to 100 product lines.');
  }

  const authorization = await getInternalSuperuserAuthorization();
  const paymentMethods = [];
  let methodPage = 1;
  while (true) {
    const result = await fetchPocketBaseJson(
      `/api/collections/payment_methods/records?page=${methodPage}&perPage=200`,
      authorization,
    );
    paymentMethods.push(...(result.items || []));
    if (methodPage >= Number(result.totalPages || 1)) break;
    methodPage += 1;
  }
  const requestedMethod = String(submitted.method || '').trim();
  const paymentMethod = paymentMethods.find(
    record => String(record.name || '').trim().toLowerCase() === requestedMethod.toLowerCase(),
  )?.name;
  if (!paymentMethod) throw new Error('Select a payment method configured in Settings.');

  const customer = String(submitted.customer || 'Walk-in Customer').trim() || 'Walk-in Customer';
  if (customer.length > 160) throw new Error('Enter a valid customer name.');
  const transactionNo = String(submitted.transactionNo || '').trim();
  if (!/^TRX-\d{4}-[A-Z0-9-]{5,40}$/i.test(transactionNo)) {
    throw new Error('The transaction number is invalid. Start checkout again.');
  }
  const hasSubmittedDiscountAmount = (
    submitted.discountAmount !== undefined
    && submitted.discountAmount !== null
    && String(submitted.discountAmount).trim() !== ''
  );
  const requestedDiscountAmount = hasSubmittedDiscountAmount
    ? Number(submitted.discountAmount)
    : 0;
  if (!Number.isFinite(requestedDiscountAmount) || requestedDiscountAmount < 0) {
    throw new Error('Enter a valid non-negative order discount.');
  }
  const hasLegacyDiscountPercent = !hasSubmittedDiscountAmount && (
    submitted.discountPercent !== undefined
    && submitted.discountPercent !== null
    && String(submitted.discountPercent).trim() !== ''
  );
  const legacyDiscountPercent = hasLegacyDiscountPercent
    ? Number(submitted.discountPercent)
    : 0;
  if (
    !Number.isFinite(legacyDiscountPercent)
    || legacyDiscountPercent < 0
    || legacyDiscountPercent > 100
  ) {
    throw new Error('The legacy discount percentage is invalid.');
  }
  const hasSubmittedDeliveryFee = (
    submitted.deliveryFee !== undefined
    && submitted.deliveryFee !== null
    && String(submitted.deliveryFee).trim() !== ''
  );
  const requestedDeliveryFee = hasSubmittedDeliveryFee
    ? Number(submitted.deliveryFee)
    : 0;
  if (!Number.isFinite(requestedDeliveryFee) || requestedDeliveryFee < 0) {
    throw new Error('Enter a valid non-negative delivery fee.');
  }
  const deliveryFee = roundPosCurrency(requestedDeliveryFee);
  if (!Number.isFinite(deliveryFee)) {
    throw new Error('The delivery fee is too large.');
  }

  const productPlans = new Map();
  const canonicalItems = [];
  let canonicalSubtotal = 0;
  for (const submittedItem of submittedItems) {
    const productId = String(submittedItem?._pbId || submittedItem?.id || '').trim();
    const quantity = Number(submittedItem?.qty);
    if (!/^[a-z0-9]{15}$/.test(productId) || !Number.isFinite(quantity) || quantity <= 0) {
      throw new Error('The sale contains an invalid product or quantity.');
    }
    let plan = productPlans.get(productId);
    if (!plan) {
      const product = await fetchPocketBaseJson(
        `/api/collections/products/records/${encodeURIComponent(productId)}`,
        authorization,
      );
      plan = { product, stockQty: 0 };
      productPlans.set(productId, plan);
    }
    const saleLine = resolvePosSaleLine(plan.product, submittedItem, quantity);
    const overrideReason = String(submittedItem?.overrideReason || '').trim().slice(0, 200);
    if (saleLine.isPriceOverridden) {
      if (!['admin', 'cashier'].includes(String(user.role || '').toLowerCase())) {
        throw new Error('Sign in as an Admin or Cashier to override a price.');
      }
      if (!overrideReason) throw new Error('Enter a reason for the price override.');
    }
    const submittedPrice = Number(submittedItem?.price);
    if (!Number.isFinite(submittedPrice) || submittedPrice < 0) {
      throw new Error(`"${plan.product.name}" has an invalid price.`);
    }
    if (
      !saleLine.isPriceOverridden
      && Math.abs(submittedPrice - saleLine.currentPrice) > POS_SALE_EPSILON
    ) {
      throw new Error(`The price of "${plan.product.name}" changed. Refresh the cart and try again.`);
    }
    plan.stockQty = roundPosStockQuantity(plan.stockQty + saleLine.stockQty);

    const maxLineTotal = roundPosCurrency(saleLine.currentPrice * quantity);
    let lineDiscountAmount = 0;
    const discountVal = Number(submittedItem?.discountValue || 0);
    const discType = String(submittedItem?.discountType || '').toLowerCase();
    if (discType === 'percent' && discountVal > 0 && discountVal <= 100) {
      lineDiscountAmount = roundPosCurrency(maxLineTotal * (discountVal / 100));
    } else if (discType === 'amount' && discountVal > 0) {
      lineDiscountAmount = roundPosCurrency(discountVal * quantity);
    } else if (Number(submittedItem?.lineDiscountTotal) > 0) {
      lineDiscountAmount = roundPosCurrency(Number(submittedItem.lineDiscountTotal));
    }
    lineDiscountAmount = Math.min(lineDiscountAmount, maxLineTotal);
    const lineSubtotal = roundPosCurrency(Math.max(0, maxLineTotal - lineDiscountAmount));

    if (!Number.isFinite(lineSubtotal) || lineSubtotal < 0) {
      throw new Error(`"${plan.product.name}" produced an invalid sale amount.`);
    }
    canonicalSubtotal = roundPosCurrency(canonicalSubtotal + lineSubtotal);
    canonicalItems.push({
      id: plan.product.id,
      _pbId: plan.product.id,
      name: String(plan.product.name || '').slice(0, 200),
      price: saleLine.currentPrice,
      unitCost: saleLine.currentUnitCost,
      qty: quantity,
      unit: saleLine.saleUnit.slice(0, 40),
      saleUnit: saleLine.saleUnit.slice(0, 40),
      baseUnit: saleLine.baseUnit.slice(0, 40),
      stockQty: saleLine.stockQty,
      category: String(plan.product.category || '').slice(0, 120),
      isWholesale: saleLine.isWholesale,
      saleType: saleLine.isWholesale ? 'Wholesale' : 'Retail',
      isPriceOverridden: saleLine.isPriceOverridden,
      overrideReason: saleLine.isPriceOverridden ? overrideReason : '',
      originalPrice: saleLine.catalogPrice,
      ...(saleLine.isPriceOverridden ? {
        authorizedBy: `${user.role}: ${user.fullname || user.username || user.id}`,
        overriddenById: user.id,
        overriddenByRole: user.role,
        overriddenAt: recordedAt,
      } : {}),
      discountType: submittedItem?.discountType ? String(submittedItem.discountType).slice(0, 20) : '',
      discountValue: Number.isFinite(discountVal) ? discountVal : 0,
      lineDiscountTotal: lineDiscountAmount,
    });
  }

  if (!Number.isFinite(canonicalSubtotal)) {
    throw new Error('The sale subtotal is invalid. Refresh the cart and try again.');
  }
  const canonicalDiscountAmount = hasSubmittedDiscountAmount
    ? roundPosCurrency(requestedDiscountAmount)
    : roundPosCurrency(canonicalSubtotal * (legacyDiscountPercent / 100));
  if (
    !Number.isFinite(canonicalDiscountAmount)
    || canonicalDiscountAmount > canonicalSubtotal + POS_SALE_EPSILON
  ) {
    throw new Error('Order discount cannot be greater than the order subtotal.');
  }
  const canonicalTotal = roundPosCurrency(
    canonicalSubtotal - canonicalDiscountAmount + deliveryFee,
  );
  if (!Number.isFinite(canonicalTotal) || canonicalTotal < 0) {
    throw new Error('The sale total is invalid. Refresh the cart and try again.');
  }
  const payment = Number(submitted.payment || 0);
  if (!Number.isFinite(payment) || payment < 0) throw new Error('Enter a valid payment amount.');
  const isPartial = payment + 0.000001 < canonicalTotal;
  let dueDate = '';
  if (isPartial) {
    const submittedDueDate = String(submitted.dueDate || '').trim();
    const dueDay = /^\d{4}-\d{2}-\d{2}$/.test(submittedDueDate)
      ? validatePosCalendarDate(submittedDueDate, 'Due date')
      : getPosStoreDate(submittedDueDate);
    if (!dueDay) throw new Error('A partial payment requires a valid due date.');
    // Validate the original calendar portion as well; Date otherwise rolls Feb 30 into March.
    if (/^\d{4}-\d{2}-\d{2}[T ]/.test(submittedDueDate)) {
      validatePosCalendarDate(submittedDueDate.slice(0, 10), 'Due date');
    }
    if (dueDay < saleDate) throw new Error('Due date cannot be before the sale date.');
    dueDate = new Date(`${dueDay}T00:00:00.000+08:00`).toISOString();
  }

  const loyaltyRedeemed = Number(submitted.loyaltyRedeemed || 0);
  if (!Number.isFinite(loyaltyRedeemed) || loyaltyRedeemed < 0
    || loyaltyRedeemed > canonicalDiscountAmount + POS_SALE_EPSILON) {
    throw new Error('Loyalty redemption must be a valid amount within the order discount.');
  }
  canonicalItems[0].loyaltyRedeemed = roundPosCurrency(loyaltyRedeemed);
  canonicalItems[0].initialPayment = roundPosCurrency(Math.min(payment, canonicalTotal));
  canonicalItems[0].initialMethod = paymentMethod;
  canonicalItems[0].saleDate = saleDate;
  canonicalItems[0].recordedAt = recordedAt;
  canonicalItems[0].paymentReceivedToday = paymentReceivedToday;
  canonicalItems[0].paymentReceivedAt = Math.min(payment, canonicalTotal) > 0
    ? (paymentReceivedToday ? recordedAt : occurredAt) : '';
  canonicalItems[0].stockDeducted = !stockAlreadyAdjusted;
  canonicalItems[0].dateCorrectionHistory = [];

  const submittedReferenceNo = String(submitted.referenceNo || '').trim().slice(0, 120);
  const submittedShiftId = isHistorical && !paymentReceivedToday ? ''
    : String(submitted.shiftId || '').trim().slice(0, 120);
  if (submittedReferenceNo && canonicalItems.length > 0) {
    canonicalItems[0].referenceNo = submittedReferenceNo;
  }
  if (submittedShiftId && canonicalItems.length > 0) {
    canonicalItems[0].shiftId = submittedShiftId;
  }

  let supportsReferenceNo = false;
  let supportsShiftId = false;
  try {
    const col = await fetchPocketBaseJson('/api/collections/transactions', authorization);
    supportsReferenceNo = Array.isArray(col.fields) && col.fields.some(f => f.name === 'referenceNo');
    supportsShiftId = Array.isArray(col.fields) && col.fields.some(f => f.name === 'shiftId');
  } catch (_) {}

  const cashier = String(user.fullname || user.username || user.email || user.id).slice(0, 120);
  const canonicalTransaction = {
    transactionNo,
    customer,
    cashier,
    method: paymentMethod,
    itemsCount: canonicalItems.length,
    status: 'Completed',
    paymentStatus: isPartial ? 'Unpaid' : 'Paid',
    subtotal: canonicalSubtotal,
    discountPercent: hasSubmittedDiscountAmount ? 0 : legacyDiscountPercent,
    discountAmount: canonicalDiscountAmount,
    deliveryFee,
    total: canonicalTotal,
    payment,
    change: isPartial ? 0 : roundPosCurrency(Math.max(0, payment - canonicalTotal)),
    dueDate: isPartial ? dueDate : '',
    items: canonicalItems,
    occurredAt,
    recordedAt,
    paymentReceivedAt: canonicalItems[0].paymentReceivedAt,
    receiptHtml: '',
    shiftId: submittedShiftId,
    ...(supportsReferenceNo && submittedReferenceNo ? { referenceNo: submittedReferenceNo } : {}),
    ...(supportsShiftId && submittedShiftId ? { shiftId: submittedShiftId } : {}),
  };
  const existingTransaction = await findTransactionByNumber(transactionNo, authorization);
  if (existingTransaction) {
    assertExistingSaleMatches(existingTransaction, canonicalTransaction);
    return {
      transaction: redactCompletedSaleForUser(existingTransaction, user),
      stockResults: [...productPlans].map(([productId, plan]) => ({
        productId,
        stock: Number(plan.product.stock || 0),
      })),
      recovered: true,
    };
  }

  const requests = [];
  const stockResults = [];
  for (const [productId, plan] of productPlans) {
    const oldStock = Number(plan.product.stock || 0);
    if (stockAlreadyAdjusted) {
      stockResults.push({ productId, stock: oldStock });
      continue;
    }
    const calculatedStock = oldStock - plan.stockQty;
    if (!Number.isFinite(oldStock) || calculatedStock < -POS_SALE_EPSILON) {
      throw new Error(`Insufficient stock for "${plan.product.name}". Refresh inventory and try again.`);
    }
    const newStock = Math.abs(calculatedStock) <= POS_SALE_EPSILON
      ? 0
      : roundPosStockQuantity(calculatedStock);
    requests.push({
      method: 'PATCH',
      url: `/api/collections/products/records/${productId}`,
      body: { stock: newStock },
    });
    requests.push({
      method: 'POST',
      url: '/api/collections/stock_movements/records',
      body: {
        type: 'out',
        productId,
        productName: String(plan.product.name || '').slice(0, 200),
        qty: plan.stockQty,
        unit: String(plan.product.unit || 'piece').slice(0, 40),
        performedBy: cashier,
        occurredAt: recordedAt,
      },
    });
    stockResults.push({ productId, stock: newStock });
  }

  const transactionRequestIndex = requests.length;
  requests.push({
    method: 'POST',
    url: '/api/collections/transactions/records',
    body: {
      ...canonicalTransaction,
    },
  });

  try {
    const batchResponse = await fetch(
      `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/batch`,
      {
        method: 'POST',
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ requests }),
        signal: AbortSignal.timeout(12000),
      },
    );
    const batch = await readPocketBaseResponse(
      batchResponse,
      'The sale was not completed and inventory was not changed.',
    );
    const transaction = batch?.[transactionRequestIndex]?.body;
    if (!transaction?.id) throw new Error('PocketBase did not confirm the completed sale.');
    return { transaction: redactCompletedSaleForUser(transaction, user), stockResults };
  } catch (error) {
    // A local connection can fail after PocketBase has already committed the
    // atomic batch. Re-read the unique transaction number before reporting a
    // failure so retrying cannot double-decrement stock.
    try {
      const committed = await findTransactionByNumber(transactionNo, authorization);
      if (committed) {
        assertExistingSaleMatches(committed, canonicalTransaction);
        const committedStockResults = [];
        for (const productId of productPlans.keys()) {
          const product = await fetchPocketBaseJson(
            `/api/collections/products/records/${encodeURIComponent(productId)}`,
            authorization,
          );
          committedStockResults.push({ productId, stock: Number(product.stock || 0) });
        }
        return {
          transaction: redactCompletedSaleForUser(committed, user),
          stockResults: committedStockResults,
          recovered: true,
        };
      }
    } catch (recoveryError) {
      if (/already assigned to a different sale/i.test(recoveryError.message || '')) {
        throw recoveryError;
      }
    }
    throw error;
  }
}

async function correctSaleDate(payload = {}) {
  await assertOwnedPocketBaseService();
  const user = await requireActiveAppUser(payload.authToken, 'Admin');
  const transactionId = String(payload.transactionId || '').trim();
  if (!/^[a-z0-9]{15}$/.test(transactionId)) {
    throw new Error('The transaction record is invalid. Refresh Transactions and try again.');
  }
  const now = new Date();
  const saleDate = validatePosCalendarDate(payload.saleDate);
  if (saleDate > getPosStoreDate(now)) throw new Error('Sale date cannot be in the future.');
  const reason = String(payload.reason || '').trim();
  if (!reason || reason.length > 500) {
    throw new Error('Enter a date correction reason of up to 500 characters.');
  }
  const authorization = await getInternalSuperuserAuthorization();
  const transaction = await fetchPocketBaseJson(
    `/api/collections/transactions/records/${encodeURIComponent(transactionId)}`,
    authorization,
  );
  const oldDate = getPosTransactionSaleDate(transaction);
  const matchesRecordedCorrection = (record, expectedAudit = null) => {
    const savedItems = parseStoredTransactionItems(record?.items);
    const savedHistory = savedItems[0]?.dateCorrectionHistory;
    const lastAudit = Array.isArray(savedHistory) ? savedHistory[savedHistory.length - 1] : null;
    return getPosTransactionSaleDate(record) === saleDate
      && getPosStoreDate(record?.occurredAt) === saleDate
      && lastAudit?.newDate === saleDate
      && lastAudit?.changedById === user.id
      && lastAudit?.reason === reason
      && (!expectedAudit || (lastAudit.oldDate === expectedAudit.oldDate
        && lastAudit.changedAt === expectedAudit.changedAt));
  };
  if (oldDate === saleDate) {
    if (matchesRecordedCorrection(transaction)) {
      return { transaction: redactCompletedSaleForUser(transaction, user), recovered: true };
    }
    throw new Error('Choose a different sale date.');
  }
  const items = parseStoredTransactionItems(transaction.items);
  if (!items.length || !items[0] || typeof items[0] !== 'object') {
    throw new Error('This transaction has no saved product lines for a date correction audit.');
  }
  const dueDate = transaction.dueDate || items[0].dueDate;
  if (dueDate && getPosStoreDate(dueDate) < saleDate) {
    throw new Error('Sale date cannot be after the invoice due date.');
  }
  const history = Array.isArray(items[0].dateCorrectionHistory)
    ? items[0].dateCorrectionHistory : [];
  const recordedAt = getPosTransactionRecordedAt(transaction);
  const initialPayment = Number(items[0].initialPayment ?? transaction.payment ?? 0);
  let paymentReceivedAt = '';
  if (Number.isFinite(initialPayment) && initialPayment > 0) {
    // Legacy receipts used occurredAt for the initial cash date. Snapshot that
    // existing timestamp before changing it so a date correction cannot move cash.
    for (const value of [items[0].paymentReceivedAt, transaction.paymentReceivedAt, transaction.occurredAt]) {
      if (value && Number.isFinite(new Date(value).getTime())) {
        paymentReceivedAt = new Date(value).toISOString();
        break;
      }
    }
  }
  const auditEntry = {
    oldDate,
    newDate: saleDate,
    changedAt: now.toISOString(),
    changedBy: String(user.fullname || user.username || user.email || user.id).slice(0, 120),
    changedById: user.id,
    reason,
  };
  items[0] = {
    ...items[0],
    saleDate,
    ...(recordedAt ? { recordedAt } : {}),
    ...(paymentReceivedAt ? { paymentReceivedAt } : {}),
    dateCorrectionHistory: [...history, auditEntry],
  };
  try {
    const response = await fetch(
      `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/transactions/records/${transactionId}`,
      {
        method: 'PATCH',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          occurredAt: makePosSaleTimestamp(saleDate, now),
          ...(recordedAt ? { recordedAt } : {}),
          ...(paymentReceivedAt ? { paymentReceivedAt } : {}),
          items,
          receiptHtml: '',
        }),
        signal: AbortSignal.timeout(12000),
      },
    );
    const updated = await readPocketBaseResponse(response, 'The sale date could not be corrected.');
    return { transaction: redactCompletedSaleForUser(updated, user) };
  } catch (error) {
    // A response can be lost after the date and audit commit together. Confirm
    // this exact audit entry before treating an uncertain write as a failure.
    try {
      const saved = await fetchPocketBaseJson(
        `/api/collections/transactions/records/${encodeURIComponent(transactionId)}`,
        authorization,
      );
      if (matchesRecordedCorrection(saved, auditEntry)) {
        return { transaction: redactCompletedSaleForUser(saved, user), recovered: true };
      }
    } catch (_) {}
    throw error;
  }
}

async function deletePosTransaction(payload = {}) {
  await assertOwnedPocketBaseService();
  const user = await requireActiveAppUser(payload.authToken, 'Admin');
  const transactionId = String(payload.transactionId || '').trim();
  const expectedTransactionNo = String(payload.transactionNo || '').trim();
  if (!/^[a-z0-9]{15}$/.test(transactionId)) {
    throw new Error('The transaction record is invalid. Refresh Transactions and try again.');
  }

  const authorization = await getInternalSuperuserAuthorization();
  const transaction = await fetchPocketBaseJson(
    `/api/collections/transactions/records/${encodeURIComponent(transactionId)}`,
    authorization,
  );
  const transactionNo = String(transaction.transactionNo || transaction.id || '').trim();
  if (expectedTransactionNo && transactionNo !== expectedTransactionNo) {
    throw new Error('The transaction changed. Refresh Transactions before deleting it.');
  }

  const transactionStatus = String(transaction.status || 'Completed').trim().toLowerCase();
  if (['voided', 'void', 'refunded', 'refund'].includes(transactionStatus)) {
    throw new Error('This transaction was already voided or refunded and cannot be deleted.');
  }

  const isInventorySale = /^TRX-\d{4}-[A-Z0-9-]{5,40}$/i.test(transactionNo);
  const items = parseStoredTransactionItems(transaction.items);
  const restorationPlans = new Map();

  if (isInventorySale && items[0]?.stockDeducted !== false) {
    if (items.length === 0) {
      throw new Error('The transaction has no saved product lines, so inventory cannot be restored safely.');
    }
    for (const item of items) {
      const productId = String(item?._pbId || item?.id || '').trim();
      const savedStockQty = Number(item?.stockQty);
      const quantity = Number.isFinite(savedStockQty) && savedStockQty > 0
        ? savedStockQty
        : Number(item?.qty);
      if (!/^[a-z0-9]{15}$/.test(productId) || !Number.isFinite(quantity) || quantity <= 0) {
        throw new Error('A product line cannot be restored safely. The transaction was not deleted.');
      }
      restorationPlans.set(
        productId,
        roundPosStockQuantity((restorationPlans.get(productId) || 0) + quantity),
      );
    }
  }

  const requests = [];
  const stockResults = [];
  const performedBy = String(
    user.fullname || user.username || user.email || user.id || 'Admin',
  ).slice(0, 120);

  const voidReason = String(payload.voidReason || '').trim();
  const reasonTag = voidReason ? ` [${voidReason}]` : '';

  for (const [productId, quantity] of restorationPlans) {
    const product = await fetchPocketBaseJson(
      `/api/collections/products/records/${encodeURIComponent(productId)}`,
      authorization,
    );
    const oldStock = Number(product.stock || 0);
    const newStock = roundPosStockQuantity(oldStock + quantity);
    if (!Number.isFinite(oldStock) || !Number.isFinite(newStock) || newStock < 0) {
      throw new Error(`Inventory for "${product.name || productId}" could not be restored safely.`);
    }
    requests.push({
      method: 'PATCH',
      url: `/api/collections/products/records/${productId}`,
      body: { stock: newStock },
    });
    requests.push({
      method: 'POST',
      url: '/api/collections/stock_movements/records',
      body: {
        type: 'in',
        productId,
        productName: String(product.name || '').slice(0, 200),
        qty: quantity,
        unit: String(product.unit || 'piece').slice(0, 40),
        performedBy: `${performedBy} (Voided ${transactionNo}${reasonTag})`.slice(0, 120),
        occurredAt: new Date().toISOString(),
      },
    });
    stockResults.push({ productId, stock: newStock, restoredQuantity: quantity });
  }

  requests.push({
    method: 'DELETE',
    url: `/api/collections/transactions/records/${transactionId}`,
  });

  const response = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/batch`,
    {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
      signal: AbortSignal.timeout(12000),
    },
  );
  const batch = await readPocketBaseResponse(
    response,
    'The transaction could not be deleted and inventory was not changed.',
  );
  const failedRequest = Array.isArray(batch)
    ? batch.find(item => Number(item?.status || 0) < 200 || Number(item?.status || 0) >= 300)
    : null;
  if (failedRequest) {
    const detail = failedRequest.body?.message || 'PocketBase rejected part of the deletion.';
    throw new Error(`The transaction could not be deleted. ${detail}`);
  }

  return {
    success: true,
    transactionId,
    transactionNo,
    stockResults,
    restoredQuantity: stockResults.reduce(
      (sum, result) => sum + Number(result.restoredQuantity || 0),
      0,
    ),
  };
}

async function recordAuthenticationEvent(authToken, eventType) {
  const normalizedEvent = String(eventType || '').toLowerCase();
  if (!['login', 'logout'].includes(normalizedEvent)) {
    throw new Error('The authentication event is invalid.');
  }
  const user = await requireActiveAppUser(authToken);
  const authorization = await getInternalSuperuserAuthorization();
  const response = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/login_history/records`,
    {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        userId: user.id,
        username: String(user.email || user.fullname || user.id).slice(0, 120),
        role: user.role,
        eventType: normalizedEvent,
        timestamp: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(5000),
    },
  );
  return readPocketBaseResponse(response, 'The sign-in audit event could not be saved.');
}

async function getCashierProductCatalog(authToken) {
  await requireActiveAppUser(authToken);
  const authorization = await getInternalSuperuserAuthorization();
  const records = [];
  let page = 1;
  while (true) {
    const result = await fetchPocketBaseJson(
      `/api/collections/products/records?page=${page}&perPage=200&sort=name`,
      authorization,
    );
    records.push(...(result.items || []));
    if (page >= Number(result.totalPages || 1)) break;
    page += 1;
  }
  return {
    page: 1,
    perPage: records.length || 1,
    totalItems: records.length,
    totalPages: 1,
    items: records.map(record => ({
      id: record.id,
      name: record.name,
      description: record.description || '',
      brand: record.brand || '',
      category: record.category || '',
      unit: record.unit || 'piece',
      subUnit: record.subUnit || '',
      location: record.location || 'Retail Floor',
      price: Number(record.price || 0),
      piecePrice: Number(record.piecePrice || 0),
      kgPerPiece: Number(record.kgPerPiece || 0),
      stock: Number(record.stock || 0),
      barcode: record.barcode || '',
      reorderLevel: Number(record.reorderLevel || 0),
      code: record.code || '',
      image: record.image || '',
      created: record.created,
      updated: record.updated,
    })),
  };
}

async function getCashierStockMovements(authToken, { page = 1, perPage = 500, sort = '-occurredAt' } = {}) {
  await requireActiveAppUser(authToken);
  const authorization = await getInternalSuperuserAuthorization();
  const sortParam = sort ? `&sort=${encodeURIComponent(sort)}` : '';
  const result = await fetchPocketBaseJson(
    `/api/collections/stock_movements/records?page=${page}&perPage=${perPage}${sortParam}`,
    authorization,
  );
  return result;
}

async function listAllAppUsers(authorization) {
  const users = [];
  let page = 1;
  while (true) {
    const result = await fetchPocketBaseJson(
      `/api/collections/app_users/records?page=${page}&perPage=200`,
      authorization,
    );
    users.push(...(result.items || []));
    if (page >= Number(result.totalPages || 1)) break;
    page += 1;
  }
  return users;
}

async function manageAppUser(payload = {}) {
  const actor = await requireActiveAppUser(payload.authToken, 'Admin');
  const authorization = await getInternalSuperuserAuthorization();
  const action = String(payload.action || '').toLowerCase();
  const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
  const users = await listAllAppUsers(authorization);

  if (action === 'list') {
    return { items: users, totalItems: users.length, totalPages: 1 };
  }

  if (action === 'create') {
    const username = String(data.username || '').trim();
    const email = String(data.email || '').trim().toLowerCase();
    const fullname = String(data.fullname || '').trim();
    const phone = String(data.phone || '').trim();
    const password = String(data.password || '');
    const passwordConfirm = String(data.passwordConfirm || '');
    const role = data.role === 'Admin' ? 'Admin' : 'Cashier';
    const status = data.status === 'Inactive' ? 'Inactive' : 'Active';
    if (!username || username.length > 150 || !fullname || fullname.length > 160) {
      throw new Error('Enter a valid name and username.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error('Enter a valid email address.');
    }
    if (phone && !/^\d{11}$/.test(phone)) {
      throw new Error('Phone number must contain exactly 11 digits.');
    }
    if (password.length < 8 || password !== passwordConfirm) {
      throw new Error('Passwords must match and contain at least 8 characters.');
    }
    if (users.some(user => String(user.email || '').toLowerCase() === email)) {
      throw new Error('That email address is already assigned to another user.');
    }
    if (users.some(user => String(user.username || '').toLowerCase() === username.toLowerCase())) {
      throw new Error('That username is already assigned to another user.');
    }
    const response = await fetch(
      `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/records`,
      {
        method: 'POST',
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username,
          email,
          password,
          passwordConfirm,
          fullname,
          phone,
          role,
          status,
        }),
        signal: AbortSignal.timeout(5000),
      },
    );
    return readPocketBaseResponse(response, 'The user account could not be created.');
  }

  const targetId = String(payload.userId || '').trim();
  if (!/^[a-z0-9]{15}$/.test(targetId)) throw new Error('The user account is invalid.');
  const target = users.find(user => user.id === targetId);
  if (!target) throw new Error('The user account no longer exists. Refresh the user list.');
  const targetIsActor = target.id === actor.id;

  if (action === 'delete') {
    if (targetIsActor) throw new Error('You cannot delete the account you are currently using.');
    const response = await fetch(
      `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/records/${target.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: authorization },
        signal: AbortSignal.timeout(5000),
      },
    );
    await readPocketBaseResponse(response, 'The user account could not be deleted.');
    return { id: target.id, deleted: true };
  }

  if (action !== 'update') throw new Error('The user-management action is invalid.');
  const password = String(data.password || '');
  const passwordConfirm = String(data.passwordConfirm || '');
  if ((password || passwordConfirm) && (password.length < 8 || password !== passwordConfirm)) {
    throw new Error('Passwords must match and contain at least 8 characters.');
  }
  const username = String(data.username ?? target.username ?? '').trim();
  const email = String(data.email ?? target.email ?? '').trim().toLowerCase();
  const fullname = String(data.fullname ?? target.fullname ?? '').trim();
  const phone = String(data.phone ?? target.phone ?? '').trim();
  const role = data.role === 'Admin' ? 'Admin' : 'Cashier';
  const status = data.status === 'Inactive' ? 'Inactive' : 'Active';
  if (!username || username.length > 150 || !fullname || fullname.length > 160) {
    throw new Error('Enter a valid name and username.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address.');
  }
  if (phone && !/^\d{11}$/.test(phone)) {
    throw new Error('Phone number must contain exactly 11 digits.');
  }
  if (users.some(user => user.id !== target.id && String(user.email || '').toLowerCase() === email)) {
    throw new Error('That email address is already assigned to another user.');
  }
  if (users.some(user => user.id !== target.id && String(user.username || '').toLowerCase() === username.toLowerCase())) {
    throw new Error('That username is already assigned to another user.');
  }
  const removesActiveAdmin = (
    target.role === 'Admin'
    && target.status === 'Active'
    && (role !== 'Admin' || status !== 'Active')
  );
  if (targetIsActor && removesActiveAdmin) {
    throw new Error('You cannot demote or deactivate the account you are currently using.');
  }
  if (removesActiveAdmin) {
    const otherActiveAdmins = users.filter(user => (
      user.id !== target.id
      && user.role === 'Admin'
      && user.status === 'Active'
    ));
    if (otherActiveAdmins.length === 0) {
      throw new Error('At least one active Admin account must remain.');
    }
  }

  const response = await fetch(
    `http://${POCKETBASE_HOST}:${POCKETBASE_PORT}/api/collections/app_users/records/${target.id}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ username, email, fullname, phone, role, status,
        ...(password ? { password, passwordConfirm } : {}),
      }),
      signal: AbortSignal.timeout(5000),
    },
  );
  return readPocketBaseResponse(response, 'The user account could not be updated.');
}

function stopPocketBase() {
  if (!pocketBaseProcess) {
    return;
  }

  const processToStop = pocketBaseProcess;

  if (!processToStop.killed) {
    processToStop.kill();
  }
}

function stopPocketBaseAndWait(timeoutMs = 8000) {
  if (!pocketBaseProcess) {
    return Promise.resolve();
  }

  const processToStop = pocketBaseProcess;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      processToStop.removeListener('exit', onExit);
      processToStop.removeListener('error', onError);
      if (
        pocketBaseProcess === processToStop
        && (processToStop.exitCode !== null || processToStop.signalCode !== null)
      ) {
        pocketBaseProcess = null;
      }
      if (error) reject(error);
      else resolve();
    };
    const onExit = () => finish();
    const onError = (error) => finish(error);
    const timeout = setTimeout(() => {
      finish(new Error('PocketBase did not stop in time. Close other copies of the app and try again.'));
    }, timeoutMs);

    processToStop.once('exit', onExit);
    processToStop.once('error', onError);

    if (processToStop.exitCode !== null || processToStop.signalCode !== null) {
      if (pocketBaseProcess === processToStop) {
        pocketBaseProcess = null;
      }
      finish();
      return;
    }

    if (!processToStop.kill()) {
      finish(new Error('PocketBase could not be stopped safely.'));
    }
  });
}

function waitForChildProcessExit(childProcess, timeoutMs = 4000) {
  if (!childProcess || childProcess.exitCode !== null || childProcess.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      childProcess.removeListener('exit', onExit);
      childProcess.removeListener('error', onError);
      if (error) reject(error);
      else resolve();
    };
    const onExit = () => finish();
    const onError = error => finish(error);
    const timeout = setTimeout(
      () => finish(new Error('The previous PocketBase process is still shutting down.')),
      timeoutMs,
    );
    childProcess.once('exit', onExit);
    childProcess.once('error', onError);
  });
}

function isPocketBaseHealthReachable(timeoutMs = 1000) {
  return new Promise((resolve) => {
    const request = http.get({
      hostname: POCKETBASE_HOST,
      port: POCKETBASE_PORT,
      path: '/api/health',
      timeout: timeoutMs,
    }, (response) => {
      response.resume();
      resolve(response.statusCode >= 200 && response.statusCode < 300);
    });
    request.on('timeout', () => {
      request.destroy();
      resolve(false);
    });
    request.on('error', () => resolve(false));
  });
}

async function assertPocketBasePortAvailableForStartup() {
  if (await isPocketBaseHealthReachable(600)) {
    throw new Error(
      `Another PocketBase process is already using ${POCKETBASE_HOST}:${POCKETBASE_PORT}. `
      + 'Close other POS/PocketBase windows or restart the computer, then open the POS again.',
    );
  }
}

async function assertTrackedPocketBaseForDataOperation() {
  const trackedProcess = pocketBaseProcess;
  if (isPocketBaseChildAlive(trackedProcess)) {
    await new Promise(resolve => setTimeout(resolve, 100));
    if (pocketBaseProcess === trackedProcess && isPocketBaseChildAlive(trackedProcess)) return trackedProcess;
  }

  const healthReachable = await isPocketBaseHealthReachable();
  if (healthReachable) {
    throw new Error(
      'PocketBase is running outside this app. Close every other copy of the POS and try again.',
    );
  }
  throw new Error('PocketBase is not running, so application data cannot be copied safely.');
}

function waitForPocketBaseReady(timeoutMs = 8000, expectedProcess = pocketBaseProcess) {
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const check = () => {
      if (
        !expectedProcess
        || pocketBaseProcess !== expectedProcess
        || !isPocketBaseChildAlive(expectedProcess)
      ) {
        reject(new Error('The PocketBase process exited before becoming ready.'));
        return;
      }
      const request = http.get(
        {
          hostname: POCKETBASE_HOST,
          port: POCKETBASE_PORT,
          path: '/api/health',
          timeout: 1000,
        },
        (response) => {
          response.resume();
          if (response.statusCode >= 200 && response.statusCode < 300) {
            if (pocketBaseProcess === expectedProcess && isPocketBaseChildAlive(expectedProcess)) {
              resolve();
            } else {
              reject(new Error('PocketBase health was served by an untracked process.'));
            }
            return;
          }
          retry();
        },
      );

      request.on('timeout', () => request.destroy());
      request.on('error', retry);
    };

    const retry = () => {
      if (Date.now() - startedAt >= timeoutMs) {
        reject(new Error('PocketBase did not restart in time.'));
        return;
      }
      setTimeout(check, 250);
    };

    check();
  });
}

async function ensureLicensedPocketBaseRuntime() {
  const licenseStatus = getOfflineLicenseStatus();
  if (!licenseStatus.valid) {
    throw new Error(licenseStatus.message || 'This computer is not licensed.');
  }
  if (!isPocketBaseChildAlive()) {
    await assertPocketBasePortAvailableForStartup();
    if (!startPocketBase()) {
      throw new Error('The local database service could not be started.');
    }
    const startedProcess = pocketBaseProcess;
    await waitForPocketBaseReady(10000, startedProcess);
  }
  await assertOwnedPocketBaseService();
  await hardenLegacyAppAdminCredential();
  await hardenPublicDefaultAdminCredential();
  return true;
}

function getBackupPreferencesPath() {
  return path.join(app.getPath('userData'), BACKUP_PREFERENCES_FILE);
}

function normalizeBackupPreferences(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    value = {};
  }
  const frequency = VALID_BACKUP_FREQUENCIES.has(value.frequency)
    ? value.frequency
    : DEFAULT_BACKUP_PREFERENCES.frequency;
  const retentionCount = VALID_BACKUP_RETENTION_COUNTS.has(Number(value.retentionCount))
    ? Number(value.retentionCount)
    : DEFAULT_BACKUP_PREFERENCES.retentionCount;

  return {
    ...DEFAULT_BACKUP_PREFERENCES,
    enabled: value.enabled === true,
    frequency,
    retentionCount,
    destinationPath: typeof value.destinationPath === 'string' ? value.destinationPath : '',
    lastAttemptAt: typeof value.lastAttemptAt === 'string' ? value.lastAttemptAt : '',
    lastSuccessAt: typeof value.lastSuccessAt === 'string' ? value.lastSuccessAt : '',
    lastBackupPath: typeof value.lastBackupPath === 'string' ? value.lastBackupPath : '',
    lastError: typeof value.lastError === 'string' ? value.lastError : '',
    lastTrigger: typeof value.lastTrigger === 'string' ? value.lastTrigger : '',
  };
}

function loadBackupPreferences() {
  if (backupPreferencesCache) {
    return { ...backupPreferencesCache };
  }

  const preferencesPath = getBackupPreferencesPath();
  try {
    const parsed = JSON.parse(fs.readFileSync(preferencesPath, 'utf8'));
    backupPreferencesCache = normalizeBackupPreferences(parsed);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Backup preferences could not be read:', error);
    }
    backupPreferencesCache = normalizeBackupPreferences();
  }

  return { ...backupPreferencesCache };
}

function saveBackupPreferences(preferences) {
  const normalized = normalizeBackupPreferences(preferences);
  const preferencesPath = getBackupPreferencesPath();
  const temporaryPath = `${preferencesPath}.${process.pid}.tmp`;

  fs.mkdirSync(path.dirname(preferencesPath), { recursive: true });
  fs.writeFileSync(temporaryPath, JSON.stringify(normalized, null, 2), 'utf8');
  try {
    fs.renameSync(temporaryPath, preferencesPath);
  } finally {
    if (fs.existsSync(temporaryPath)) {
      fs.rmSync(temporaryPath, { force: true });
    }
  }

  backupPreferencesCache = normalized;
  broadcastBackupPreferences();
  return { ...normalized };
}

function getBackupFrequencyMs(frequency) {
  return frequency === 'weekly' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
}

function getNextBackupDueAt(preferences) {
  if (!preferences.enabled || !preferences.destinationPath) return '';
  const lastSuccessTime = Date.parse(preferences.lastSuccessAt);
  if (!Number.isFinite(lastSuccessTime)) return new Date().toISOString();
  return new Date(lastSuccessTime + getBackupFrequencyMs(preferences.frequency)).toISOString();
}

function isAutomaticBackupDue(preferences, now = Date.now()) {
  if (!preferences.enabled || !preferences.destinationPath) return false;
  const lastSuccessTime = Date.parse(preferences.lastSuccessAt);
  if (!Number.isFinite(lastSuccessTime)) return true;
  return now >= lastSuccessTime + getBackupFrequencyMs(preferences.frequency);
}

function isExistingDirectory(candidatePath) {
  try {
    return fs.statSync(candidatePath).isDirectory();
  } catch (_) {
    return false;
  }
}

function isSameDriveAsApplicationData(destinationPath) {
  if (!destinationPath) return false;
  const { dataPath } = getPocketBasePaths();
  return path.parse(path.resolve(destinationPath)).root.toLowerCase()
    === path.parse(path.resolve(dataPath)).root.toLowerCase();
}

function getPublicBackupPreferences() {
  const preferences = loadBackupPreferences();
  const destinationAvailable = Boolean(
    preferences.destinationPath && isExistingDirectory(preferences.destinationPath),
  );

  return {
    ...preferences,
    nextDueAt: getNextBackupDueAt(preferences),
    due: isAutomaticBackupDue(preferences),
    destinationAvailable,
    destinationOnSameDrive: destinationAvailable
      ? isSameDriveAsApplicationData(preferences.destinationPath)
      : false,
    operationInProgress: activeDataOperation
      || (rendererRestoreApplicationPending ? 'finalizing restore' : ''),
  };
}

function broadcastBackupPreferences() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // The destination path and backup history are Admin-only information.
  // Notify the renderer that state changed; it must re-read the details with
  // a current Admin session token.
  mainWindow.webContents.send('backup-preferences-changed');
}

function normalizeRendererBackupData(rendererData = {}) {
  if (!rendererData || typeof rendererData !== 'object' || Array.isArray(rendererData)) {
    throw new Error('The app data snapshot is invalid.');
  }

  const safeRendererData = {};
  Object.entries(rendererData).forEach(([key, value]) => {
    if (key !== 'posAuthSessionV1' && typeof value === 'string') {
      safeRendererData[key] = value;
    }
  });

  const serialized = JSON.stringify(safeRendererData, null, 2);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_RENDERER_BACKUP_BYTES) {
    throw new Error('The local app data is too large to back up safely.');
  }

  return { safeRendererData, serialized };
}

function normalizeStorageSnapshot(snapshot = {}) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new Error('The renderer storage recovery snapshot is invalid.');
  }
  const normalized = {};
  Object.entries(snapshot).forEach(([key, value]) => {
    if (typeof key !== 'string' || typeof value !== 'string') {
      throw new Error('The renderer storage recovery snapshot contains an invalid entry.');
    }
    if (key === 'posAuthSessionV1') return;
    normalized[key] = value;
  });
  return normalized;
}

function normalizeRendererRecoveryData(payload = {}) {
  const normalized = {
    localStorage: normalizeStorageSnapshot(payload.localStorage || {}),
    sessionStorage: normalizeStorageSnapshot(payload.sessionStorage || {}),
  };
  const serialized = JSON.stringify(normalized, null, 2);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_RENDERER_BACKUP_BYTES) {
    throw new Error('The renderer recovery snapshot is too large.');
  }
  return { data: normalized, serialized };
}

function writeJsonFileAtomically(targetPath, value) {
  const temporaryPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(temporaryPath, JSON.stringify(value, null, 2), 'utf8');
  try {
    fs.renameSync(temporaryPath, targetPath);
  } finally {
    if (fs.existsSync(temporaryPath)) fs.rmSync(temporaryPath, { force: true });
  }
}

function getRestoreFinalizationJournalPath() {
  return path.join(app.getPath('userData'), RESTORE_FINALIZATION_JOURNAL_FILE);
}

function getPendingRendererRecoveryPath() {
  return path.join(app.getPath('userData'), PENDING_RENDERER_RECOVERY_FILE);
}

function readRendererRecoveryFile(recoveryPath) {
  if (!recoveryPath || !fs.existsSync(recoveryPath)) {
    return { localStorage: {}, sessionStorage: {} };
  }
  const stat = fs.statSync(recoveryPath);
  if (stat.size > MAX_RENDERER_BACKUP_BYTES) {
    throw new Error('The renderer recovery file is too large.');
  }
  return normalizeRendererRecoveryData(
    JSON.parse(fs.readFileSync(recoveryPath, 'utf8')),
  ).data;
}

function stagePendingRendererRecovery(recoveryPath) {
  const data = readRendererRecoveryFile(recoveryPath);
  writeJsonFileAtomically(getPendingRendererRecoveryPath(), data);
  return data;
}

function removeFileIfPresent(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.rmSync(filePath, { force: true });
  } catch (error) {
    console.error(`Could not remove ${filePath}:`, error);
  }
}

function resolveExistingDirectory(candidatePath) {
  if (!candidatePath || typeof candidatePath !== 'string') {
    throw new Error('Choose a backup folder first.');
  }

  const resolvedPath = fs.realpathSync.native(path.resolve(candidatePath));
  if (!fs.statSync(resolvedPath).isDirectory()) {
    throw new Error('The selected backup location is not a folder.');
  }
  return resolvedPath;
}

function assertWritableBackupDestination(destinationPath) {
  const resolvedDestination = resolveExistingDirectory(destinationPath);
  const userDataPath = fs.realpathSync.native(app.getPath('userData'));
  const { dataPath } = getPocketBasePaths();

  if (isPathInside(resolvedDestination, userDataPath)) {
    throw new Error('Choose a folder outside the application data folder.');
  }

  if (fs.existsSync(dataPath)) {
    const resolvedDataPath = fs.realpathSync.native(dataPath);
    if (
      isPathInside(resolvedDestination, resolvedDataPath)
      || isPathInside(resolvedDataPath, resolvedDestination)
    ) {
      throw new Error('The backup location cannot contain, or be inside, the active database folder.');
    }
  }

  const probePath = path.join(
    resolvedDestination,
    `.hardware-pos-write-test-${process.pid}-${Date.now()}`,
  );
  let probeHandle = null;
  try {
    probeHandle = fs.openSync(probePath, 'wx');
  } finally {
    if (probeHandle !== null) fs.closeSync(probeHandle);
    if (fs.existsSync(probePath)) fs.rmSync(probePath, { force: true });
  }
  return resolvedDestination;
}

function updateStoredBackupPreferences(patch = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    patch = {};
  }
  const current = loadBackupPreferences();
  const next = {
    ...current,
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
    frequency: VALID_BACKUP_FREQUENCIES.has(patch.frequency)
      ? patch.frequency
      : current.frequency,
    retentionCount: VALID_BACKUP_RETENTION_COUNTS.has(Number(patch.retentionCount))
      ? Number(patch.retentionCount)
      : current.retentionCount,
  };
  return saveBackupPreferences(next);
}

async function chooseBackupDirectory() {
  const preferences = loadBackupPreferences();
  const configuredDefault = isExistingDirectory(preferences.destinationPath)
    ? preferences.destinationPath
    : app.getPath('documents');
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose Automatic Backup Location',
    buttonLabel: 'Use This Folder',
    defaultPath: configuredDefault,
    properties: ['openDirectory', 'createDirectory'],
  });

  if (selection.canceled || !selection.filePaths[0]) {
    return { canceled: true, preferences: getPublicBackupPreferences() };
  }

  try {
    const destinationPath = assertWritableBackupDestination(selection.filePaths[0]);
    const destinationChanged = path.resolve(destinationPath).toLowerCase()
      !== path.resolve(preferences.destinationPath || '').toLowerCase();
    saveBackupPreferences({
      ...preferences,
      destinationPath,
      lastAttemptAt: destinationChanged ? '' : preferences.lastAttemptAt,
      lastSuccessAt: destinationChanged ? '' : preferences.lastSuccessAt,
      lastBackupPath: destinationChanged ? '' : preferences.lastBackupPath,
      lastError: '',
      lastTrigger: destinationChanged ? '' : preferences.lastTrigger,
    });
    queueAutomaticBackupCheck('destination-selected', 1000);
    return { canceled: false, success: true, preferences: getPublicBackupPreferences() };
  } catch (error) {
    return {
      canceled: false,
      success: false,
      error: error.message,
      preferences: getPublicBackupPreferences(),
    };
  }
}

function requestRendererBackupSnapshot(timeoutMs = BACKUP_SNAPSHOT_TIMEOUT_MS) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return Promise.reject(new Error('The app window is not ready for an automatic backup.'));
  }

  backupSnapshotRequestSequence += 1;
  const requestId = `${Date.now()}-${backupSnapshotRequestSequence}`;

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingBackupSnapshotRequests.delete(requestId);
      reject(new Error('The local app data snapshot was not received in time.'));
    }, timeoutMs);

    pendingBackupSnapshotRequests.set(requestId, {
      senderId: mainWindow.webContents.id,
      resolve: (rendererData) => {
        clearTimeout(timeout);
        resolve(rendererData);
      },
      reject: (error) => {
        clearTimeout(timeout);
        reject(error);
      },
    });

    mainWindow.webContents.send('backup-snapshot-requested', requestId);
  });
}

function settleBackupSnapshotRequest(event, payload = {}) {
  const requestId = typeof payload.requestId === 'string' ? payload.requestId : '';
  const pending = pendingBackupSnapshotRequests.get(requestId);
  if (!pending || event.sender.id !== pending.senderId) return;

  pendingBackupSnapshotRequests.delete(requestId);
  if (payload.error) {
    pending.reject(new Error(String(payload.error)));
    return;
  }

  try {
    normalizeRendererBackupData(payload.rendererData);
    pending.resolve(payload.rendererData);
  } catch (error) {
    pending.reject(error);
  }
}

function rejectPendingBackupSnapshots(message) {
  const error = new Error(message);
  pendingBackupSnapshotRequests.forEach((pending) => pending.reject(error));
  pendingBackupSnapshotRequests.clear();
}

function createBackupTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function isPathInside(candidatePath, parentPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(candidatePath));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function validatePocketBaseDataDirectory(candidatePath) {
  const dataFile = path.join(candidatePath, 'data.db');
  if (!fs.existsSync(dataFile) || !fs.statSync(dataFile).isFile()) {
    throw new Error('The selected backup does not contain pb_data/data.db.');
  }

  const handle = fs.openSync(dataFile, 'r');
  try {
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(handle, header, 0, header.length, 0);
    if (bytesRead !== header.length || header.toString('utf8') !== 'SQLite format 3\u0000') {
      throw new Error('The selected data.db is not a valid SQLite database.');
    }
  } finally {
    fs.closeSync(handle);
  }
}

function resolveRestoreSource(selectedPath) {
  const directDataFile = path.join(selectedPath, 'data.db');
  if (fs.existsSync(directDataFile)) {
    return {
      backupRoot: path.dirname(selectedPath),
      dataDirectory: selectedPath,
      rendererDataPath: path.join(path.dirname(selectedPath), 'renderer-data.json'),
    };
  }

  const nestedDataDirectory = path.join(selectedPath, 'pb_data');
  return {
    backupRoot: selectedPath,
    dataDirectory: nestedDataDirectory,
    rendererDataPath: path.join(selectedPath, 'renderer-data.json'),
  };
}

function readRendererBackup(rendererDataPath) {
  // A copied pb_data folder is a valid database-only backup. Treat its
  // missing browser snapshot as intentionally empty so stale legacy keys
  // cannot be merged into the restored database.
  if (!fs.existsSync(rendererDataPath)) return {};

  if (fs.statSync(rendererDataPath).size > MAX_RENDERER_BACKUP_BYTES) {
    throw new Error('The backup browser-data file is too large.');
  }

  const parsed = JSON.parse(fs.readFileSync(rendererDataPath, 'utf8'));
  return normalizeRendererBackupData(parsed).safeRendererData;
}

async function restartPocketBaseAfterDataOperation() {
  if (pocketBaseProcess) {
    const previousProcess = pocketBaseProcess;
    try {
      await waitForChildProcessExit(previousProcess, 4000);
    } finally {
      if (
        pocketBaseProcess === previousProcess
        && (previousProcess.exitCode !== null || previousProcess.signalCode !== null)
      ) {
        pocketBaseProcess = null;
      }
    }
  }
  if (pocketBaseProcess) {
    throw new Error('The previous PocketBase process did not stop, so a replacement was not started.');
  }
  await assertPocketBasePortAvailableForStartup();
  if (!startPocketBase()) {
    throw new Error('PocketBase could not be started.');
  }
  const startedProcess = pocketBaseProcess;
  await waitForPocketBaseReady(8000, startedProcess);
  await assertOwnedPocketBaseService();
  await hardenLegacyAppAdminCredential();
  await hardenPublicDefaultAdminCredential();
}

function clearRestoreFinalizationState() {
  if (restoreFinalizationContext?.timeout) {
    clearTimeout(restoreFinalizationContext.timeout);
  }
  restoreFinalizationContext = null;
  rendererRestoreApplicationPending = false;
  broadcastBackupPreferences();
}

function removeRestoreFinalizationFiles(context = {}) {
  removeFileIfPresent(context.journalPath || getRestoreFinalizationJournalPath());
  removeFileIfPresent(context.rendererRecoveryPath);
}

function getAvailableFailedRestorePath(recoveryRoot) {
  const baseName = `failed-restore-${createBackupTimestamp()}`;
  let candidatePath = path.join(recoveryRoot, baseName);
  let suffix = 1;
  while (fs.existsSync(candidatePath)) {
    candidatePath = path.join(recoveryRoot, `${baseName}-${suffix}`);
    suffix += 1;
  }
  return candidatePath;
}

async function rollbackPendingRestoreFinalization(reason = 'Renderer restore finalization failed.') {
  if (restoreRollbackPromise) return restoreRollbackPromise;
  if (!rendererRestoreApplicationPending || !restoreFinalizationContext) {
    return { success: false, rolledBack: false, error: 'No restore is waiting to be finalized.' };
  }

  const context = restoreFinalizationContext;
  context.state = 'rolling-back';
  if (context.timeout) clearTimeout(context.timeout);
  restoreRollbackPromise = (async () => {
    let failedRestorePath = '';
    let restartError = null;
    activeDataOperation = 'restore rollback';
    broadcastBackupPreferences();
    try {
      if (isPocketBaseChildAlive()) {
        await stopPocketBaseAndWait();
      } else if (await isPocketBaseHealthReachable()) {
        throw new Error('Another PocketBase process is using the restored database.');
      }

      fs.mkdirSync(context.recoveryRoot, { recursive: true });
      if (fs.existsSync(context.dataPath)) {
        failedRestorePath = getAvailableFailedRestorePath(context.recoveryRoot);
        fs.renameSync(context.dataPath, failedRestorePath);
      }

      if (context.liveDataMoved) {
        if (!fs.existsSync(context.recoveryPath)) {
          throw new Error('The pre-restore recovery database is missing.');
        }
        fs.renameSync(context.recoveryPath, context.dataPath);
      } else {
        fs.mkdirSync(context.dataPath, { recursive: true });
      }

      await restartPocketBaseAfterDataOperation();
      const rendererRecoveryData = stagePendingRendererRecovery(context.rendererRecoveryPath);
      removeRestoreFinalizationFiles(context);
      clearRestoreFinalizationState();
      return {
        success: false,
        rolledBack: true,
        reason,
        failedRestorePath,
        rendererRecoveryData,
      };
    } catch (error) {
      console.error('Restore finalization rollback failed:', error);
      try {
        if (!isPocketBaseChildAlive() && fs.existsSync(context.dataPath)) {
          await restartPocketBaseAfterDataOperation();
        }
      } catch (errorDuringRestart) {
        restartError = errorDuringRestart;
        console.error('PocketBase restart after rollback failure also failed:', errorDuringRestart);
      }

      clearRestoreFinalizationState();
      const errorMessage = [
        error.message || String(error),
        restartError ? `PocketBase restart failed: ${restartError.message}` : '',
        failedRestorePath ? `The selected restored database is preserved at: ${failedRestorePath}` : '',
        context.recoveryPath ? `The previous database recovery folder is: ${context.recoveryPath}` : '',
      ].filter(Boolean).join('\n');
      if (mainWindow && !mainWindow.isDestroyed()) {
        await dialog.showMessageBox(mainWindow, {
          type: 'error',
          title: 'Restore Recovery Needs Attention',
          message: 'The restore could not be finalized or rolled back automatically.',
          detail: `${errorMessage}\n\nYou may close the app. Your recovery folders have been preserved.`,
          buttons: ['OK'],
          noLink: true,
        });
      }
      return {
        success: false,
        rolledBack: false,
        rollbackFailed: true,
        error: errorMessage,
        failedRestorePath,
        recoveryPath: context.recoveryPath || '',
      };
    } finally {
      if (activeDataOperation === 'restore rollback') activeDataOperation = '';
      restoreRollbackPromise = null;
      broadcastBackupPreferences();
    }
  })();

  return restoreRollbackPromise;
}

function beginRestoreFinalization(context) {
  clearRestoreFinalizationState();
  rendererRestoreApplicationPending = true;
  restoreFinalizationContext = {
    ...context,
    state: 'pending',
    timeout: null,
  };
  restoreFinalizationContext.timeout = setTimeout(() => {
    rollbackPendingRestoreFinalization(
      'The restored browser data was not confirmed within the safety timeout.',
    ).then((result) => {
      if (result?.rolledBack && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.reload();
      }
    }).catch((error) => {
      console.error('Timed restore finalization rollback failed:', error);
    });
  }, RESTORE_FINALIZATION_TIMEOUT_MS);
  restoreFinalizationContext.timeout.unref?.();
  broadcastBackupPreferences();
}

function recoverInterruptedRestoreBeforeStartup() {
  const journalPath = getRestoreFinalizationJournalPath();
  if (!fs.existsSync(journalPath)) return null;

  const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
  const { dataPath } = getPocketBasePaths();
  const userDataPath = app.getPath('userData');
  const expectedRecoveryRoot = path.join(userDataPath, 'recovery_backups');
  if (
    Number(journal.version) !== 1
    || path.resolve(journal.dataPath || '') !== path.resolve(dataPath)
    || path.resolve(journal.recoveryRoot || '') !== path.resolve(expectedRecoveryRoot)
    || !isPathInside(journal.recoveryPath || '', expectedRecoveryRoot)
    || !isPathInside(journal.rendererRecoveryPath || '', expectedRecoveryRoot)
  ) {
    throw new Error('The interrupted-restore recovery journal contains unsafe paths.');
  }

  let failedRestorePath = '';
  if (journal.liveDataMoved) {
    if (!fs.existsSync(journal.recoveryPath)) {
      throw new Error(
        'The previous database recovery folder is missing. Automatic startup rollback was stopped.',
      );
    }
    if (fs.existsSync(dataPath)) {
      failedRestorePath = getAvailableFailedRestorePath(expectedRecoveryRoot);
      fs.renameSync(dataPath, failedRestorePath);
    }
    fs.renameSync(journal.recoveryPath, dataPath);
  } else {
    if (fs.existsSync(dataPath)) {
      failedRestorePath = getAvailableFailedRestorePath(expectedRecoveryRoot);
      fs.renameSync(dataPath, failedRestorePath);
    }
    fs.mkdirSync(dataPath, { recursive: true });
  }

  stagePendingRendererRecovery(journal.rendererRecoveryPath);
  removeFileIfPresent(journalPath);
  removeFileIfPresent(journal.rendererRecoveryPath);
  return { recovered: true, failedRestorePath };
}

function getAvailableBackupPath(destinationPath, prefix) {
  const baseName = `${prefix}${createBackupTimestamp()}`;
  let backupPath = path.join(destinationPath, baseName);
  let suffix = 1;
  while (fs.existsSync(backupPath)) {
    backupPath = path.join(destinationPath, `${baseName}-${suffix}`);
    suffix += 1;
  }
  return backupPath;
}

async function createAtomicApplicationBackup({
  destinationPath,
  rendererData,
  prefix,
  trigger,
  managedByRetention,
}) {
  const resolvedDestination = assertWritableBackupDestination(destinationPath);
  const { dataPath, legacyDevDataPath } = getPocketBasePaths();
  ensurePocketBaseDataDir(dataPath, legacyDevDataPath);
  const { serialized: rendererDataJson } = normalizeRendererBackupData(rendererData);
  const backupPath = getAvailableBackupPath(resolvedDestination, prefix);
  const backupName = path.basename(backupPath);
  const stagingPath = path.join(
    resolvedDestination,
    `.${backupName}.partial-${process.pid}-${Date.now()}`,
  );
  await assertTrackedPocketBaseForDataOperation();
  const pocketBaseWasRunning = true;
  let operationError = null;
  let restartError = null;
  let backupInstalled = false;

  try {
    if (pocketBaseWasRunning) {
      await stopPocketBaseAndWait();
    }

    await fs.promises.mkdir(stagingPath, { recursive: false });
    await fs.promises.cp(dataPath, path.join(stagingPath, 'pb_data'), {
      recursive: true,
      errorOnExist: true,
    });
    validatePocketBaseDataDirectory(path.join(stagingPath, 'pb_data'));

    await fs.promises.writeFile(
      path.join(stagingPath, 'renderer-data.json'),
      rendererDataJson,
      'utf8',
    );
    await fs.promises.writeFile(
      path.join(stagingPath, 'backup-manifest.json'),
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_FORMAT_VERSION,
        createdAt: new Date().toISOString(),
        appVersion: app.getVersion(),
        trigger,
        managedByRetention: managedByRetention === true,
      }, null, 2),
      'utf8',
    );

    await fs.promises.rename(stagingPath, backupPath);
    backupInstalled = true;
  } catch (error) {
    operationError = error;
  } finally {
    if (!backupInstalled && isPathInside(stagingPath, resolvedDestination)) {
      try {
        await fs.promises.rm(stagingPath, { recursive: true, force: true });
      } catch (error) {
        console.error('Incomplete backup staging folder could not be removed:', error);
      }
    }

    if (pocketBaseWasRunning) {
      try {
        await restartPocketBaseAfterDataOperation();
      } catch (error) {
        restartError = error;
      }
    }
  }

  if (operationError || restartError) {
    const details = [];
    if (operationError) details.push(operationError.message);
    if (restartError) details.push(`PocketBase restart failed: ${restartError.message}`);
    const error = new Error(details.join(' '));
    if (backupInstalled) error.backupPath = backupPath;
    throw error;
  }

  return backupPath;
}

function readManagedAutomaticBackup(candidatePath) {
  try {
    const manifestPath = path.join(candidatePath, 'backup-manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (
      manifest.format !== BACKUP_FORMAT
      || manifest.managedByRetention !== true
      || typeof manifest.createdAt !== 'string'
    ) {
      return null;
    }
    const createdAt = Date.parse(manifest.createdAt);
    if (!Number.isFinite(createdAt)) return null;
    return { candidatePath, createdAt };
  } catch (_) {
    return null;
  }
}

function pruneAutomaticBackups(destinationPath, retentionCount) {
  const safeRetentionCount = VALID_BACKUP_RETENTION_COUNTS.has(Number(retentionCount))
    ? Number(retentionCount)
    : DEFAULT_BACKUP_PREFERENCES.retentionCount;
  const resolvedDestination = resolveExistingDirectory(destinationPath);
  const entries = fs.readdirSync(resolvedDestination, { withFileTypes: true });
  const candidates = entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(AUTOMATIC_BACKUP_PREFIX))
    .map((entry) => {
      const candidatePath = path.join(resolvedDestination, entry.name);
      if (
        path.dirname(candidatePath) !== resolvedDestination
        || !isPathInside(candidatePath, resolvedDestination)
        || fs.lstatSync(candidatePath).isSymbolicLink()
      ) {
        return null;
      }
      return readManagedAutomaticBackup(candidatePath);
    })
    .filter(Boolean)
    .sort((left, right) => right.createdAt - left.createdAt);

  const removedPaths = [];
  candidates.slice(safeRetentionCount).forEach(({ candidatePath }) => {
    if (
      path.basename(candidatePath).startsWith(AUTOMATIC_BACKUP_PREFIX)
      && isPathInside(candidatePath, resolvedDestination)
    ) {
      fs.rmSync(candidatePath, { recursive: true, force: true });
      removedPaths.push(candidatePath);
    }
  });
  return removedPaths;
}

function runExclusiveDataOperation(operationName, work) {
  if (activeDataOperation || rendererRestoreApplicationPending || restoreRollbackPromise) {
    const blockingOperation = activeDataOperation
      || (restoreRollbackPromise ? 'restore rollback' : 'restore finalization');
    return Promise.resolve({
      canceled: false,
      success: false,
      busy: true,
      error: `A ${blockingOperation} operation is already in progress.`,
    });
  }

  activeDataOperation = operationName;
  broadcastBackupPreferences();
  const operationPromise = Promise.resolve()
    .then(work)
    .finally(() => {
      if (activeDataOperationPromise === operationPromise) {
        activeDataOperation = '';
        activeDataOperationPromise = null;
        broadcastBackupPreferences();
      }
    });
  activeDataOperationPromise = operationPromise;
  return operationPromise;
}

function recordBackupFailure(preferences, error, trigger) {
  return saveBackupPreferences({
    ...preferences,
    lastAttemptAt: new Date().toISOString(),
    lastError: error.message || String(error),
    lastTrigger: trigger,
  });
}

async function backupApplicationData(rendererData = {}) {
  return runExclusiveDataOperation('backup', async () => {
    const preferences = loadBackupPreferences();
    const configuredDefault = isExistingDirectory(preferences.destinationPath)
      ? preferences.destinationPath
      : app.getPath('documents');
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose Where to Save the Data Backup',
      buttonLabel: 'Save Backup Here',
      defaultPath: configuredDefault,
      properties: ['openDirectory', 'createDirectory'],
    });

    if (result.canceled || !result.filePaths[0]) {
      return { canceled: true };
    }

    try {
      const backupPath = await createAtomicApplicationBackup({
        destinationPath: result.filePaths[0],
        rendererData,
        prefix: MANUAL_BACKUP_PREFIX,
        trigger: 'manual',
        managedByRetention: false,
      });
      return { canceled: false, success: true, backupPath };
    } catch (error) {
      console.error('Data backup failed:', error);
      return {
        canceled: false,
        success: false,
        backupPath: error.backupPath || '',
        error: error.message,
      };
    }
  });
}

async function deleteAllBusinessData(payload = {}) {
  await requireActiveAppUser(payload.authToken, 'Admin');
  if (String(payload.confirmation || '') !== 'DELETE ALL DATA') {
    throw new Error('Type DELETE ALL DATA exactly to confirm this action.');
  }
  const rendererData = payload.rendererData && typeof payload.rendererData === 'object'
    ? payload.rendererData
    : {};

  return runExclusiveDataOperation('data deletion', async () => {
    let backupPath = '';
    try {
      backupPath = await createAtomicApplicationBackup({
        destinationPath: app.getPath('documents'),
        rendererData,
        prefix: PRE_DELETE_BACKUP_PREFIX,
        trigger: 'pre-delete',
        managedByRetention: false,
      });

      const authorization = await getInternalSuperuserAuthorization();
      const collections = [
        'transaction_items',
        'transactions',
        'stock_movements',
        'products',
        'business_data',
        'login_history',
      ];
      const deletedByCollection = {};
      for (const collectionName of collections) {
        const recordIds = await listAllPocketBaseRecordIds(collectionName, authorization);
        deletedByCollection[collectionName] = await deletePocketBaseRecords(
          collectionName,
          recordIds,
          authorization,
        );
      }

      return {
        canceled: false,
        success: true,
        backupPath,
        deletedCount: Object.values(deletedByCollection)
          .reduce((sum, count) => sum + Number(count || 0), 0),
        deletedByCollection,
      };
    } catch (error) {
      console.error('Business data deletion failed:', error);
      return {
        canceled: false,
        success: false,
        backupPath: backupPath || error.backupPath || '',
        error: error.message || String(error),
      };
    }
  });
}

async function runAutomaticBackupNow(rendererData, trigger = 'on-demand') {
  return runExclusiveDataOperation('automatic backup', async () => {
    let preferences = loadBackupPreferences();
    const attemptAt = new Date().toISOString();
    preferences = saveBackupPreferences({
      ...preferences,
      lastAttemptAt: attemptAt,
      lastError: '',
      lastTrigger: trigger,
    });

    try {
      if (!preferences.destinationPath) {
        throw new Error('Choose an automatic backup location first.');
      }

      const snapshot = rendererData === undefined || rendererData === null
        ? await requestRendererBackupSnapshot()
        : rendererData;
      const backupPath = await createAtomicApplicationBackup({
        destinationPath: preferences.destinationPath,
        rendererData: snapshot,
        prefix: AUTOMATIC_BACKUP_PREFIX,
        trigger,
        managedByRetention: true,
      });

      let retentionWarning = '';
      try {
        pruneAutomaticBackups(preferences.destinationPath, preferences.retentionCount);
      } catch (error) {
        retentionWarning = `Backup succeeded, but old backups could not be removed: ${error.message}`;
        console.error(retentionWarning);
      }

      const completedAt = new Date().toISOString();
      saveBackupPreferences({
        ...preferences,
        lastAttemptAt: completedAt,
        lastSuccessAt: completedAt,
        lastBackupPath: backupPath,
        lastError: retentionWarning,
        lastTrigger: trigger,
      });
      return {
        canceled: false,
        success: true,
        backupPath,
        warning: retentionWarning,
        preferences: getPublicBackupPreferences(),
      };
    } catch (error) {
      console.error('Automatic data backup failed:', error);
      recordBackupFailure(preferences, error, trigger);
      return {
        canceled: false,
        success: false,
        backupPath: error.backupPath || '',
        error: error.message,
        preferences: getPublicBackupPreferences(),
      };
    }
  });
}

async function checkAutomaticBackupDue(trigger = 'scheduled') {
  if (
    isAppQuitting
    || activeDataOperation
    || rendererRestoreApplicationPending
    || restoreRollbackPromise
  ) return;
  const preferences = loadBackupPreferences();
  if (!isAutomaticBackupDue(preferences)) return;
  await runAutomaticBackupNow(undefined, trigger);
}

function queueAutomaticBackupCheck(trigger, delayMs = 0) {
  if (isAppQuitting) return;
  const timer = setTimeout(() => {
    checkAutomaticBackupDue(trigger).catch((error) => {
      console.error('Scheduled backup check failed:', error);
    });
  }, delayMs);
  timer.unref?.();
}

function startAutomaticBackupScheduler() {
  if (backupCheckTimer) return;
  backupCheckTimer = setInterval(() => {
    checkAutomaticBackupDue('hourly').catch((error) => {
      console.error('Hourly backup check failed:', error);
    });
  }, BACKUP_CHECK_INTERVAL_MS);
  backupCheckTimer.unref?.();
}

function stopAutomaticBackupScheduler() {
  if (backupCheckTimer) clearInterval(backupCheckTimer);
  if (backupStartupTimer) clearTimeout(backupStartupTimer);
  backupCheckTimer = null;
  backupStartupTimer = null;
}

async function restoreApplicationData(rendererRecoveryPayload = {}) {
  return runExclusiveDataOperation('restore', async () => {
    const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Select a Hardware POS Data Backup',
    buttonLabel: 'Select Backup',
    properties: ['openDirectory'],
  });

  if (selection.canceled || !selection.filePaths[0]) {
    return { canceled: true };
  }

  const { dataPath } = getPocketBasePaths();
  const source = resolveRestoreSource(selection.filePaths[0]);

  try {
    validatePocketBaseDataDirectory(source.dataDirectory);
    if (isPathInside(source.dataDirectory, dataPath)) {
      throw new Error('Select a backup folder, not the data folder currently in use.');
    }
  } catch (error) {
    await dialog.showMessageBox(mainWindow, {
      type: 'error',
      title: 'Invalid Data Backup',
      message: 'This folder cannot be restored.',
      detail: error.message,
    });
    return { canceled: false, success: false, error: error.message };
  }

  const confirmation = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Restore Data',
    message: 'Replace the current system data with this backup?',
    detail: [
      `Backup: ${selection.filePaths[0]}`,
      '',
      'The app will preserve the current database in a recovery folder, restore the selected backup, and return you to the login screen.',
    ].join('\n'),
    buttons: ['Cancel', 'Restore Data'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });

  if (confirmation.response !== 1) {
    return { canceled: true };
  }

  const userDataPath = app.getPath('userData');
  const recoveryRoot = path.join(userDataPath, 'recovery_backups');
  const restoreTimestamp = createBackupTimestamp();
  const recoveryPath = path.join(recoveryRoot, `pre-restore-${restoreTimestamp}`);
  const rendererRecoveryPath = path.join(
    recoveryRoot,
    `pre-restore-${restoreTimestamp}-renderer.json`,
  );
  const journalPath = getRestoreFinalizationJournalPath();
  const restoreTempPath = path.join(userDataPath, `pb_data-restoring-${Date.now()}`);
  let liveDataMoved = false;
  let restoredDataInstalled = false;
  let finalizationJournalWritten = false;
  let rollbackSucceeded = false;

  try {
    const rendererData = readRendererBackup(source.rendererDataPath);
    const rendererRecovery = normalizeRendererRecoveryData(rendererRecoveryPayload);
    fs.mkdirSync(recoveryRoot, { recursive: true });
    fs.writeFileSync(rendererRecoveryPath, rendererRecovery.serialized, 'utf8');
    await assertTrackedPocketBaseForDataOperation();
    await stopPocketBaseAndWait();

    fs.cpSync(source.dataDirectory, restoreTempPath, {
      recursive: true,
      errorOnExist: true,
    });
    validatePocketBaseDataDirectory(restoreTempPath);

    if (fs.existsSync(dataPath)) {
      fs.renameSync(dataPath, recoveryPath);
      liveDataMoved = true;
    }

    fs.renameSync(restoreTempPath, dataPath);
    restoredDataInstalled = true;
    const finalizationContext = {
      dataPath,
      recoveryRoot,
      recoveryPath,
      rendererRecoveryPath,
      journalPath,
      liveDataMoved,
    };
    writeJsonFileAtomically(journalPath, {
      version: 1,
      createdAt: new Date().toISOString(),
      ...finalizationContext,
    });
    finalizationJournalWritten = true;
    await restartPocketBaseAfterDataOperation();
    beginRestoreFinalization(finalizationContext);

    return {
      canceled: false,
      success: true,
      recoveryPath: liveDataMoved ? recoveryPath : '',
      rendererData,
    };
  } catch (error) {
    console.error('Data restore failed:', error);

    try {
      await stopPocketBaseAndWait();
      if (restoredDataInstalled && fs.existsSync(dataPath)) {
        fs.rmSync(dataPath, { recursive: true, force: true });
      }
      if (liveDataMoved && fs.existsSync(recoveryPath) && !fs.existsSync(dataPath)) {
        fs.renameSync(recoveryPath, dataPath);
      }
      if (fs.existsSync(restoreTempPath)) {
        fs.rmSync(restoreTempPath, { recursive: true, force: true });
      }
      await restartPocketBaseAfterDataOperation();
      rollbackSucceeded = true;
    } catch (rollbackError) {
      console.error('Data restore rollback failed:', rollbackError);
    }

    if (rollbackSucceeded || !finalizationJournalWritten) {
      removeFileIfPresent(journalPath);
      removeFileIfPresent(rendererRecoveryPath);
    }

      return { canceled: false, success: false, error: error.message };
    }
  });
}

function getRendererEntry() {
  if (app.isPackaged) {
    return 'hardware-pos://app/main_window/index.html';
  }
  if (typeof MAIN_WINDOW_WEBPACK_ENTRY !== 'undefined') {
    return MAIN_WINDOW_WEBPACK_ENTRY;
  }

  return `file://${path.join(__dirname, '../renderer/main_window/index.html')}`;
}

function registerPackagedRendererProtocol() {
  if (!app.isPackaged) return;
  const rendererRoot = path.resolve(__dirname, '../renderer');
  protocol.handle('hardware-pos', (request) => {
    const requestUrl = new URL(request.url);
    if (requestUrl.hostname !== 'app') {
      return new Response('Not found', { status: 404 });
    }
    const relativePath = decodeURIComponent(requestUrl.pathname || '/')
      .replace(/^\/+/, '') || 'index.html';
    const targetPath = path.resolve(rendererRoot, relativePath);
    if (
      targetPath !== rendererRoot
      && !targetPath.startsWith(`${rendererRoot}${path.sep}`)
    ) {
      return new Response('Not found', { status: 404 });
    }
    return net.fetch(pathToFileURL(targetPath).toString());
  });
}

function getPreloadEntry() {
  if (typeof MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY !== 'undefined') {
    return MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY;
  }

  return path.join(__dirname, '../renderer/main_window/preload.js');
}

function registerWindowControls() {
  if (windowIpcRegistered) {
    return;
  }

  ipcMain.on('window-minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.on('window-maximize', () => {
    if (!mainWindow) {
      return;
    }

    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  });

  ipcMain.on('window-close', () => {
    if (activeDataOperation || rendererRestoreApplicationPending) return;
    rendererCloseApproved = true;
    mainWindow?.close();
  });

  ipcMain.on('app-close-ready', (event, payload = {}) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) return;
    rendererClosePreparationPending = false;
    if (activeDataOperation || rendererRestoreApplicationPending) return;
    if (payload.success !== true) return;
    rendererCloseApproved = true;
    mainWindow.close();
  });

  ipcMain.handle('get-offline-license-status', async (event) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return getOfflineLicenseStatus();
  });

  ipcMain.handle('import-offline-license', async (event) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Offline License',
      properties: ['openFile'],
      filters: [
        { name: 'Primeah License Files', extensions: ['license', 'json'] },
      ],
    });
    if (selection.canceled || !selection.filePaths[0]) {
      return { success: false, canceled: true, status: getOfflineLicenseStatus() };
    }
    try {
      const status = installOfflineLicenseDocument(selection.filePaths[0]);
      await ensureLicensedPocketBaseRuntime();
      startAutomaticBackupScheduler();
      return { success: true, canceled: false, status };
    } catch (error) {
      return {
        success: false,
        canceled: false,
        error: error?.message || 'The license could not be imported.',
        status: getOfflineLicenseStatus(),
      };
    }
  });

  ipcMain.handle('restore-renderer-applied', async (event, payload = {}) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      return { success: false };
    }
    if (payload.success === true) {
      if (!rendererRestoreApplicationPending || !restoreFinalizationContext) {
        return { success: false, error: 'The restore finalization window has already closed.' };
      }
      if (restoreFinalizationContext.state === 'rolling-back') {
        return restoreRollbackPromise
          ? await restoreRollbackPromise
          : { success: false, rolledBack: false, error: 'Restore rollback has already started.' };
      }
      if (restoreFinalizationContext.state !== 'pending') {
        return { success: false, error: 'The restore is not in a committable state.' };
      }
      removeRestoreFinalizationFiles(restoreFinalizationContext);
      clearRestoreFinalizationState();
      return { success: true };
    }
    console.error('Renderer failed to apply restored browser data:', payload.error || 'Unknown error');
    return rollbackPendingRestoreFinalization(
      payload.error || 'The renderer could not apply restored browser data.',
    );
  });

  ipcMain.handle('get-pending-renderer-recovery', async (event) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      return { pending: false };
    }
    const recoveryPath = getPendingRendererRecoveryPath();
    if (!fs.existsSync(recoveryPath)) return { pending: false };
    try {
      return { pending: true, data: readRendererRecoveryFile(recoveryPath) };
    } catch (error) {
      console.error('Pending renderer recovery could not be read:', error);
      return { pending: true, error: error.message };
    }
  });

  ipcMain.handle('renderer-recovery-applied', async (event, payload = {}) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      return { success: false };
    }
    if (payload.success === true) {
      removeFileIfPresent(getPendingRendererRecoveryPath());
      return { success: true };
    }
    return { success: false, error: payload.error || 'Renderer recovery was not applied.' };
  });

  ipcMain.handle('save-report-pdf', async (_event, { html, defaultPath }) => {
    const reportWindow = new BrowserWindow({
      show: false,
      icon: getAppIconPath(),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    try {
      await reportWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const pdfBuffer = await reportWindow.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: {
          marginType: 'custom',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
        },
      });

      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Save PDF Report',
        defaultPath,
        filters: [{ name: 'PDF Files', extensions: ['pdf'] }],
      });

      if (result.canceled || !result.filePath) {
        return { canceled: true };
      }

      fs.writeFileSync(result.filePath, pdfBuffer);
      return { canceled: false, filePath: result.filePath };
    } finally {
      reportWindow.close();
    }
  });

  ipcMain.handle('open-print-preview', async (event, payload = {}) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }

    const html = String(payload.html || '');
    const title = String(payload.title || 'Print Preview').slice(0, 120);
    if (!html.trim()) {
      return { success: false, error: 'Nothing was prepared for printing.' };
    }

    if (Buffer.byteLength(html, 'utf8') > MAX_PRINT_PREVIEW_HTML_BYTES) {
      return { success: false, error: 'The print preview is too large to open.' };
    }

    const previewWindow = new BrowserWindow({
      width: 900,
      height: 700,
      minWidth: 720,
      minHeight: 560,
      title,
      icon: getAppIconPath(),
      parent: mainWindow,
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });

    previewWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    previewWindow.webContents.on('will-navigate', (navigationEvent) => {
      navigationEvent.preventDefault();
    });

    try {
      await previewWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      previewWindow.show();
      previewWindow.focus();
      await new Promise(resolve => setTimeout(resolve, 200));

      const printResult = await new Promise((resolve) => {
        previewWindow.webContents.print({ printBackground: true }, (success, failureReason) => {
          resolve({ success, failureReason });
        });
      });

      if (!printResult.success) {
        if (/cancel/i.test(String(printResult.failureReason || ''))) {
          return { success: false, canceled: true };
        }
        return {
          success: false,
          error: printResult.failureReason || 'The print dialog could not be opened.',
        };
      }

      return { success: true };
    } catch (error) {
      console.error('Error opening print preview:', error);
      if (!previewWindow.isDestroyed()) {
        previewWindow.close();
      }
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('print-barcode', async (_event, { html }) => {
    const barcodeWindow = new BrowserWindow({
      show: false,
      icon: getAppIconPath(),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    try {
      await barcodeWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      
      // Wait a bit for the barcodes to render
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      // Save as PDF first
      const pdfBuffer = await barcodeWindow.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: {
          marginType: 'default',
        },
      });

      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Save Barcode PDF',
        defaultPath: `barcodes-${Date.now()}.pdf`,
        filters: [{ name: 'PDF Files', extensions: ['pdf'] }],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, canceled: true };
      }

      fs.writeFileSync(result.filePath, pdfBuffer);
      
      // Open the PDF with default viewer so user can print it
      const { shell } = require('electron');
      await shell.openPath(result.filePath);

      return { success: true, filePath: result.filePath };
    } catch (error) {
      console.error('Error printing barcode:', error);
      return { success: false, error: error.message };
    } finally {
      barcodeWindow.close();
    }
  });

  ipcMain.handle('register-app-user', async (event, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    const registration = appUserRegistrationQueue.then(
      () => registerLocalAppUser(payload),
      () => registerLocalAppUser(payload),
    );
    appUserRegistrationQueue = registration.catch(() => undefined);
    return registration;
  });

  ipcMain.handle('reset-app-user-password', async (event, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return resetAppUserPassword(payload);
  });

  ipcMain.handle('save-account-recovery-code', async (event, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return saveAccountRecoveryCode(payload);
  });

  ipcMain.handle('get-registration-status', async (event) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    await assertOwnedPocketBaseService();
    const authorization = await getInternalSuperuserAuthorization();
    const users = await fetchPocketBaseJson(
      '/api/collections/app_users/records?page=1&perPage=1',
      authorization,
    );
    return {
      canCreateInitialAdmin: Number(users.totalItems || 0) === 0 || localAdminRegistrationAvailable,
      localRegistrationTest: localRegistrationTestMode,
      localRegistrationAvailable: localAdminRegistrationAvailable,
      localAdminRecoveryEmail,
    };
  });

  ipcMain.handle('get-remembered-auth-session', (event) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return getRememberedAuthSession();
  });

  ipcMain.handle('save-remembered-auth-session', async (event, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    const activeUser = await requireActiveAppUser(payload?.token);
    if (String(activeUser.id || '') !== String(payload?.user?.id || '')) {
      throw new Error('The remembered login does not match the authenticated account.');
    }
    return saveRememberedAuthSession({ token: payload.token, user: activeUser });
  });

  ipcMain.handle('clear-remembered-auth-session', (event) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return clearRememberedAuthSession();
  });

  ipcMain.handle('get-persisted-system-logo', async (event) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return getPersistedSystemLogo();
  });

  ipcMain.handle('get-security-recovery-status', async (event) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return getLegacyAdminRecoveryStatus();
  });

  ipcMain.handle('complete-legacy-admin-recovery', async (event, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return completeLegacyAdminRecovery(payload);
  });

  ipcMain.handle('complete-pos-sale', async (event, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    const completion = posSaleQueue.then(
      () => completePosSale(payload),
      () => completePosSale(payload),
    );
    posSaleQueue = completion.catch(() => undefined);
    return completion;
  });

  ipcMain.handle('delete-pos-transaction', async (event, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    const deletion = posSaleQueue.then(
      () => deletePosTransaction(payload),
      () => deletePosTransaction(payload),
    );
    posSaleQueue = deletion.catch(() => undefined);
    return deletion;
  });

  ipcMain.handle('correct-sale-date', async (event, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    const correction = posSaleQueue.then(
      () => correctSaleDate(payload),
      () => correctSaleDate(payload),
    );
    posSaleQueue = correction.catch(() => undefined);
    return correction;
  });

  ipcMain.handle('record-auth-event', async (event, authToken, eventType) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return recordAuthenticationEvent(authToken, eventType);
  });

  ipcMain.handle('get-cashier-product-catalog', async (event, authToken) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return getCashierProductCatalog(authToken);
  });

  ipcMain.handle('get-cashier-stock-movements', async (event, authToken, options) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return getCashierStockMovements(authToken, options);
  });

  ipcMain.handle('manage-app-user', async (event, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    const operation = appUserManagementQueue.then(
      () => manageAppUser(payload),
      () => manageAppUser(payload),
    );
    appUserManagementQueue = operation.catch(() => undefined);
    return operation;
  });

  ipcMain.handle('backup-application-data', async (event, rendererData, authToken) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    await requireActiveAppUser(authToken, 'Admin');
    return backupApplicationData(rendererData);
  });

  ipcMain.handle('restore-application-data', async (event, rendererRecoveryData, authToken) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    await requireActiveAppUser(authToken, 'Admin');
    return restoreApplicationData(rendererRecoveryData);
  });

  ipcMain.handle('delete-all-business-data', async (event, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    return deleteAllBusinessData(payload);
  });

  ipcMain.handle('get-backup-preferences', async (event, authToken) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    // Backups announce progress while their owned database is restarting.
    if (activeDataOperationPromise) await activeDataOperationPromise.catch(() => undefined);
    await requireActiveAppUser(authToken, 'Admin');
    return getPublicBackupPreferences();
  });

  ipcMain.handle('choose-backup-directory', async (event, authToken) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    await requireActiveAppUser(authToken, 'Admin');
    return chooseBackupDirectory();
  });

  ipcMain.handle('update-backup-preferences', async (event, patch, authToken) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    await requireActiveAppUser(authToken, 'Admin');
    const preferences = updateStoredBackupPreferences(patch);
    if (preferences.enabled) {
      queueAutomaticBackupCheck('preferences-updated', 1000);
    }
    return { success: true, preferences: getPublicBackupPreferences() };
  });

  ipcMain.handle('run-automatic-backup-now', async (event, rendererData, authToken) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('This request did not come from the application window.');
    }
    await requireActiveAppUser(authToken, 'Admin');
    return runAutomaticBackupNow(rendererData, 'on-demand');
  });

  ipcMain.on('backup-snapshot-response', settleBackupSnapshotRequest);

  windowIpcRegistered = true;
}

function createWindow() {
  rendererCloseApproved = false;
  rendererClosePreparationPending = false;
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 680,
    icon: getAppIconPath(),
    frame: false,
    resizable: true,
    webPreferences: {
      preload: getPreloadEntry(),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl) => {
    console.error(
      `[renderer] Failed to load ${validatedUrl || getRendererEntry()}: `
      + `${errorDescription} (${errorCode})`,
    );
  });
  mainWindow.webContents.on('console-message', (details) => {
    const level = details?.level || 'log';
    const message = details?.message || '';
    if (level === 'error' || level === 'warning') {
      console.error(`[renderer:${level}] ${message}`);
    }
  });
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const currentUrl = mainWindow?.webContents.getURL() || '';
    if (currentUrl && targetUrl !== currentUrl) {
      event.preventDefault();
    }
  });

  registerWindowControls();

  mainWindow.webContents.once('did-finish-load', () => {
    if (!getOfflineLicenseStatus().valid || !isPocketBaseChildAlive()) {
      return;
    }
    backupStartupTimer = setTimeout(() => {
      backupStartupTimer = null;
      checkAutomaticBackupDue('startup').catch((error) => {
        console.error('Startup backup check failed:', error);
      });
    }, BACKUP_STARTUP_DELAY_MS);
    backupStartupTimer.unref?.();
    broadcastBackupPreferences();
  });

  mainWindow.webContents.on('render-process-gone', (_event, details = {}) => {
    if (!rendererRestoreApplicationPending) return;
    rollbackPendingRestoreFinalization(
      `The app renderer stopped during restore finalization (${details.reason || 'unknown reason'}).`,
    ).then((result) => {
      if (result?.rolledBack && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.reload();
      }
    }).catch((error) => {
      console.error('Renderer-crash restore rollback failed:', error);
    });
  });

  mainWindow.loadURL(getRendererEntry());

  mainWindow.on('close', (event) => {
    if (activeDataOperation || rendererRestoreApplicationPending) {
      event.preventDefault();
      rendererCloseApproved = false;
      rendererClosePreparationPending = false;
      return;
    }
    if (rendererCloseApproved || isAppQuitting || mainWindow?.isDestroyed()) return;
    event.preventDefault();
    if (rendererClosePreparationPending) return;
    rendererClosePreparationPending = true;
    mainWindow.webContents.send('prepare-app-close');
  });

  mainWindow.on('closed', () => {
    if (backupStartupTimer) {
      clearTimeout(backupStartupTimer);
      backupStartupTimer = null;
    }
    rejectPendingBackupSnapshots('The app window closed before the backup snapshot was ready.');
    rendererClosePreparationPending = false;
    mainWindow = null;
  });
}

if (gotSingleInstanceLock) {
  app.whenReady().then(async () => {
    registerPackagedRendererProtocol();
    loadBackupPreferences();
    let interruptedRestoreRecovery = null;
    let interruptedRestoreError = null;
    try {
      interruptedRestoreRecovery = recoverInterruptedRestoreBeforeStartup();
    } catch (error) {
      interruptedRestoreError = error;
      console.error('Interrupted restore could not be recovered automatically:', error);
    }
    const licenseStatus = getOfflineLicenseStatus();
    if (!licenseStatus.valid) {
      createWindow();
      return;
    }
    try {
      await ensureLicensedPocketBaseRuntime();
    } catch (error) {
      console.error('PocketBase startup ownership check failed:', error);
      await dialog.showMessageBox({
        type: 'error',
        title: 'Database Port Is Unavailable',
        message: 'The POS could not safely connect to its local database.',
        detail: `${error.message}\n\nClose other copies of PocketBase or restart the computer, then open the POS again.`,
        buttons: ['Close'],
        noLink: true,
      });
      stopPocketBase();
      app.quit();
      return;
    }
    createWindow();
    if (interruptedRestoreRecovery?.recovered) {
      await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: 'Interrupted Restore Recovered',
        message: 'An interrupted restore was rolled back safely.',
        detail: interruptedRestoreRecovery.failedRestorePath
          ? `The interrupted restored database was preserved at:\n${interruptedRestoreRecovery.failedRestorePath}`
          : 'The previous database was restored.',
        buttons: ['OK'],
        noLink: true,
      });
    } else if (interruptedRestoreError) {
      await dialog.showMessageBox(mainWindow, {
        type: 'error',
        title: 'Restore Recovery Needs Attention',
        message: 'An interrupted restore could not be recovered automatically.',
        detail: interruptedRestoreError.message,
        buttons: ['OK'],
        noLink: true,
      });
    }
    startAutomaticBackupScheduler();
    powerMonitor.on('resume', () => {
      queueAutomaticBackupCheck('resume', 1000);
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on('second-instance', () => {
    if (!mainWindow) {
      return;
    }

    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }

    mainWindow.focus();
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  isAppQuitting = true;

  if (
    activeDataOperation
    || activeDataOperationPromise
    || rendererRestoreApplicationPending
    || restoreRollbackPromise
  ) {
    event.preventDefault();
    isAppQuitting = false;
    return;
  }

  stopAutomaticBackupScheduler();
  rejectPendingBackupSnapshots('The app is closing.');
  stopPocketBase();
});
app.on('will-quit', stopPocketBase);
