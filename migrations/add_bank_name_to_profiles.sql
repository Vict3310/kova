-- Add bank_name column to profiles (account number is already stored encrypted via pgcrypto)
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS bank_name TEXT;
