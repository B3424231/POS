migrate((app) => {
  const collection = app.findCollectionByNameOrId("business_data");
  const valueField = collection.fields.getByName("value");
  valueField.required = false;
  return app.save(collection);
}, (app) => {
  const collection = app.findCollectionByNameOrId("business_data");
  const valueField = collection.fields.getByName("value");
  valueField.required = true;
  return app.save(collection);
});
