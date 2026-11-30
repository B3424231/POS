migrate((app) => {
  const collection = app.findCollectionByNameOrId("business_data");
  const valueField = collection.fields.getByName("value");
  if (valueField) {
    valueField.maxSize = 10485760; // Increase to 10 MB limit for JSON business datasets
    app.save(collection);
  }
}, (app) => {
  const collection = app.findCollectionByNameOrId("business_data");
  const valueField = collection.fields.getByName("value");
  if (valueField) {
    valueField.maxSize = 1048576; // 1 MB default
    app.save(collection);
  }
});
