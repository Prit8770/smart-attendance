require('./loadEnv');
const { createClient } = require('@supabase/supabase-js');

// Prefer SUPABASE_SERVICE_ROLE_KEY on the backend so Supabase RLS can block direct anon REST access.
// Falls back to SUPABASE_ANON_KEY until SUPABASE_SERVICE_ROLE_KEY is configured in Render / .env.local.
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY / SUPABASE_ANON_KEY. Configure them in backend/.env.local or environment variables.');
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// Legacy stub to prevent immediate crashes during the rewrite process
const dbQuery = {
  all: async () => [],
  get: async () => null,
  run: async () => {}
};

module.exports = {
  supabase,
  dbQuery
};
