---
name: supabase-external-auth-bridge
description: Pattern for bridging external wallet/OAuth auth (Thirdweb, WalletConnect) with Supabase Auth for user management, RLS, and admin roles
source: auto-skill
extracted_at: '2026-06-03T19:15:21.947Z'
---

# Supabase External Auth Bridge

## When to use
- Your project uses a third-party authentication mechanism (Thirdweb wallets, WalletConnect, custom OAuth, etc.) instead of Supabase Auth's built-in `signUp()`/`signIn()`.
- Your Supabase schema has `profiles.id UUID REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY` (or any table referencing `auth.users`).
- You need user management capabilities (user counting, role assignment, RLS policies) that depend on valid `auth.users` entries.
- Users are being saved to a `profiles` table but never appear in `auth.users`, causing foreign key violations or broken RLS.

## Pattern: Bridge external auth to Supabase Auth via admin.createUser()

### The problem
When auth is handled externally (Thirdweb, WalletConnect, etc.), no row is created in `auth.users`. If your `profiles` table has `id UUID REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY`, every profile insert requires a valid `auth.users` UUID — but that UUID never exists.

### The solution
On signup, call `supabaseAdmin.auth.admin.createUser()` to create the `auth.users` row first, then use the returned UUID as `profiles.id`. The production-ready implementation includes: rate limiting, wallet format validation, wallet ownership verification via signature, timeout protection, duplicate-email recovery, and sanitized error messages.

```typescript
import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export async function POST(req: NextRequest) {
  try {
    // ── 0. RATE LIMIT ─────────────────────────────────────────────────────
    const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || req.headers.get('x-real-ip')
      || 'unknown';
    const rateCheck = await checkRateLimit(clientIp, 'onboarding');
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: 'Too many requests. Try again later.', resetTime: rateCheck.resetTime },
        { status: 429 }
      );
    }

    // ── 1. PARSE & VALIDATE INPUT ─────────────────────────────────────────
    const { wallet_address, full_name, phone_number, signature, message } = await req.json();

    if (!wallet_address) {
      return NextResponse.json({ error: 'Wallet address is required' }, { status: 400 });
    }

    // Validate Ethereum address format (prevents arbitrary strings in DB)
    if (!ETH_ADDRESS_RE.test(wallet_address)) {
      return NextResponse.json({ error: 'Invalid wallet address format' }, { status: 400 });
    }

    const normalizedWallet = wallet_address.toLowerCase();

    // ── 2. VERIFY WALLET OWNERSHIP ────────────────────────────────────────
    // Prevents account takeover — anyone could POST any wallet address otherwise.
    if (!signature || !message) {
      return NextResponse.json({ error: 'Signature and message are required' }, { status: 400 });
    }

    let parsedMessage: { nonce?: string; timestamp?: number } = {};
    try {
      parsedMessage = JSON.parse(message);
    } catch {
      return NextResponse.json({ error: 'Invalid message format' }, { status: 400 });
    }

    if (!parsedMessage.nonce || !parsedMessage.timestamp) {
      return NextResponse.json({ error: 'Message must contain nonce and timestamp' }, { status: 400 });
    }

    // 5-minute expiry window
    if (Date.now() - parsedMessage.timestamp > 5 * 60 * 1000) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({
      address: wallet_address,
      signature,
      message,
    });

    if (!isValid) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    // ── 3. CREATE SUPABASE AUTH USER ──────────────────────────────────────
    const email = `${normalizedWallet}@yourapp.internal`;

    let userId: string;

    try {
      // 8-second timeout so a degraded auth service doesn't hang the request
      const createResult = await Promise.race([
        supabaseAdmin!.auth.admin.createUser({
          email,
          email_confirm: true,
          user_metadata: { wallet_address: normalizedWallet },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Auth service timed out')), 8000)
        ),
      ]);

      const authUser = createResult.data.user;
      if (!authUser) {
        console.error('createUser returned no user data');
        return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
      }
      userId = authUser.id;
    } catch (createErr: unknown) {
      const createMessage = createErr instanceof Error ? createErr.message : '';

      // If auth user already exists (duplicate call or orphaned from a prior
      // failed attempt), look it up and reuse their UUID.
      if (createMessage.includes('already been registered') || createMessage.includes('already exists')) {
        const { data: existingUsers } = await supabaseAdmin!.auth.admin.listUsers();
        const match = existingUsers?.users?.find((u) => u.email === email);
        if (match) {
          userId = match.id;
        } else {
          console.error('Orphaned auth user detected but could not resolve:', createErr);
          return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
        }
      } else {
        console.error('Auth user creation error:', createErr);
        return NextResponse.json(
          { error: createMessage === 'Auth service timed out'
            ? 'Authentication service temporarily unavailable.'
            : 'An unexpected error occurred.' },
          { status: createMessage === 'Auth service timed out' ? 504 : 500 }
        );
      }
    }

    // ── 4. UPSERT PROFILE ────────────────────────────────────────────────
    const { data, error } = await supabaseAdmin!
      .from('profiles')
      .upsert(
        { id: userId, wallet_address: normalizedWallet, full_name, phone_number, role: 'client' },
        { onConflict: 'wallet_address' }
      )
      .select()
      .single();

    if (error) {
      console.error('Profile upsert error:', error);
      // Generic messages — never leak DB internals to the client.
      // For unique constraint violations (phone_number, wallet_address),
      // return a generic conflict message to prevent enumeration.
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'Account could not be created. The provided information conflicts with an existing account.' },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: 'An unexpected error occurred while saving your profile.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, profile: data });
  } catch (err: unknown) {
    console.error('Onboarding API Error:', err);
    return NextResponse.json(
      { error: 'An unexpected error occurred. Please try again.' },
      { status: 500 }
    );
  }
}
```

