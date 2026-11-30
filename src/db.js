/**
 * PocketBase Database Service Module
 * Thin wrapper around PocketBase REST API using fetch()
 * Base URL: http://127.0.0.1:8090
 */

const PB_URL = 'http://127.0.0.1:8090';
// Keep the client deadline comfortably above PocketBase's server-side batch
// timeout so a timed-out request can never have an unknown commit outcome.
const API_TIMEOUT_MS = 15000;

// Auth state
let authToken = '';
let authUser = null;
let activeWriteRequestCount = 0;
let lastWriteFinishedAt = 0;
let writeActivityVersion = 0;
const AUTH_PERSIST_KEY = 'posAuthSessionV1';

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch (_) {
    return null;
  }
}

function readPersistedAuth() {
  try {
    const sessionRaw = window.sessionStorage.getItem(AUTH_PERSIST_KEY);
    const sessionParsed = sessionRaw ? safeJsonParse(sessionRaw) : null;
    if (sessionParsed && sessionParsed.token) return { ...sessionParsed, storage: 'session' };
  } catch (_) { /* ignore */ }

  try {
    const localRaw = window.localStorage.getItem(AUTH_PERSIST_KEY);
    const localParsed = localRaw ? safeJsonParse(localRaw) : null;
    if (localParsed && localParsed.token) return { ...localParsed, storage: 'legacy-local' };
  } catch (_) { /* ignore */ }

  return null;
}

export function persistAuthSession({ token, user } = {}) {
  if (!token || !user) return;
  window.sessionStorage.setItem(AUTH_PERSIST_KEY, JSON.stringify({
    token,
    user,
    savedAt: new Date().toISOString(),
  }));
  // Persistent sessions are encrypted by the Electron main process. Remove
  // any token saved by older versions from renderer-accessible localStorage.
  window.localStorage.removeItem(AUTH_PERSIST_KEY);
}

export function restorePersistedAuthSession() {
  const persisted = readPersistedAuth();
  if (!persisted) return null;
  authToken = persisted.token || '';
  authUser = persisted.user || null;
  return { token: authToken, user: authUser, storage: persisted.storage || '' };
}

export function adoptAuthSession({ token, user } = {}) {
  if (!token || !user?.id) return null;
  authToken = String(token);
  authUser = user;
  persistAuthSession({ token: authToken, user: authUser });
  return { token: authToken, user: authUser };
}

export async function refreshAuthSession() {
  if (!authToken) throw new Error('No saved session is available.');
  try {
    const data = await api('POST', '/api/collections/app_users/auth-refresh');
    if (String(data.record?.status || 'Active').toLowerCase() !== 'active') {
      throw new Error('This account is inactive. Ask an administrator to reactivate it.');
    }
    authToken = data.token;
    authUser = data.record;
    return { token: authToken, user: authUser };
  } catch (error) {
    authToken = '';
    authUser = null;
    clearPersistedAuthSession();
    throw error;
  }
}

