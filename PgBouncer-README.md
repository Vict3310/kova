# PgBouncer Configuration for SafeTrade/KOVA
# Deploy alongside Supabase connection pooling

## Architecture
```
Next.js (Vercel) → PgBouncer (Fly.io/Render) → Supabase PostgreSQL
```

## Options

### Option A: Self-hosted PgBouncer (Recommended for cost)
1. Deploy on Fly.io (free tier: 1 shared-cpu, 256MB RAM)
2. Or Render.com (free tier available)
3. Use connection mode: transaction (best for serverless)

### Option B: Upstash (Simpler, paid)
- Upstash provides Redis, not PgBouncer
- Use Upstash Redis for rate limiting, caching, job queue
- Keep Supabase direct for PostgreSQL queries

### Option C: Hybrid (Best of both)
- PgBouncer on Fly.io for PostgreSQL connection pooling
- Upstash Redis for application-level caching (TWAP, circuit breaker, jobs)

## Deployment Steps

### PgBouncer on Fly.io
```bash
# Install Fly CLI
fly auth login
fly launch --name safegraph-pgbouncer --internal-port 6543 --no-deploy

# Set secrets in fly.toml or via CLI
fly secrets set POSTGRES_HOST=<supabase-host> POSTGRES_PORT=5432 POSTGRES_USER=postgres POSTGRES_PASSWORD=<db-password>

# Deploy
fly deploy
```

### Upstash Redis Setup
1. Create account at https://upstash.com
2. Create new Redis database
3. Copy UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN
4. Add to Vercel environment variables

## Configuration

See pgbouncer.ini for PgBouncer settings.
See .env.example for all required environment variables.

## Connection Pooling Strategy

| Component          | Pool Mode     | Max Conns |
|-------------------|---------------|-----------|
| Next.js API       | Transaction   | 20        |
| Cron jobs         | Statement     | 5         |
| Worker (if any)   | Transaction   | 10        |

## Testing Locally

```bash
# Start PgBouncer locally (Docker)
docker-compose up -d pgbouncer

# Test connection
psql "host=localhost port=6543 dbname=safetrade user=postgres password=<db-password>"
```
