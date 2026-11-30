migrate((app) => {
  const activeRule = "@request.auth.id != '' && @request.auth.status = 'Active'";
  const activeAdminRule = `${activeRule} && @request.auth.role = 'Admin'`;

  const users = app.findCollectionByNameOrId("app_users");
  users.listRule = activeAdminRule;
  users.viewRule = `${activeRule} && (id = @request.auth.id || @request.auth.role = 'Admin')`;
  users.createRule = activeAdminRule;
  users.updateRule = `${activeAdminRule} || (${activeRule} && id = @request.auth.id && @request.body.role:changed = false && @request.body.status:changed = false)`;
  users.deleteRule = activeAdminRule;
  app.save(users);

  const products = app.findCollectionByNameOrId("products");
  products.listRule = activeRule;
  products.viewRule = activeRule;
  products.createRule = activeAdminRule;
  products.updateRule = activeAdminRule;
  products.deleteRule = activeAdminRule;
  app.save(products);

  const stockMovements = app.findCollectionByNameOrId("stock_movements");
  stockMovements.listRule = activeRule;
  stockMovements.viewRule = activeRule;
  stockMovements.createRule = activeAdminRule;
  stockMovements.updateRule = activeAdminRule;
  stockMovements.deleteRule = activeAdminRule;
  app.save(stockMovements);

  const transactions = app.findCollectionByNameOrId("transactions");
  transactions.listRule = activeRule;
  transactions.viewRule = activeRule;
  transactions.createRule = activeAdminRule;
  transactions.updateRule = activeAdminRule;
  transactions.deleteRule = activeAdminRule;
  app.save(transactions);

  for (const name of ["categories", "payment_methods", "app_settings", "business_data"]) {
    const collection = app.findCollectionByNameOrId(name);
    collection.listRule = activeRule;
    collection.viewRule = activeRule;
    collection.createRule = activeAdminRule;
    collection.updateRule = activeAdminRule;
    collection.deleteRule = activeAdminRule;
    app.save(collection);
  }

  const loginHistory = app.findCollectionByNameOrId("login_history");
  loginHistory.listRule = activeAdminRule;
  loginHistory.viewRule = activeAdminRule;
  loginHistory.createRule = `${activeRule} && @request.body.userId = @request.auth.id && @request.body.role = @request.auth.role && (@request.body.eventType = 'login' || @request.body.eventType = 'logout')`;
  loginHistory.updateRule = null;
  loginHistory.deleteRule = null;
  app.save(loginHistory);
}, (app) => {
  const authRule = "@request.auth.id != ''";
  const users = app.findCollectionByNameOrId("app_users");
  users.listRule = "@request.auth.role = 'Admin'";
  users.viewRule = "id = @request.auth.id || @request.auth.role = 'Admin'";
  users.createRule = "";
  users.updateRule = "id = @request.auth.id || @request.auth.role = 'Admin'";
  users.deleteRule = "@request.auth.role = 'Admin'";
  app.save(users);

  for (const name of ["products", "categories", "payment_methods", "app_settings", "business_data"]) {
    const collection = app.findCollectionByNameOrId(name);
    collection.listRule = authRule;
    collection.viewRule = authRule;
    collection.createRule = authRule;
    collection.updateRule = authRule;
    collection.deleteRule = "@request.auth.role = 'Admin'";
    app.save(collection);
  }

  for (const name of ["stock_movements", "transactions"]) {
    const collection = app.findCollectionByNameOrId(name);
    collection.listRule = authRule;
    collection.viewRule = authRule;
    collection.createRule = authRule;
    collection.updateRule = "@request.auth.role = 'Admin'";
    collection.deleteRule = "@request.auth.role = 'Admin'";
    app.save(collection);
  }

  const loginHistory = app.findCollectionByNameOrId("login_history");
  loginHistory.listRule = authRule;
  loginHistory.viewRule = "@request.auth.role = 'Admin'";
  loginHistory.createRule = authRule;
  loginHistory.updateRule = "@request.auth.role = 'Admin'";
  loginHistory.deleteRule = "@request.auth.role = 'Admin'";
  app.save(loginHistory);
});
