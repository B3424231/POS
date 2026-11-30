migrate((app) => {
  const products = app.findCollectionByNameOrId("products");

  if (!products.fields.getByName("piecePrice")) {
    products.fields.add(new NumberField({
      name: "piecePrice",
      required: false,
      min: 0,
    }));
  }

  if (!products.fields.getByName("kgPerPiece")) {
    products.fields.add(new NumberField({
      name: "kgPerPiece",
      required: false,
      min: 0,
    }));
  }

  return app.save(products);
}, (app) => {
  const products = app.findCollectionByNameOrId("products");

  if (products.fields.getByName("kgPerPiece")) {
    products.fields.removeByName("kgPerPiece");
  }
  if (products.fields.getByName("piecePrice")) {
    products.fields.removeByName("piecePrice");
  }

  return app.save(products);
});
