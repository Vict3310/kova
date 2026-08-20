CREATE OR REPLACE FUNCTION update_deal_status_atomic(
    target_link_id TEXT,
    expected_status TEXT,
    new_status TEXT
) RETURNS BOOLEAN AS $$
DECLARE
    rows_affected INTEGER;
    caller_uid UUID;
    caller_wallet TEXT;
    caller_role TEXT;
    deal_buyer_wallet TEXT;
    deal_vendor_wallet TEXT;
    is_service_role BOOLEAN;
BEGIN
    -- SERVICE ROLE CHECK: Allow direct updates if the caller is the service role
    -- Use current_setting to accurately read the role in Supabase
    BEGIN
        is_service_role := current_setting('role', true) = 'service_role' OR auth.role() = 'service_role';
    EXCEPTION WHEN OTHERS THEN
        is_service_role := FALSE;
    END;

    IF is_service_role THEN
        -- Bypass all authorization checks for service role
        UPDATE deals
        SET status = new_status
        WHERE safe_link_id = target_link_id AND status = expected_status;
        
        GET DIAGNOSTICS rows_affected = ROW_COUNT;
        RETURN rows_affected > 0;
    END IF;
    
    -- REGULAR AUTH CHECKS: Require wallet address and role from profiles table
    caller_uid := auth.uid();
    SELECT wallet_address, role INTO caller_wallet, caller_role FROM profiles WHERE id = caller_uid;
    IF caller_wallet IS NULL THEN
        RETURN FALSE;
    END IF;

    -- AUTHORIZATION: Only admins or the buyer can update deal status
    -- Get the deal's current wallet and vendor info
    SELECT buyer_wallet, vendor_wallet INTO deal_buyer_wallet, deal_vendor_wallet
    FROM deals WHERE safe_link_id = target_link_id;

    IF caller_role != 'admin' THEN
        -- Non-admin: must be the deal buyer
        IF deal_buyer_wallet IS NULL OR LOWER(deal_buyer_wallet) != LOWER(caller_wallet) THEN
            RETURN FALSE;
        END IF;
    END IF;

    UPDATE deals
    SET status = new_status
    WHERE safe_link_id = target_link_id AND status = expected_status;

    GET DIAGNOSTICS rows_affected = ROW_COUNT;
    RETURN rows_affected > 0;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
