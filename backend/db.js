require('./loadEnv');
const { createClient } = require('@supabase/supabase-js');

// Since we are using the ANON KEY in a backend context, you must ensure that
// Row Level Security (RLS) on your Supabase tables allows public/anon access,
// OR you must disable RLS entirely for these tables in the Supabase Dashboard,
// because our Express.js backend handles the authentication rules instead.

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error('Missing SUPABASE_URL or SUPABASE_ANON_KEY. Configure them in backend/.env.local or environment variables.');
}

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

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
