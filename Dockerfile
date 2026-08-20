FROM node:20-slim

WORKDIR /app

# Copy package files and install dependencies
COPY package.json package-lock.json* ./
RUN npm install --legacy-peer-deps

# Copy all source files
COPY . .

# Set public environment variables required at build time by Next.js
ENV NEXT_PUBLIC_THIRDWEB_CLIENT_ID=5d6b4bd78d0d1a55283034c9f63ecc4c
ENV NEXT_PUBLIC_SUPABASE_URL=https://piwijsigmbimqlcqdgkr.supabase.co
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_nmdkmMxzFmM8vUEDKPXzVw_lDprra2S
ENV NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY=pk_test_dd1c327861c71d8d46ffaef6e36e54099451586a
ENV NEXT_PUBLIC_APP_URL=https://kova-quickdb-ba49fcdf.quikdb.net

# Build the Next.js app
RUN npm run build

EXPOSE 3000

ENV PORT=3000
ENV NODE_ENV=production
ENV HOSTNAME="0.0.0.0"

CMD ["npm", "start"]
