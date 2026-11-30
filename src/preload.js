const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  getOfflineLicenseStatus: () => ipcRenderer.invoke('get-offline-license-status'),
  importOfflineLicense: () => ipcRenderer.invoke('import-offline-license'),
  saveReportPdf: (payload) => ipcRenderer.invoke('save-report-pdf', payload),
  openPrintPreview: (payload) => ipcRenderer.invoke('open-print-preview', payload),
  printBarcode: (payload) => ipcRenderer.invoke('print-barcode', payload),
  registerAppUser: (payload) => ipcRenderer.invoke('register-app-user', payload),
  getRegistrationStatus: () => ipcRenderer.invoke('get-registration-status'),
  resetAppUserPassword: (payload) => ipcRenderer.invoke('reset-app-user-password', payload),
  saveAccountRecoveryCode: (payload) => ipcRenderer.invoke('save-account-recovery-code', payload),
  getRememberedAuthSession: () => ipcRenderer.invoke('get-remembered-auth-session'),
  saveRememberedAuthSession: (payload) => ipcRenderer.invoke('save-remembered-auth-session', payload),
  clearRememberedAuthSession: () => ipcRenderer.invoke('clear-remembered-auth-session'),
  getPersistedSystemLogo: () => ipcRenderer.invoke('get-persisted-system-logo'),
  getSecurityRecoveryStatus: () => ipcRenderer.invoke('get-security-recovery-status'),
  completeLegacyAdminRecovery: (payload) => ipcRenderer.invoke('complete-legacy-admin-recovery', payload),
  completePosSale: (payload) => ipcRenderer.invoke('complete-pos-sale', payload),
  correctSaleDate: (payload) => ipcRenderer.invoke('correct-sale-date', payload),
  deletePosTransaction: (payload) => ipcRenderer.invoke('delete-pos-transaction', payload),
  recordAuthEvent: (authToken, eventType) => ipcRenderer.invoke('record-auth-event', authToken, eventType),
  getCashierProductCatalog: (authToken) => ipcRenderer.invoke('get-cashier-product-catalog', authToken),
  getCashierStockMovements: (authToken, options) => ipcRenderer.invoke('get-cashier-stock-movements', authToken, options),
  manageAppUser: (payload) => ipcRenderer.invoke('manage-app-user', payload),
  backupApplicationData: (rendererData, authToken) => ipcRenderer.invoke('backup-application-data', rendererData, authToken),
  restoreApplicationData: (rendererRecoveryData, authToken) => ipcRenderer.invoke('restore-application-data', rendererRecoveryData, authToken),
  deleteAllBusinessData: (payload) => ipcRenderer.invoke('delete-all-business-data', payload),
  restoreRendererApplied: (payload) => ipcRenderer.invoke('restore-renderer-applied', payload),
  getPendingRendererRecovery: () => ipcRenderer.invoke('get-pending-renderer-recovery'),
  rendererRecoveryApplied: (payload) => ipcRenderer.invoke('renderer-recovery-applied', payload),
  getBackupPreferences: (authToken) => ipcRenderer.invoke('get-backup-preferences', authToken),
  chooseBackupDirectory: (authToken) => ipcRenderer.invoke('choose-backup-directory', authToken),
  updateBackupPreferences: (patch, authToken) => ipcRenderer.invoke('update-backup-preferences', patch, authToken),
  runAutomaticBackupNow: (rendererData, authToken) => ipcRenderer.invoke('run-automatic-backup-now', rendererData, authToken),
  onBackupSnapshotRequested: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('backup-snapshot-requested', async (_event, requestId) => {
      try {
        const rendererData = await callback();
        ipcRenderer.send('backup-snapshot-response', { requestId, rendererData });
      } catch (error) {
        ipcRenderer.send('backup-snapshot-response', {
          requestId,
          error: error?.message || String(error),
        });
      }
    });
  },
  onBackupPreferencesChanged: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('backup-preferences-changed', () => {
      callback();
    });
  },
  onPrepareAppClose: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('prepare-app-close', async () => {
      try {
        await callback();
        ipcRenderer.send('app-close-ready', { success: true });
      } catch (error) {
        ipcRenderer.send('app-close-ready', {
          success: false,
          error: error?.message || String(error),
        });
      }
    });
  }
});
