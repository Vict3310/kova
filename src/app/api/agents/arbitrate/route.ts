/**
 * KOVA-Arbitrator AI Agent
 * ERC-8004 Registered Autonomous Escrow Resolution Agent
 *
 * Flow:
 * 1. Verify admin authentication via wallet signature + ADMIN_WALLET check
 * 2. Receive dispute data (sanitized - no PII)
 * 3. Call GPT-4o with deal specs + evidence image
 * 4. Parse JSON verdict { verdict, confidence, justification }
 * 5. If confidence >= 0.85 → auto-execute resolveDispute on Celo
 * 6. If confidence < 0.85 → escalate to human admin pool
 * 7. Log every decision to Supabase transaction_logs
 */
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { executeAgentResolution } from "@/lib/agent-wallet";
import { verifySignature } from "thirdweb/auth";
import { arbitrateWithAI } from "@/lib/ai-providers";
import { checkRateLimit } from "@/lib/rate-limit";
import { verifyMultisigAdminSignature } from "@/lib/multisig";
import { consumeNonce } from "@/lib/security";
import { client } from "@/lib/thirdweb";
import { getFailSafeMessage, isFailSafeEnabled } from "@/lib/failsafe";
import { initCircuitBreaker, recordFailure, recordSuccess, shouldDisableAutonomous } from "@/lib/ai-circuit-breaker";

// Confidence threshold for autonomous on-chain execution
const AUTONOMY_THRESHOLD = 0.85;

/**
 * Validate evidence URL to prevent SSRF attacks.
 * Blocks private IPs, dangerous schemes, DNS rebinding vectors, and bare hostnames.
 */
