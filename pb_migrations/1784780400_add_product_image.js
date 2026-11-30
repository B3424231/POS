migrate((app) => {
  const products = app.findCollectionByNameOrId("products");
  if (!products.fields.getByName("image")) {
    products.fields.add(new TextField({
      name: "image",
      max: 3000000,
    }));
  }
  return app.save(products);
}, (app) => {
  const products = app.findCollectionByNameOrId("products");
  products.fields.removeByName("image");
  return app.save(products);
});
