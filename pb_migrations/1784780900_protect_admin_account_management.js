migrate((app) => {
  const activeRule = "@request.auth.id != '' && @request.auth.status = 'Active'";
  const users = app.findCollectionByNameOrId("app_users");

  // Creating/deleting staff and changing roles/statuses now goes through the
  // serialized Electron main-process endpoint, which guarantees that an active
  // Admin remains. Direct updates are limited to a user's own profile/password.
  users.createRule = null;
  users.updateRule = `${activeRule} && id = @request.auth.id && @request.body.role:changed = false && @request.body.status:changed = false`;
  users.deleteRule = null;
  app.save(users);
}, () => {
  // Do not restore the lockout-prone direct Admin mutation rules.
});