## Common pitfalls and their fixes

### 1. `onConflict` target must have a UNIQUE constraint

**Symptom:** Upsert throws `there is no unique or exclusion constraint matching the ON CONFLICT specification`.

**Root cause:** `onConflict: 'wallet_address'` requires a `UNIQUE` constraint or unique index on that column.

**Fix:**
```sql
ALTER TABLE profiles ADD CONSTRAINT profiles_wallet_address_key UNIQUE (wallet_address);
```

### 2. DO NOT use `ilike` for wallet address lookup

**Symptom:** Full table scans on every signup, slow queries at scale.

**Root cause:** `ilike` prevents B-tree index usage. Wallet addresses are hex — ILIKE provides no benefit over `eq` when the value is already lowercased.

**Fix:**
```typescript
// ❌ .ilike('wallet_address', normalizedWallet)
// ✅ .eq('wallet_address', normalizedWallet)
```

### 3. Orphaned auth users brick wallets on retry

**Symptom:** First signup attempt creates auth user but profile upsert fails; all retries get "already exists" error permanently.

**Root cause:** `admin.createUser()` and `profiles.upsert()` are not atomic. If createUser succeeds but upsert fails, the auth user has no matching profile. On retry, the profile lookup returns nothing → code tries createUser again → fails with duplicate email.

**Fix:** Always catch the duplicate-email error from `createUser` and recover by looking up the existing auth user's UUID. See the duplicate-email block in the pattern above.

### 4. No wallet ownership verification = account takeover

**Symptom:** Anyone can POST any wallet address and register it.

**Fix:** Add signature verification before creating the auth user:

```typescript
import { verifySignature } from "thirdweb/auth";

const { wallet_address, signature, message } = await req.json();
const parsed = JSON.parse(message);
if (Date.now() - parsed.timestamp > 300_000) {
  return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
}
const isValid = await verifySignature({
  client: createThirdwebClient({ clientId: process.env.NEXT_PUBLIC_THIRDWEB_CLIENT_ID }),
  address: wallet_address,
  signature,
  message,
});
if (!isValid) {
  return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
}
```

### 5. No rate limiting

**Symptom:** Unlimited `createUser` calls can exhaust Supabase Auth quota.

**Fix:** Add rate limiting keyed by IP, especially for the onboarding endpoint (5 req/min recommended).

### 6. Wallet address format never validated

**Symptom:** Arbitrary strings stored as wallet addresses, breaking downstream lookups.

**Fix:**
```typescript
const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
if (!ETH_ADDRESS_RE.test(wallet_address)) {
  return NextResponse.json({ error: 'Invalid wallet address format' }, { status: 400 });
}
```

### 7. No timeout on createUser call

**Symptom:** If Supabase GoTrue is slow, the API route hangs until the platform timeout kills it.

**Fix:** Wrap in Promise.race with an 8-second timeout:

```typescript
const result = await Promise.race([
  supabaseAdmin!.auth.admin.createUser({...}),
  new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Auth timeout')), 8000)),
]);
```

### 8. Error messages leak internal database details

**Symptom:** `error.message || error.details || JSON.stringify(error)` returns raw Postgres errors to the client, exposing constraint names, column names, and schema structure.

**Fix:** Log the full error server-side, return generic messages:

```typescript
if (error) {
  console.error('Profile upsert error:', error); // full detail server-side
  return NextResponse.json(
    { error: 'An unexpected error occurred while saving your profile.' }, // generic to client
    { status: 500 }
  );
}
```

### 9. Phone number enumeration via distinct error message

**Symptom:** A unique constraint on `phone_number` returns `"This phone number is already registered"` — attackers can probe phone numbers to discover which ones have accounts.

**Fix:** Return a generic conflict message that doesn't reveal which field caused it:

```typescript
if (error.code === '23505') {
  return NextResponse.json(
    { error: 'Account could not be created. The provided information conflicts with an existing account.' },
    { status: 409 }
  );
}
```

## Schema requirements

```sql
-- profiles.wallet_address MUST have a unique constraint for upsert onConflict
ALTER TABLE profiles ADD CONSTRAINT profiles_wallet_address_key UNIQUE (wallet_address);

-- profiles.id references auth.users — this is the bridge
-- auth.users rows are created by admin.createUser() in the onboarding API
CREATE TABLE profiles (
  id UUID REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY,
  wallet_address TEXT UNIQUE NOT NULL,
  phone_number TEXT UNIQUE,
  full_name TEXT,
  role TEXT DEFAULT 'client',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
```

## Benefits of this approach

- **User counting:** Users appear in Supabase Auth dashboard
- **Admin role management:** `profiles.role = 'admin'` works with RLS policies
- **CASCADE DELETE:** Deleting an auth user removes their profile
- **RLS compatibility:** All existing `auth.uid()` policies work as intended
- **No schema migration needed:** Keeps the existing `profiles.id REFERENCES auth.users` pattern intact