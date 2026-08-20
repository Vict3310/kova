const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://piwijsigmbimqlcqdgkr.supabase.co';
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function test() {
  const res = await fetch(`${url}/rest/v1/profiles?select=*&limit=1`, {
    method: 'GET',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`
    }
  });
  const data = await res.json();
  console.log("Profiles columns:", Object.keys(data[0] || {}));
}
test();