async function isValidEvidenceUrl(url: string): Promise<boolean> {
  if (typeof url !== "string") {
    return false;
  }

  // Block dangerous URI schemes explicitly
  const lowerUrl = url.toLowerCase().trim();
  if (
    lowerUrl.startsWith("data:") ||
    lowerUrl.startsWith("javascript:") ||
    lowerUrl.startsWith("blob:")
  ) {
    return false;
  }

  try {
    const parsed = new URL(url);

    // Protocol must be exactly "https:" — reject http:, ftp:, file:, etc.
    if (parsed.protocol !== "https:") {
      return false;
    }

    const hostname = parsed.hostname.toLowerCase();

    // Hostname must be non-empty and contain at least one dot (no bare hostnames)
    if (!hostname || !hostname.includes(".")) {
      return false;
    }

    // Block string patterns associated with internal services
    const blockedPatterns = ["internal", "metadata", "localhost", "127.0.0.1"];
    for (const pattern of blockedPatterns) {
      if (hostname.includes(pattern)) {
        return false;
      }
    }

    // Block private and reserved IP ranges (IPv4)
    if (
      hostname.startsWith("127.") ||
      hostname.startsWith("10.") ||
      hostname.startsWith("192.168.") ||
      hostname.startsWith("169.254.") ||
      hostname === "0.0.0.0"
    ) {
      return false;
    }

    // Block 172.16.0.0 – 172.31.255.255
    const m172 = hostname.match(/^172\.(\d+)\./);
    if (m172) {
      const second = parseInt(m172[1], 10);
      if (second >= 16 && second <= 31) {
        return false;
      }
    }

    // Block IPv6 loopback and private ranges
    if (
      hostname === "::1" ||
      hostname.startsWith("fc00:") ||
      hostname.startsWith("fe80:")
    ) {
      return false;
    }

    // DNS REBINDING PREVENTION: Resolve hostname to IP and validate
    // Since Node.js in serverless environments restricts raw socket access,
    // we'll use a separate validation service if available, or skip this check
    // in environments where DNS resolution isn't available.
    try {
      // Attempt to resolve the hostname to IP addresses
      // This requires the dns module which may not be available in all serverless environments
      const dns = await import('dns').then(module => module.promises);
      const addresses = await dns.lookup(hostname, { family: 4 }); // IPv4 only
      
      if (addresses && addresses.address) {
        const ip = addresses.address;
        
        // Check if resolved IP is in private/reserved ranges
        if (
          ip.startsWith("127.") ||
          ip.startsWith("10.") ||
          ip.startsWith("192.168.") ||
          ip.startsWith("169.254.") ||
          ip === "0.0.0.0" ||
          // 172.16.0.0 – 172.31.255.255
          /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
        ) {
          return false; // DNS rebinding detected
        }
      }
    } catch (dnsError) {
      // If DNS lookup fails (common in serverless), we can't validate against DNS rebinding
      // Log this for monitoring and fail closed
      console.warn(`[SSRF-Protection] DNS lookup failed for ${hostname}:`, dnsError);
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Verify that the caller is an authorized admin.
 * Requires wallet address + signature + nonce to prevent replay.
 */
async function verifyAdminCaller(req: NextRequest): Promise<{ authorized: boolean; wallet?: string; reason?: string }> {
  const multisigEnabled = process.env.MULTISIG_ENABLED === 'true';

  const authHeader = req.headers.get("x-agent-auth");
  if (!authHeader) {
    return { authorized: false, reason: "Missing x-agent-auth header" };
  }

  let authData: { wallet?: string; signature?: string; message?: string };
  try {
    authData = JSON.parse(authHeader);
  } catch {
    return { authorized: false, reason: "Invalid JSON in x-agent-auth header" };
  }

  const { wallet, signature, message } = authData;
  if (!wallet || !signature || !message) {
    return { authorized: false, reason: "Missing wallet, signature, or message" };
  }

  let isValid = false;

  if (multisigEnabled) {
    // Use multisig verification
    const multisigResult = await verifyMultisigAdminSignature(wallet, signature, message);
    isValid = multisigResult.isValid;
  } else {
    // Check if the wallet is an admin in the database
    const { data: adminProfile } = await supabaseAdmin!
      .from('profiles')
      .select('role')
      .eq('wallet_address', wallet.toLowerCase())
      .eq('role', 'admin')
      .maybeSingle();

    if (!adminProfile) {
      return { authorized: false, reason: "Wallet not found in database or not admin" };
    }

    // Verify cryptographic signature
    try {
      isValid = await verifySignature({
        client,
        address: wallet,
        signature,
        message,
      });
    } catch (e) {
      console.error("Signature verification error:", e);
      return { authorized: false, reason: "Signature verification threw an error" };
    }
  }

  if (!isValid) {
    return { authorized: false, reason: "Invalid signature" };
  }

  // Verify message format and consume the nonce to prevent replay.
  // Format: KOVA_AGENT_ARBITRATE:{timestamp}:{nonce}
  const messageParts = message.split(":");
  if (messageParts[0] !== "KOVA_AGENT_ARBITRATE") {
    return { authorized: false, reason: "Invalid message prefix" };
  }
  const timestamp = parseInt(messageParts[1], 10);
  if (isNaN(timestamp) || Date.now() - timestamp > 5 * 60 * 1000) {
    return { authorized: false, reason: "Signature expired" };
  }
  const nonce = messageParts.slice(2).join(":");
  if (!nonce) {
    return { authorized: false, reason: "Missing nonce in message" };
  }

  const nonceResult = await consumeNonce(supabaseAdmin, nonce);
  if (!nonceResult.ok) {
    return { authorized: false, reason: nonceResult.error || "Nonce already used" };
  }

  return { authorized: true, wallet };
}

export async function POST(req: NextRequest) {
  try {
    // ── 0. RATE LIMIT ─────────────────────────────────────────────────────
    const clientIp = req.headers.get("x-forwarded-for")?.split(',')[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
    const rateCheck = await checkRateLimit(clientIp, "arbitrate");
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded. Try again later.", resetTime: rateCheck.resetTime },
        { status: 429 }
      );
    }

    if (isFailSafeEnabled('arbitrate')) {
      console.warn(`[KOVA-Agent] Fail-safe active: ${getFailSafeMessage('arbitrate')}`);
      return NextResponse.json(
        {
          error: 'Dispute arbitration is temporarily unavailable because the service is in fail-safe mode.',
          failSafe: true,
          reasons: getFailSafeMessage('arbitrate'),
        },
        { status: 503 }
      );
    }

    // ── 1. AUTHENTICATION GATE ────────────────────────────────────────────
    const { authorized, wallet, reason } = await verifyAdminCaller(req);
    if (!authorized) {
      return NextResponse.json(
        { error: `Unauthorized: ${reason || 'Admin authentication required'}` },
        { status: 403 }
      );
    }

    // Per-wallet rate limit on top of IP limit — wallet is cryptographically verified
    if (wallet) {
      const walletRateCheck = await checkRateLimit(`wallet:${wallet.toLowerCase()}`, 'arbitrate');
      if (!walletRateCheck.allowed) {
        return NextResponse.json(
          { error: 'Rate limit exceeded. Try again later.' },
          { status: 429 }
        );
      }
    }

    // ── 2. Parse & validate request ───────────────────────────────────────
    const {
      dealId,           // safe_link_id (UUID string)
      disputeId,        // dispute row ID
      itemSpec,         // e.g. "iPhone 13 Pro, 128GB, Battery 85%"
      disputeClaim,     // buyer's text claim
      evidenceUrl,      // URL to image/video (optional)
      blockchainDealId, // on-chain deal ID for contract call
      buyerWallet,      // for verdict routing
      vendorWallet,     // for verdict routing
    } = await req.json();

    if (!dealId || !itemSpec || !disputeClaim) {
      return NextResponse.json(
        { error: "Missing required fields: dealId, itemSpec, disputeClaim" },
        { status: 400 }
      );
    }

    // ── 3. Verify the dispute is still Open in Supabase ───────────────────
    const { data: dispute } = await supabaseAdmin!
      .from("disputes")
      .select("status")
      .eq("id", disputeId)
      .single();

    if (!dispute || dispute.status !== "Open") {
      return NextResponse.json(
        { error: "Dispute is not open or does not exist." },
        { status: 409 }
      );
    }

    // ── 4. Call AI provider (multi-provider fallback chain) ──────────────
    const isEvidenceValid = evidenceUrl ? await isValidEvidenceUrl(evidenceUrl) : false;

    // Circuit breaker: route to human review when the breaker is open.
    // initCircuitBreaker is idempotent and cheap after the first load.
    await initCircuitBreaker();
    if (shouldDisableAutonomous()) {
      console.warn('[KOVA-Agent] Circuit breaker OPEN — forcing human escalation');
      return NextResponse.json({
        status: 'ESCALATE_TO_HUMAN',
        analysis: null,
        txHash: null,
        autonomyThreshold: AUTONOMY_THRESHOLD,
        circuitBreaker: { tripped: true, reason: 'Circuit breaker is open (AI health degraded)' },
        agentId: process.env.ERC8004_TOKEN_ID || "unregistered",
      });
    }

    const aiResult = await arbitrateWithAI(
      itemSpec,
      disputeClaim,
      isEvidenceValid ? evidenceUrl : undefined
    );

    const analysis = {
      verdict: aiResult.verdict,
      confidence: aiResult.confidence,
      justification: aiResult.justification,
    };

    // ── 5. Decide: Autonomous execution or human escalation ───────────────
    let txHash: string | null = null;
    let status: "AUTONOMOUSLY_RESOLVED" | "ESCALATE_TO_HUMAN" = "ESCALATE_TO_HUMAN";

    if (analysis.confidence >= AUTONOMY_THRESHOLD && blockchainDealId) {
      // Safety step: log the decision BEFORE on-chain execution.
      // This creates a PENDING_EXECUTION record so the audit trail captures
      // the AI decision even if on-chain execution fails.
      //
      // In production, consider adding a 5-minute time-lock where admins can
      // veto AI decisions before on-chain execution.
      await supabaseAdmin!.from("transaction_logs").insert({
        metadata: {
          type: "AI_ARBITRATION",
          agent: "KOVA-Arbitrator-v1",
          verdict: analysis.verdict,
          confidence: analysis.confidence,
          justification: analysis.justification,
          status: "PENDING_EXECUTION",
          tx_hash: null,
          deal_id: dealId,
          dispute_id: disputeId,
          model: aiResult.model,
          provider: aiResult.provider,
          has_vision: !!evidenceUrl,
        },
      });

      // On-chain execution: determine winner address
      const winnerAddress =
        analysis.verdict === "PAY_VENDOR" ? vendorWallet : buyerWallet;

      try {
        const result = await executeAgentResolution(
          Number(blockchainDealId),
          winnerAddress
        );
        txHash = result.txHash;
        status = "AUTONOMOUSLY_RESOLVED";
        recordSuccess(analysis.confidence);

        // Update Supabase atomically
        const newDealStatus =
          analysis.verdict === "PAY_VENDOR" ? "Released" : "Refunded";

        await Promise.all([
          supabaseAdmin!
            .from("deals")
            .update({ status: newDealStatus })
            .eq("safe_link_id", dealId),
          supabaseAdmin!
            .from("disputes")
            .update({
              status: "Resolved",
              admin_notes: `[KOVA-AI] ${analysis.justification} (Confidence: ${(analysis.confidence * 100).toFixed(0)}%) | TX: ${txHash}`,
            })
            .eq("id", disputeId),
        ]);
    } catch (onChainErr: unknown) {
        status = "ESCALATE_TO_HUMAN";
        recordFailure();
        console.error("[KOVA-Agent] On-chain tx failed:", onChainErr instanceof Error ? onChainErr.message : String(onChainErr));

        await supabaseAdmin!
          .from("disputes")
          .update({
            status: "Open",
            admin_notes: `[KOVA-AI] AI decision: ${analysis.verdict} (Confidence: ${(analysis.confidence * 100).toFixed(0)}%). Escalated due to on-chain execution failure.`,
          })
          .eq("id", disputeId);
      }
    }

    // ── 6. Log final decision to audit trail ──────────────────────────────
    await supabaseAdmin!.from("transaction_logs").insert({
      metadata: {
        type: "AI_ARBITRATION",
        agent: "KOVA-Arbitrator-v1",
        verdict: analysis.verdict,
        confidence: analysis.confidence,
        justification: analysis.justification,
        status,
        tx_hash: txHash,
        deal_id: dealId,
        dispute_id: disputeId,
        model: aiResult.model,
        provider: aiResult.provider,
        has_vision: !!evidenceUrl,
      },
    });

    // ── 7. Return result ──────────────────────────────────────────────────
    return NextResponse.json({
      status,
      analysis,
      txHash,
      autonomyThreshold: AUTONOMY_THRESHOLD,
      agentId: process.env.ERC8004_TOKEN_ID || "unregistered",
      modelUsed: aiResult.model,
      provider: aiResult.provider,
    });
  } catch (err: unknown) {
    console.error("[KOVA-Agent] Arbitration error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Agent internal error" },
      { status: 500 }
    );
  }
}
