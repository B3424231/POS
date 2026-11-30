// 100 sale lines need 201 requests; a void also saves related ledgers.
migrate((app) => {
  const settings = app.settings();
  settings.batch.enabled = true;
  settings.batch.maxRequests = Math.max(250, settings.batch.maxRequests || 0);
  app.save(settings);
}, (app) => {
  const settings = app.settings();
  settings.batch.maxRequests = 200;
  app.save(settings);
});
