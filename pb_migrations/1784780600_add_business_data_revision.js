migrate((app) => {
  const collection = app.findCollectionByNameOrId("business_data");
  if (!collection.fields.getByName("revision")) {
    collection.fields.add(new NumberField({
      name: "revision",
      min: 0,
      onlyInt: true,
    }));
  }
  const activeAdminRule = "@request.auth.id != '' && @request.auth.status = 'Active' && @request.auth.role = 'Admin'";
  collection.createRule = `${activeAdminRule} && @request.body.revision >= 1`;
  collection.updateRule = `${activeAdminRule} && @request.body.revision > revision`;
  return app.save(collection);
}, (app) => {
  const collection = app.findCollectionByNameOrId("business_data");
  collection.fields.removeByName("revision");
  collection.createRule = "@request.auth.id != '' && @request.auth.status = 'Active' && @request.auth.role = 'Admin'";
  collection.updateRule = "@request.auth.id != '' && @request.auth.status = 'Active' && @request.auth.role = 'Admin'";
  return app.save(collection);
});
