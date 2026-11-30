migrate((app) => {
  const activeAdminRule = "@request.auth.id != '' && @request.auth.status = 'Active' && @request.auth.role = 'Admin'";

  // Cashier POS catalog reads are served by a trusted, redacted main-process
  // endpoint so wholesale cost/profit fields never reach Cashier sessions.
  for (const name of [
    "products",
    "transactions",
    "stock_movements",
    "transaction_items",
    "business_data",
  ]) {
    const collection = app.findCollectionByNameOrId(name);
    collection.listRule = activeAdminRule;
    collection.viewRule = activeAdminRule;
    app.save(collection);
  }
}, () => {
  // Do not restore confidential Cashier read access.
});
