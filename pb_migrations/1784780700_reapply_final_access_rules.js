migrate((app) => {
  // This migration intentionally reapplies the complete final rule set. Earlier
  // hardening migrations were iterated during development, and PocketBase does
  // not rerun an already-recorded migration when its source file changes.
  const activeRule = "@request.auth.id != '' && @request.auth.status = 'Active'";
  const activeAdminRule = `${activeRule} && @request.auth.role = 'Admin'`;

  const users = app.findCollectionByNameOrId("app_users");
  users.authRule = "status = 'Active'";
  users.listRule = activeAdminRule;
  users.viewRule = `${activeRule} && (id = @request.auth.id || @request.auth.role = 'Admin')`;
  users.createRule = activeAdminRule;
  users.updateRule = `${activeAdminRule} || (${activeRule} && id = @request.auth.id && @request.body.role:changed = false && @request.body.status:changed = false)`;
  users.deleteRule = activeAdminRule;
  app.save(users);

  for (const name of ["products", "stock_movements", "transactions"]) {
    const collection = app.findCollectionByNameOrId(name);
    collection.listRule = activeRule;
    collection.viewRule = activeRule;
    collection.createRule = activeAdminRule;
    collection.updateRule = activeAdminRule;
    collection.deleteRule = activeAdminRule;
    app.save(collection);
  }

  for (const name of ["categories", "payment_methods", "app_settings"]) {
    const collection = app.findCollectionByNameOrId(name);
    collection.listRule = activeRule;
    collection.viewRule = activeRule;
    collection.createRule = activeAdminRule;
    collection.updateRule = activeAdminRule;
    collection.deleteRule = activeAdminRule;
    app.save(collection);
  }

  const businessData = app.findCollectionByNameOrId("business_data");
  businessData.listRule = activeRule;
  businessData.viewRule = activeRule;
  businessData.createRule = `${activeAdminRule} && @request.body.revision >= 1`;
  businessData.updateRule = `${activeAdminRule} && @request.body.revision > revision`;
  businessData.deleteRule = activeAdminRule;
  app.save(businessData);

  const transactionItems = app.findCollectionByNameOrId("transaction_items");
  transactionItems.listRule = activeRule;
  transactionItems.viewRule = activeRule;
  transactionItems.createRule = activeAdminRule;
  transactionItems.updateRule = activeAdminRule;
  transactionItems.deleteRule = activeAdminRule;
  app.save(transactionItems);

  const loginHistory = app.findCollectionByNameOrId("login_history");
  loginHistory.listRule = activeAdminRule;
  loginHistory.viewRule = activeAdminRule;
  loginHistory.createRule = `${activeRule} && @request.body.userId = @request.auth.id && @request.body.role = @request.auth.role && (@request.body.eventType = 'login' || @request.body.eventType = 'logout')`;
  loginHistory.updateRule = null;
  loginHistory.deleteRule = null;
  app.save(loginHistory);
}, () => {
  // Do not weaken access rules during a rollback. A later migration may safely
  // replace this policy, but rolling back this compatibility migration should
  // leave the currently secured collections unchanged.
});
