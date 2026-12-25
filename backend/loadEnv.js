const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

let loaded = false;

/** Loads backend/.env.local first (gitignored secrets), then backend/.env as fallback. */
function loadBackendEnv() {
  if (loaded) return;
  loaded = true;

  const localEnvPath = path.join(__dirname, '.env.local');
  const defaultEnvPath = path.join(__dirname, '.env');

  if (fs.existsSync(localEnvPath)) {
    dotenv.config({ path: localEnvPath });
  }
  if (fs.existsSync(defaultEnvPath)) {
    dotenv.config({ path: defaultEnvPath });
  }
}

loadBackendEnv();

module.exports = loadBackendEnv;
