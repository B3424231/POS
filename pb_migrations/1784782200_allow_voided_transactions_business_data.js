migrate((app) => {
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
});
