migrate((app) => {
  const products = app.findCollectionByNameOrId("products");
  const stockField = products.fields.getByName("stock");

  // PocketBase treats zero as an empty value for required number fields.
  // Inventory must be allowed to reach exactly zero after a sale or Stock Out,
  // while the existing minimum continues to reject negative quantities.
  stockField.required = false;
  stockField.min = 0;

  return app.save(products);
}, (app) => {
  const products = app.findCollectionByNameOrId("products");
  const stockField = products.fields.getByName("stock");

  stockField.required = true;
  stockField.min = 0;

  return app.save(products);
});
