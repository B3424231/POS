migrate((app) => {
  const activeRule = "@request.auth.id != '' && @request.auth.status = 'Active'";
  const stockMovements = app.findCollectionByNameOrId("stock_movements");
  if (stockMovements) {
    stockMovements.listRule = activeRule;
    stockMovements.viewRule = activeRule;
    app.save(stockMovements);
  }
}, (app) => {
  const activeAdminRule = "@request.auth.id != '' && @request.auth.status = 'Active' && @request.auth.role = 'Admin'";
  const stockMovements = app.findCollectionByNameOrId("stock_movements");
  if (stockMovements) {
    stockMovements.listRule = activeAdminRule;
    stockMovements.viewRule = activeAdminRule;
    app.save(stockMovements);
  }
});