export function clearPersistedAuthSession() {
  try { window.localStorage.removeItem(AUTH_PERSIST_KEY); } catch (_) { /* ignore */ }
  try { window.sessionStorage.removeItem(AUTH_PERSIST_KEY); } catch (_) { /* ignore */ }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function headers(extra = {}) {
  const h = { 'Content-Type': 'application/json', ...extra };
  if (authToken) h['Authorization'] = `Bearer ${authToken}`;
  return h;
}

function formatPocketBaseError(errBody, fallback) {
  const messages = [];
  const fieldErrors = errBody && typeof errBody.data === 'object' ? errBody.data : null;

  if (fieldErrors) {
    // If this is a PocketBase batch failure, unpack individual subrequest errors
    if (fieldErrors.requests && typeof fieldErrors.requests === 'object') {
      Object.entries(fieldErrors.requests).forEach(([idx, reqErr]) => {
        const itemNum = parseInt(idx, 10) + 1;
        const subResponse = reqErr?.response;
        const subData = (subResponse && typeof subResponse.data === 'object' && subResponse.data)
          || (reqErr && typeof reqErr.data === 'object' && reqErr.data)
          || null;
        let foundFieldMsg = false;
        if (subData && Object.keys(subData).length > 0) {
          Object.entries(subData).forEach(([subField, subDetail]) => {
            const msg = typeof subDetail === 'string' ? subDetail : (subDetail?.message || JSON.stringify(subDetail));
            messages.push(`Item #${itemNum} (${subField}: ${msg})`);
            foundFieldMsg = true;
          });
        }
        if (!foundFieldMsg) {
          const detailMsg = subResponse?.message || reqErr?.message;
          if (detailMsg) {
            messages.push(`Item #${itemNum}: ${detailMsg}`);
          }
        }
      });
    }

    Object.entries(fieldErrors).forEach(([field, detail]) => {
      if (field === 'requests') return;
      if (!detail) return;
      if (typeof detail === 'string') {
        messages.push(`${field}: ${detail}`);
      } else if (detail.message) {
        messages.push(`${field}: ${detail.message}`);
      }
    });
  }

  if (messages.length > 0) return messages.join('; ');
  return (errBody && errBody.message) || fallback;
}

function getHistoryAccountName(record = {}) {
  return String(record.username || record.email || record.fullname || 'User').slice(0, 120);
}

export async function api(method, path, body = null) {
  const normalizedMethod = String(method || 'GET').toUpperCase();
  const tracksWrite = normalizedMethod !== 'GET' && normalizedMethod !== 'HEAD';
  if (tracksWrite) {
    activeWriteRequestCount += 1;
    writeActivityVersion += 1;
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
    const opts = { method: normalizedMethod, headers: headers(), signal: controller.signal };
    if (body) opts.body = JSON.stringify(body);
    try {
      const res = await fetch(`${PB_URL}${path}`, opts);
      if (!res.ok) {
        let errMsg = `PocketBase ${normalizedMethod} ${path} failed (${res.status})`;
        let errBody = null;
        try {
          errBody = await res.json();
          errMsg = formatPocketBaseError(errBody, errMsg);
        } catch (_) { /* ignore */ }
        console.error('[db] PocketBase request failed:', normalizedMethod, path, res.status, errBody);
        const error = new Error(errMsg);
        error.status = res.status;
        error.data = errBody;
        if (res.status === 401 && authToken) {
          authToken = '';
          authUser = null;
          clearPersistedAuthSession();
        }
        throw error;
      }
      if (res.status === 204) return null;
      return res.json();
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new Error(`PocketBase did not respond within ${API_TIMEOUT_MS / 1000} seconds.`);
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  } finally {
    if (tracksWrite) {
      activeWriteRequestCount = Math.max(0, activeWriteRequestCount - 1);
      lastWriteFinishedAt = Date.now();
      writeActivityVersion += 1;
    }
  }
}

export async function waitForPendingWrites({ timeoutMs = 30000, quietMs = 350 } = {}) {
  const startedAt = Date.now();
  while (true) {
    const quietFor = lastWriteFinishedAt ? Date.now() - lastWriteFinishedAt : quietMs;
    if (activeWriteRequestCount === 0 && quietFor >= quietMs) return;
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error('PocketBase is still saving data. Please try again in a moment.');
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

export function getPendingWriteState() {
  return {
    activeCount: activeWriteRequestCount,
    lastFinishedAt: lastWriteFinishedAt,
    version: writeActivityVersion,
  };
}

/**
 * Health check — returns true if PocketBase is reachable
 */
export async function healthCheck() {
  try {
    const res = await fetch(`${PB_URL}/api/health`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch (err) {
    return false;
  }
}

// ─── AUTH ──────────────────────────────────────────────────────────────────────

export async function login(identity, password) {
  const data = await api('POST', '/api/collections/app_users/auth-with-password', {
    identity,
    password,
  });
  if (String(data.record?.status || 'Active').toLowerCase() !== 'active') {
    authToken = '';
    authUser = null;
    clearPersistedAuthSession();
    throw new Error('This account is inactive. Ask an administrator to reactivate it.');
  }
  authToken = data.token;
  authUser = data.record;
  // Update lastLogin
  try {
    await api('PATCH', `/api/collections/app_users/records/${authUser.id}`, {
      lastLogin: new Date().toISOString(),
    });
  } catch (_) { /* non-critical */ }
  // Log login history through the trusted main process so identity, role, and
  // timestamp cannot be forged by renderer code.
  try {
    await window.electronAPI?.recordAuthEvent?.(authToken, 'login');
  } catch (err) {
    console.warn('[db] Login history could not be saved:', err.message);
  }
  return { token: data.token, user: data.record };
}

export async function logLogout(userId, username, role) {
  try {
    await window.electronAPI?.recordAuthEvent?.(authToken, 'logout');
  } catch (err) {
    console.warn('[db] Logout history could not be saved:', err.message);
  }
}

export async function getLoginHistory(options = {}) {
  const { page = 1, perPage = 200, sort = '-timestamp', filter = '' } = options;
  let path = `/api/collections/login_history/records?page=${page}&perPage=${perPage}&sort=${sort}`;
  if (filter) path += `&filter=${encodeURIComponent(filter)}`;
  return api('GET', path);
}

export async function register({ email, password, passwordConfirm, fullname, phone, recoveryCode }) {
  try {
    if (!window.electronAPI?.registerAppUser) {
      throw new Error('Secure account registration is unavailable.');
    }
    const result = await window.electronAPI.registerAppUser({
      email,
      password,
      passwordConfirm,
      fullname,
      phone: phone || '',
      recoveryCode: recoveryCode || '',
    });
    return result;
  } catch (err) {
    const message = String(err?.message || 'Account could not be created.')
      .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
    throw new Error(message || 'Account could not be created.');
  }
}

export function logout() {
  authToken = '';
  authUser = null;
  clearPersistedAuthSession();
}

export function getAuthUser() {
  return authUser;
}

export function getAuthToken() {
  return authToken;
}

export function isAuthenticated() {
  return !!authToken;
}

// ─── PRODUCTS ─────────────────────────────────────────────────────────────────

export async function getProducts({ page = 1, perPage = 50, sort = '-created', filter = '' } = {}) {
  let path = `/api/collections/products/records?page=${page}&perPage=${perPage}&sort=${sort}`;
  if (filter) path += `&filter=${encodeURIComponent(filter)}`;
  return api('GET', path);
}

export async function getAllProducts() {
  if (String(authUser?.role || '').toLowerCase() === 'cashier') {
    if (!window.electronAPI?.getCashierProductCatalog) {
      throw new Error('The secure cashier product catalog is unavailable.');
    }
    return window.electronAPI.getCashierProductCatalog(authToken);
  }
  const perPage = 500;
  const firstPage = await api(
    'GET',
    `/api/collections/products/records?page=1&perPage=${perPage}&sort=name`
  );
  const items = [...(firstPage.items || [])];
  const totalPages = Math.max(1, Number(firstPage.totalPages || 1));

  for (let page = 2; page <= totalPages; page += 1) {
    const result = await api(
      'GET',
      `/api/collections/products/records?page=${page}&perPage=${perPage}&sort=name`
    );
    items.push(...(result.items || []));
  }

  return {
    ...firstPage,
    page: 1,
    perPage,
    items,
  };
}

export async function getProduct(id) {
  return api('GET', `/api/collections/products/records/${id}`);
}

export async function createProduct(data) {
  return api('POST', '/api/collections/products/records', data);
}

export async function updateProduct(id, data) {
  return api('PATCH', `/api/collections/products/records/${id}`, data);
}

export async function deleteProduct(id) {
  return api('DELETE', `/api/collections/products/records/${id}`);
}

// ─── STOCK MOVEMENTS ──────────────────────────────────────────────────────────

export async function getStockMovements({ page = 1, perPage = 50, sort = '-occurredAt' } = {}) {
  if (String(authUser?.role || '').toLowerCase() === 'cashier' && window.electronAPI?.getCashierStockMovements) {
    try {
      return await window.electronAPI.getCashierStockMovements(authToken, { page, perPage, sort });
    } catch (err) {
      console.warn('[db] getCashierStockMovements failed, falling back to direct API:', err);
    }
  }
  let path = `/api/collections/stock_movements/records?page=${page}&perPage=${perPage}`;
  if (sort) path += `&sort=${encodeURIComponent(sort)}`;
  return api('GET', path);
}

export async function createStockMovement(data) {
  return api('POST', '/api/collections/stock_movements/records', data);
}

export async function deleteStockMovement(id) {
  return api('DELETE', `/api/collections/stock_movements/records/${id}`);
}

export async function executeBatch(requests = []) {
  if (!Array.isArray(requests) || requests.length === 0) return [];
  // The bundled PocketBase migration enables up to 250 atomic requests.
  // Never split a logical save: a later failure would leave earlier chunks committed.
  if (requests.length > 250) {
    throw new Error('This save exceeds 250 database operations. Save fewer items at a time. No changes were saved.');
  }
  return api('POST', '/api/batch', {
    requests: requests.map(request => ({
      method: String(request.method || 'GET').toUpperCase(),
      url: String(request.url || ''),
      body: request.body ?? null,
    })),
  });
}

// ─── TRANSACTIONS ─────────────────────────────────────────────────────────────

export async function getTransactions({ page = 1, perPage = 50, sort = '', filter = '' } = {}) {
  let path = `/api/collections/transactions/records?page=${page}&perPage=${perPage}`;
  if (sort) path += `&sort=${sort}`;
  if (filter) path += `&filter=${encodeURIComponent(filter)}`;
  return api('GET', path);
}

export async function getTransaction(id) {
  return api('GET', `/api/collections/transactions/records/${id}`);
}

export async function createTransaction(data) {
  // The canonical line items are stored in the transaction's JSON `items`
  // field. Keeping this as one request avoids a transaction record being
  // committed while a redundant side-table item write fails.
  return api('POST', '/api/collections/transactions/records', data);
}

export async function getTransactionItems(transactionId) {
  return api('GET', `/api/collections/transaction_items/records?filter=(transactionId='${transactionId}')`);
}

export async function updateTransaction(id, data) {
  return api('PATCH', `/api/collections/transactions/records/${id}`, data);
}

// ─── USERS (app_users auth collection) ────────────────────────────────────────

export async function getUsers({ page = 1, perPage = 50, sort = '', filter = '' } = {}) {
  if (window.electronAPI?.manageAppUser && authToken) {
    try {
      const res = await window.electronAPI.manageAppUser({
        authToken,
        action: 'list',
      });
      if (res && Array.isArray(res.items)) {
        return res;
      }
    } catch (_) {
      // Fall back to direct API query if IPC cannot fulfill
    }
  }

  let path = `/api/collections/app_users/records?page=${page}&perPage=${perPage}`;
  const effectiveSort = sort === '-created' ? '' : sort;
  if (effectiveSort) path += `&sort=${effectiveSort}`;
  if (filter) path += `&filter=${encodeURIComponent(filter)}`;
  return api('GET', path);
}

export async function getUser(id) {
  return api('GET', `/api/collections/app_users/records/${id}`);
}

export async function createUser({ username, email, password, passwordConfirm, fullname, phone, role, status }) {
  return api('POST', '/api/collections/app_users/records', {
    username,
    email: email || `${username}@pos.local`,
    password,
    passwordConfirm,
    fullname,
    phone: phone || '',
    role: role || 'Cashier',
    status: status || 'Active',
  });
}

async function manageUserAsAdmin(action, userId, data = {}) {
  if (!window.electronAPI?.manageAppUser) {
    throw new Error('Secure user management is unavailable. Restart the desktop app.');
  }
  try {
    return await window.electronAPI.manageAppUser({
      authToken,
      action,
      userId,
      data,
    });
  } catch (error) {
    const message = String(error?.message || 'The user-management request failed.')
      .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '')
      .trim();
    throw new Error(message || 'The user-management request failed.');
  }
}

export async function adminCreateUser(data) {
  return manageUserAsAdmin('create', '', data);
}

export async function adminUpdateUser(id, data) {
  const updated = await manageUserAsAdmin('update', id, data);
  if (authUser && authUser.id === id) {
    authUser = { ...authUser, ...updated };
  }
  return updated;
}

export async function adminDeleteUser(id) {
  return manageUserAsAdmin('delete', id);
}

export async function updateUser(id, data) {
  const updated = await api('PATCH', `/api/collections/app_users/records/${id}`, data);
  if (authUser && authUser.id === id) {
    authUser = { ...authUser, ...updated };
  }
  return updated;
}

export async function changeCurrentUserPassword(id, oldPassword, newPassword) {
  return updateUser(id, {
    oldPassword,
    password: newPassword,
    passwordConfirm: newPassword,
  });
}

export async function deleteUser(id) {
  return api('DELETE', `/api/collections/app_users/records/${id}`);
}

// ─── CATEGORIES ───────────────────────────────────────────────────────────────

export async function getCategories() {
  const first = await api('GET', '/api/collections/categories/records?page=1&perPage=200&sort=name');
  const items = [...(first.items || [])];
  for (let page = 2; page <= Number(first.totalPages || 1); page += 1) {
    const result = await api('GET', `/api/collections/categories/records?page=${page}&perPage=200&sort=name`);
    items.push(...(result.items || []));
  }
  return { ...first, page: 1, totalItems: items.length, items };
}

function normalizeNamedSetting(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

export async function createCategory(name) {
  const canonicalName = normalizeNamedSetting(name);
  return api('POST', '/api/collections/categories/records', {
    name: canonicalName,
    normalizedName: canonicalName.toLowerCase(),
  });
}

export async function deleteCategory(id) {
  return api('DELETE', `/api/collections/categories/records/${id}`);
}

// ─── PAYMENT METHODS ──────────────────────────────────────────────────────────

export async function getPaymentMethods() {
  const first = await api('GET', '/api/collections/payment_methods/records?page=1&perPage=200&sort=name');
  const items = [...(first.items || [])];
  for (let page = 2; page <= Number(first.totalPages || 1); page += 1) {
    const result = await api('GET', `/api/collections/payment_methods/records?page=${page}&perPage=200&sort=name`);
    items.push(...(result.items || []));
  }
  return { ...first, page: 1, totalItems: items.length, items };
}

export async function createPaymentMethod(name) {
  const canonicalName = normalizeNamedSetting(name);
  return api('POST', '/api/collections/payment_methods/records', {
    name: canonicalName,
    normalizedName: canonicalName.toLowerCase(),
  });
}

export async function deletePaymentMethod(id) {
  return api('DELETE', `/api/collections/payment_methods/records/${id}`);
}

// ─── APP SETTINGS ─────────────────────────────────────────────────────────────

export async function getSetting(key) {
  const res = await api('GET', `/api/collections/app_settings/records?filter=${encodeURIComponent(`key="${key}"`)}&perPage=1`);
  if (res.items && res.items.length > 0) return res.items[0];
  return null;
}

export async function saveSetting(key, value) {
  const existing = await getSetting(key);
  if (existing) {
    return api('PATCH', `/api/collections/app_settings/records/${existing.id}`, { value });
  }
  return api('POST', '/api/collections/app_settings/records', { key, value });
}

// ─── VERSIONED BUSINESS DATA ────────────────────────────────────────────────

function escapePocketBaseFilterValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * List versioned business datasets.
 */
export async function listBusinessData({ page = 1, perPage = 200, sort = 'key', filter = '' } = {}) {
  let path = `/api/collections/business_data/records?page=${page}&perPage=${perPage}`;
  if (sort) path += `&sort=${encodeURIComponent(sort)}`;
  if (filter) path += `&filter=${encodeURIComponent(filter)}`;
  return api('GET', path);
}

/**
 * Get a single business dataset by its unique key.
 */
export async function getBusinessData(key) {
  const normalizedKey = String(key || '').trim();
  if (!normalizedKey) return null;

  const filter = `key="${escapePocketBaseFilterValue(normalizedKey)}"`;
  const result = await listBusinessData({ page: 1, perPage: 1, filter });
  return result.items && result.items.length > 0 ? result.items[0] : null;
}

/**
 * Create or update a versioned business dataset by key.
 */
export async function upsertBusinessData(key, value, options = {}) {
  const normalizedKey = String(key || '').trim();
  if (!normalizedKey) {
    throw new Error('Business data key is required.');
  }

  const requestedVersion = Number(options.schemaVersion ?? 1);
  const schemaVersion = Number.isInteger(requestedVersion) && requestedVersion >= 1
    ? requestedVersion
    : 1;
  const updatedBy = String(
    options.updatedBy
      ?? authUser?.username
      ?? authUser?.email
      ?? authUser?.fullname
      ?? ''
  ).trim().slice(0, 120);
  const basePayload = {
    key: normalizedKey,
    value,
    schemaVersion,
    updatedBy,
  };

  const existing = await getBusinessData(normalizedKey);
  if (existing) {
    const currentRevision = Number(existing.revision || 0);
    const expectedRevision = options.expectedRevision;
    if (
      expectedRevision !== undefined
      && expectedRevision !== null
      && Number(expectedRevision) !== currentRevision
    ) {
      const conflict = new Error(
        `Business data "${normalizedKey}" changed in another window. Reload before saving.`,
      );
      conflict.status = 409;
      throw conflict;
    }
    return api('PATCH', `/api/collections/business_data/records/${existing.id}`, {
      ...basePayload,
      revision: currentRevision + 1,
    });
  }

  try {
    return await api('POST', '/api/collections/business_data/records', {
      ...basePayload,
      revision: 1,
    });
  } catch (error) {
    // Resolve a unique-key race if another renderer created the same dataset.
    if (error.status === 400) {
      const concurrentRecord = await getBusinessData(normalizedKey);
      if (concurrentRecord) {
        if (options.expectedRevision !== undefined && options.expectedRevision !== null) {
          const conflict = new Error(
            `Business data "${normalizedKey}" changed in another window. Reload before saving.`,
          );
          conflict.status = 409;
          throw conflict;
        }
        return api('PATCH', `/api/collections/business_data/records/${concurrentRecord.id}`, {
          ...basePayload,
          revision: Number(concurrentRecord.revision || 0) + 1,
        });
      }
    }
    throw error;
  }
}

// Compatibility names used by the renderer's business-data migration layer.
export async function getBusinessDataRecords(options = {}) {
  return listBusinessData(options);
}

export async function saveBusinessData(key, value, options = {}) {
  return upsertBusinessData(key, value, options);
}

// ─── SEEDING ──────────────────────────────────────────────────────────────────

/**
 * Seed the database with initial data if collections are empty.
 * Called once on first startup.
 */
export async function seedIfEmpty() {
  console.log('[db] Seeding is disabled.');
  return false;
}

/**
 * Create the default admin account if no users exist.
 * Uses PocketBase superadmin API to create the first user.
 */
export async function seedDefaultAdmin() {
  // Retained as a compatibility no-op. Account bootstrap is now handled by
  // the trusted Electron main process and never uses a shared default password.
  return false;
}
