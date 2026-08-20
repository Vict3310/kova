const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://piwijsigmbimqlcqdgkr.supabase.co';
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function test() {
  const res = await fetch(`${url}/rest/v1/rpc/encrypt_bank_details`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: key,
      Authorization: `Bearer ${key}`
    },
    body: JSON.stringify({ raw_account_number: "123" })
  });
  const data = await res.text();
  console.log("RPC Response:", data, res.status);
}
test();
