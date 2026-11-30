migrate(() => {
  // A new database must use the application's first-run Admin setup. Never
  // seed an account with a shared, publicly known password.
}, () => {});
