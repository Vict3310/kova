import { supabaseAdmin } from './src/lib/supabase';

async function testSupabaseConnection() {
  try {
    console.log('Testing Supabase admin connection...');

    // This should fail if SUPABASE_SERVICE_ROLE_KEY is not set
    const { data, error } = await supabaseAdmin.from('profiles').select('count()', { count: 'exact' }).single();

    if (error) {
      console.error('Supabase connection failed:', error);
      return false;
    }

    console.log('Supabase connection successful:', data);
    return true;
  } catch (err) {
    console.error('Unexpected error:', err);
    return false;
  }
}

testSupabaseConnection().then(success => {
  console.log('Test completed:', success ? 'PASSED' : 'FAILED');
  process.exit(success ? 0 : 1);
});
