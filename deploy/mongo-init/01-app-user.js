// Runs ONCE, on the first boot of an empty mongo-data volume (the official
// image's /docker-entrypoint-initdb.d hook), as the root user.
//
// The backend connects as `scalivo` with readWrite on its own database only,
// not as root. The password comes from MONGO_APP_PASSWORD in deploy/.env.
//
// Changing MONGO_APP_PASSWORD later does NOT re-run this: update the user by
// hand (docs/DEPLOYMENT.md, "Rotating secrets").
const password = process.env.MONGO_APP_PASSWORD;
if (!password) throw new Error('MONGO_APP_PASSWORD is not set');

db.getSiblingDB('admin').createUser({
  user: 'scalivo',
  pwd: password,
  roles: [{ role: 'readWrite', db: 'scalivo' }],
});
