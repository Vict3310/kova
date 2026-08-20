/**
 * IPFS Evidence Storage via Pinata
 *
 * Upload encrypted evidence to IPFS for immutable storage.
 * Returns a CID (Content Identifier) that can be stored in the database.
 * Evidence is encrypted before upload (see evidence-storage.ts).
 *
 * Usage:
 *   import { uploadToIpfs, downloadFromIpfs, verifyIpfsHash } from '@/lib/ipfs-storage';
 *   const cid = await uploadToIpfs(encryptedEvidence.encryptedData);
 *   const verified = await verifyIpfsHash(cid, storedHash);
 */
import crypto from 'crypto';

// ── Configuration ──────────────────────────────────────────────────────
const PINATA_API_KEY = process.env.PINATA_API_KEY;
const PINATA_SECRET_KEY = process.env.PINATA_SECRET_KEY;
const PINATA_GATEWAY_URL = process.env.PINATA_GATEWAY_URL || 'https://gateway.pinata.cloud';
const MAX_UPLOAD_SIZE = 50 * 1024 * 1024; // 50MB

interface PinataUploadResponse {
    IpfsHash: string;
    PinSize: number;
    Timestamp: string;
}

interface PinataMetadata {
    name: string;
    keyvalues?: Record<string, string>;
}

/**
 * Upload data to IPFS via Pinata.
 * Returns the CID (Content Identifier).
 */
export async function uploadToIpfs(
    data: Buffer | string,
    metadata?: PinataMetadata
): Promise<string> {
    if (!PINATA_API_KEY || !PINATA_SECRET_KEY) {
        throw new Error('PINATA_API_KEY and PINATA_SECRET_KEY must be configured');
    }

    // Validate size
    const bufferSize = Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data);
    if (bufferSize > MAX_UPLOAD_SIZE) {
        throw new Error(`File too large: ${bufferSize} bytes (max: ${MAX_UPLOAD_SIZE})`);
    }

    // Prepare payload
    const payload = {
        file: data,
        pinataMetadata: metadata || { name: 'evidence-' + Date.now() },
    };

    // Upload to Pinata
    const response = await fetch(`${PINATA_GATEWAY_URL}/pinning/pinFileToIPFS`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${PINATA_SECRET_KEY}`,
            'pinata_api_key': PINATA_API_KEY,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
    });

    if (!response.ok) {
        const error = await response.text();
        throw new Error(`Pinata upload failed: ${error}`);
    }

    const result: PinataUploadResponse = await response.json();
    return result.IpfsHash;
}

/**
 * Upload JSON metadata to IPFS.
 * Useful for storing deal metadata, dispute details, etc.
 */
export async function uploadJsonToIpfs(
    jsonData: Record<string, unknown>,
    name?: string
): Promise<string> {
    return uploadToIpfs(JSON.stringify(jsonData, null, 2), {
        name: name || 'metadata-' + Date.now(),
    });
}

/**
 * Download data from IPFS via Pinata gateway.
 */
export async function downloadFromIpfs(cid: string): Promise<Buffer> {
    const response = await fetch(`${PINATA_GATEWAY_URL}/ipfs/${cid}`);
    if (!response.ok) {
        throw new Error(`IPFS download failed for CID ${cid}: ${response.statusText}`);
    }
    return Buffer.from(await response.arrayBuffer());
}

/**
 * Verify that data matches the expected IPFS hash.
 * IPFS uses content addressing, so the hash IS the identity.
 */
export async function verifyIpfsHash(cid: string, expectedData: Buffer): Promise<boolean> {
    // Calculate SHA-256 hash of the data (IPFS uses SHA-256 for content hashing)
    const dataHash = crypto.createHash('sha256').update(expectedData).digest('hex');
    return dataHash === cid;
}

/**
 * Check if a CID is pinned on Pinata.
 */
export async function isPinned(cid: string): Promise<boolean> {
    if (!PINATA_API_KEY || !PINATA_SECRET_KEY) {
        return false;
    }

    const response = await fetch(
        `${PINATA_GATEWAY_URL}/pinning/pins?hashContains=${cid}&limit=1`,
        {
            headers: {
                'Authorization': `Bearer ${PINATA_SECRET_KEY}`,
                'pinata_api_key': PINATA_API_KEY,
            },
        }
    );

    if (!response.ok) {
        return false;
    }

    const result = await response.json();
    return result.rows?.some((pin: { IpfsHash: string }) => pin.IpfsHash === cid) ?? false;
}

/**
 * Unpin data from Pinata (optional, for cleanup).
 */
export async function unpinFromIpfs(cid: string): Promise<boolean> {
    if (!PINATA_API_KEY || !PINATA_SECRET_KEY) {
        return false;
    }

    const response = await fetch(
        `${PINATA_GATEWAY_URL}/pinning/unpin/${cid}`,
        {
            method: 'DELETE',
            headers: {
                'Authorization': `Bearer ${PINATA_SECRET_KEY}`,
                'pinata_api_key': PINATA_API_KEY,
            },
        }
    );

    return response.ok;
}

/**
 * Generate metadata for evidence upload.
 */
export function generateEvidenceMetadata(
    evidenceId: string,
    dealId: string,
    uploader: string,
    purpose: string
): PinataMetadata {
    return {
        name: `evidence-${evidenceId}`,
        keyvalues: {
            evidence_id: evidenceId,
            deal_id: dealId,
            uploader: uploader,
            purpose: purpose,
        },
    };
}

// ── Environment Variables ──────────────────────────────────────────────
// Required in .env.local:
// PINATA_API_KEY=your_api_key
// PINATA_SECRET_KEY=your_secret_key
// PINATA_GATEWAY_URL=https://gateway.pinata.cloud (optional, default is pinata.cloud)

// ── Database Migration SQL ────────────────────────────────────────────
// Add CID fields to evidence_storage table:
//
// ALTER TABLE evidence_storage ADD COLUMN IF NOT EXISTS ipfs_cid TEXT;
// ALTER TABLE evidence_storage ADD COLUMN IF NOT EXISTS ipfs_pinned BOOLEAN DEFAULT false;
// ALTER TABLE evidence_storage ADD COLUMN IF NOT EXISTS ipfs_uploaded_at TIMESTAMPTZ;
//
// CREATE INDEX IF NOT EXISTS idx_evidence_ipfs_cid ON evidence_storage(ipfs_cid);