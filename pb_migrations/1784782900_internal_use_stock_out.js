migrate((app) => {
  const movements = app.findCollectionByNameOrId("stock_movements");
  movements.fields.add(new SelectField({
    name: "internalUse",
    maxSelect: 1,
    values: ["record-expense", "already-expensed"],
  }));
  app.save(movements);

  // The stock-out form submits the stock and unit cost it displayed. In the
  // same transaction, reject a stale calculation before posting the expense.
  const products = app.findCollectionByNameOrId("products");
  products.updateRule = "(" + products.updateRule + ")" +
    " && (@request.body.internalUseStock:isset = false || stock = @request.body.internalUseStock)" +
    " && (@request.body.internalUseCost:isset = false || wholesalePrice = @request.body.internalUseCost)";
  app.save(products);
}, (app) => {
  const products = app.findCollectionByNameOrId("products");
  products.updateRule = "@request.auth.id != '' && @request.auth.status = 'Active' && @request.auth.role = 'Admin'";
  app.save(products);
  const movements = app.findCollectionByNameOrId("stock_movements");
  movements.fields.removeByName("internalUse");
  app.save(movements);
});
