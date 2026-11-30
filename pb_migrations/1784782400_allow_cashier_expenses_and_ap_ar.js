migrate((app) => {
  const activeRule = "@request.auth.id != '' && @request.auth.status = 'Active'";
  const activeAdminRule = `${activeRule} && @request.auth.role = 'Admin'`;

  const cashierReadableKeys = [
    "cashShiftsRecordsV1",
    "cashDrawerEventsV1",
    "customerDirectoryRecordsV1",
    "inventoryReturnsRecordsV1",
    "inventoryAuditRecordsV1",
    "posProductImages",
    "voidedTransactionsRecordsV1",
    "posExpensesV1",
    "accountsReceivableMetaOverridesV1",
    "receivingInventoryRecordsV2",
    "supplierDirectoryRecordsV2",
    "accountsPayableVouchersV1",
    "reportMovementRecordsV1",
  ];

  const cashierWritableKeys = [
    "cashShiftsRecordsV1",
    "cashDrawerEventsV1",
    "customerDirectoryRecordsV1",
    "inventoryReturnsRecordsV1",
    "inventoryAuditRecordsV1",
    "posProductImages",
    "voidedTransactionsRecordsV1",
    "posExpensesV1",
  ];

  const cashierReadKeyCondition = cashierReadableKeys.map(k => `key = '${k}'`).join(" || ");
  const cashierWriteKeyCondition = cashierWritableKeys.map(k => `key = '${k}'`).join(" || ");
  const cashierWriteBodyKeyCondition = cashierWritableKeys.map(k => `@request.body.key = '${k}'`).join(" || ");

  const collection = app.findCollectionByNameOrId("business_data");
  collection.listRule = `${activeRule} && (@request.auth.role = 'Admin' || ${cashierReadKeyCondition})`;
  collection.viewRule = `${activeRule} && (@request.auth.role = 'Admin' || ${cashierReadKeyCondition})`;
  collection.createRule = `${activeRule} && @request.body.revision >= 1 && (@request.auth.role = 'Admin' || ${cashierWriteBodyKeyCondition})`;
  collection.updateRule = `${activeRule} && @request.body.revision > revision && (@request.auth.role = 'Admin' || ${cashierWriteKeyCondition})`;
  collection.deleteRule = activeAdminRule;
  app.save(collection);

  const appSettings = app.findCollectionByNameOrId("app_settings");
  if (appSettings) {
    appSettings.createRule = `${activeAdminRule} || (${activeRule} && @request.auth.role = 'Cashier' && @request.body.key = 'expenseCategories')`;
    appSettings.updateRule = `${activeAdminRule} || (${activeRule} && @request.auth.role = 'Cashier' && key = 'expenseCategories')`;
    app.save(appSettings);
  }
}, (app) => {
  const activeRule = "@request.auth.id != '' && @request.auth.status = 'Active'";
  const activeAdminRule = `${activeRule} && @request.auth.role = 'Admin'`;

  const cashierAccessibleKeys = [
    "cashShiftsRecordsV1",
    "cashDrawerEventsV1",
    "customerDirectoryRecordsV1",
    "inventoryReturnsRecordsV1",
    "inventoryAuditRecordsV1",
    "posProductImages",
    "voidedTransactionsRecordsV1",
  ];

  const cashierKeyCondition = cashierAccessibleKeys.map(k => `key = '${k}'`).join(" || ");
  const cashierBodyKeyCondition = cashierAccessibleKeys.map(k => `@request.body.key = '${k}'`).join(" || ");

  const collection = app.findCollectionByNameOrId("business_data");
  collection.listRule = `${activeRule} && (@request.auth.role = 'Admin' || ${cashierKeyCondition})`;
  collection.viewRule = `${activeRule} && (@request.auth.role = 'Admin' || ${cashierKeyCondition})`;
  collection.createRule = `${activeRule} && @request.body.revision >= 1 && (@request.auth.role = 'Admin' || ${cashierBodyKeyCondition})`;
  collection.updateRule = `${activeRule} && @request.body.revision > revision && (@request.auth.role = 'Admin' || ${cashierKeyCondition})`;
  collection.deleteRule = activeAdminRule;
  app.save(collection);

  const appSettings = app.findCollectionByNameOrId("app_settings");
  if (appSettings) {
    appSettings.createRule = activeAdminRule;
    appSettings.updateRule = activeAdminRule;
    app.save(appSettings);
  }
});
