const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://piwijsigmbimqlcqdgkr.supabase.co';
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function test() {
  const res = await fetch(`${url}/rest/v1/profiles?wallet_address=ilike.0xF4473dD4Cf3282B35572Adaa5087aC33EBCC0fcd`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: 'return=representation'
    },
    body: JSON.stringify({
      full_name: "Test Name",
      phone_number: "1234567890",
      bank_name: "Test Bank"
    })
  });
  const data = await res.json();
  console.log("Update Response:", data, res.status);
}
test();
