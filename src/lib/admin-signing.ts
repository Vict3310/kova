/**
 * Client-side admin request signing (browser).
 *
 * Counterpart to src/lib/admin-auth.ts. Produces an `x-agent-auth` header
 * whose signature is BOUND to the exact request (method + path + query + body)
 * via the nonce, so a captured header cannot be replayed against any other
 * endpoint or payload.
 */

export interface SignableAccount {
  address: string;
  signMessage: ({ message }: { message: string }) => Promise<string>;
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Build the x-agent-auth header value for an admin API call.
 *
 * @param account        Active thirdweb account
 * @param prefix         Endpoint-specific message prefix (e.g. 'ADMIN_ANALYTICS')
 * @param method         HTTP method ('GET' | 'POST' | 'PUT')
 * @param pathWithQuery  Path incl. query string, e.g. '/api/admin/disputes?q=abc'
 * @param body           Serialized body string (must be the EXACT string passed
 *                       to fetch's `body`) — omit for GET requests.
 */
export async function buildAgentAuthHeader(
  account: SignableAccount,
  prefix: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  pathWithQuery: string,
  body?: string
): Promise<string> {
  const binding = await sha256Hex(`${method}:${pathWithQuery}:${body ?? ''}`);
  const nonce = `${crypto.randomUUID()}.${binding}`;
  const message = `${prefix}:${Date.now()}:${nonce}`;
  const signature = await account.signMessage({ message });
  return JSON.stringify({ wallet: account.address, signature, message });
}
