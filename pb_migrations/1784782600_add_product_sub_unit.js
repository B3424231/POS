migrate((app) => {
  const products = app.findCollectionByNameOrId('products');
  // The form already accepts a loose-selling unit. Persist it so Meter,
  // Piece, etc. do not revert to the legacy Kilo default after a refresh.
  if (!products.fields.getByName('subUnit')) {
    products.fields.add(new TextField({ name: 'subUnit', max: 40 }));
    app.save(products);
  }
}, (app) => {
  // Keep recorded unit labels during rollback; deleting them loses meaning.
});
