/**
 * KOVA Multi-Provider AI Configuration
 * Supports OpenAI, Anthropic (Claude), DeepSeek, and Google Gemini.
 * Falls through the priority chain if a provider's quota is exhausted.
 *
 * Configure via AI_MODEL env var:
 *   "gpt-4o"           → OpenAI
 *   "gpt-4o-mini"      → OpenAI (cheaper)
 *   "claude-sonnet"    → Anthropic
 *   "deepseek-chat"    → DeepSeek
 *   "gemini-flash"     → Google Gemini
 *
 * Or set AI_PROVIDER_PRIORITY for a fallback chain:
 *   "gpt-4o,claude-sonnet,deepseek-chat,gemini-flash"
 */

import OpenAI from "openai";

export interface AIProviderResult {
  verdict: "PAY_VENDOR" | "REFUND_BUYER";
  confidence: number;
  justification: string;
  model: string;
  provider: string;
}

const SYSTEM_PROMPT = `You are KOVA-Arbitrator, an autonomous on-chain escrow agent registered under ERC-8004 on the Celo blockchain.
Your sole purpose is to evaluate trade disputes fairly and impartially based on structural evidence only.
You have NO knowledge of buyer/vendor identities. You only assess specifications vs. delivered reality.

Respond ONLY with a valid JSON object in this exact format:
{
  "verdict": "PAY_VENDOR" | "REFUND_BUYER",
  "confidence": <float 0.0 to 1.0>,
  "justification": "<one concise sentence explaining the verdict>"
}

Rules:
- PAY_VENDOR if the delivered item matches the agreed specifications
- REFUND_BUYER if there is clear evidence the item does not match specifications
- Use confidence < 0.85 if evidence is ambiguous or missing`;

type ModelAlias = {
  provider: "openai" | "anthropic" | "deepseek" | "gemini";
  model: string;
  apiKeyEnvVar: string;
  baseURL?: string;
};

const MODEL_REGISTRY: Record<string, ModelAlias> = {
  "gpt-4o": { provider: "openai", model: "gpt-4o", apiKeyEnvVar: "OPENAI_API_KEY" },
  "gpt-4o-mini": { provider: "openai", model: "gpt-4o-mini", apiKeyEnvVar: "OPENAI_API_KEY" },
  "gpt-4.1-mini": { provider: "openai", model: "gpt-4.1-mini", apiKeyEnvVar: "OPENAI_API_KEY" },
  "gpt-4.1-nano": { provider: "openai", model: "gpt-4.1-nano", apiKeyEnvVar: "OPENAI_API_KEY" },
  "claude-sonnet": { provider: "anthropic", model: "claude-sonnet-4-20250514", apiKeyEnvVar: "ANTHROPIC_API_KEY", baseURL: "https://api.anthropic.com" },
  "claude-haiku": { provider: "anthropic", model: "claude-haiku-4-20250514", apiKeyEnvVar: "ANTHROPIC_API_KEY", baseURL: "https://api.anthropic.com" },
  "deepseek-chat": { provider: "deepseek", model: "deepseek-chat", apiKeyEnvVar: "DEEPSEEK_API_KEY", baseURL: "https://api.deepseek.com" },
  "deepseek-reasoner": { provider: "deepseek", model: "deepseek-reasoner", apiKeyEnvVar: "DEEPSEEK_API_KEY", baseURL: "https://api.deepseek.com" },
  "gemini-flash": { provider: "gemini", model: "gemini-2.5-flash", apiKeyEnvVar: "GEMINI_API_KEY", baseURL: "https://generativelanguage.googleapis.com" },
};

function getModelPriority(): string[] {
  const priorityEnv = process.env.AI_PROVIDER_PRIORITY;
  if (priorityEnv) {
    return priorityEnv.split(",").map(m => m.trim()).filter(m => MODEL_REGISTRY[m]);
  }
  const primary = process.env.AI_MODEL || "gpt-4o";
  return [primary];
}

/**
 * Sanitize input to prevent prompt injection.
 * Strips control characters and dangerous patterns while preserving legitimate content
 * like product descriptions, URLs, and technical specifications.
 */
function sanitizeInput(text: string): string {
  // Remove control characters and escape sequences that could manipulate prompts
  return text
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')  // Remove control chars (preserves tabs \x09)
    .replace(/\n{5,}/g, '\n\n\n\n\n')       // Limit consecutive newlines to prevent filler attacks
    .replace(/\r\n/g, '\n')           // Normalize line endings
    .trim()
    .substring(0, 5000);              // Hard cap on input length
}

function buildUserContent(itemSpec: string, disputeClaim: string, evidenceUrl?: string): OpenAI.Chat.ChatCompletionContentPart[] {
  // Sanitize inputs to prevent prompt injection
  const sanitizedItemSpec = sanitizeInput(itemSpec);
  const sanitizedDisputeClaim = sanitizeInput(disputeClaim);

  // Limit lengths to prevent excessive token consumption
  const limitedItemSpec = sanitizedItemSpec.substring(0, 2000);
  const limitedDisputeClaim = sanitizedDisputeClaim.substring(0, 2000);

  const parts: OpenAI.Chat.ChatCompletionContentPart[] = [
    { type: "text", text: `AGREED DEAL SPECIFICATIONS:\n${limitedItemSpec}\n\nBUYER DISPUTE CLAIM:\n${limitedDisputeClaim}` },
  ];

  if (evidenceUrl && evidenceUrl.startsWith("https://")) {
    parts.push({ type: "image_url", image_url: { url: evidenceUrl, detail: "high" } });
  }

  return parts;
}

/**
 * Call an OpenAI-compatible API endpoint (works for OpenAI, DeepSeek, and Anthropic via OpenAI compat).
 */
async function callOpenAICompatible(
  config: ModelAlias,
  userContent: OpenAI.Chat.ChatCompletionContentPart[],
  apiKey: string
): Promise<AIProviderResult> {
  const client = new OpenAI({ apiKey, baseURL: config.baseURL || undefined });

  const hasVision = userContent.some(p => p.type === "image_url");
  const modelToUse = hasVision && config.provider === "deepseek"
    ? "deepseek-chat"  // DeepSeek vision is in deepseek-chat
    : config.model;

  const response = await client.chat.completions.create({
    model: modelToUse,
    response_format: { type: "json_object" },
    max_tokens: 300,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userContent },
    ],
  });

  const raw = response.choices[0]?.message?.content;
  if (!raw) throw new Error("No response from AI model.");

  const parsed = JSON.parse(raw) as {
    verdict: "PAY_VENDOR" | "REFUND_BUYER";
    confidence: number;
    justification: string;
  };

  if (parsed.verdict !== "PAY_VENDOR" && parsed.verdict !== "REFUND_BUYER") {
    throw new Error(`Invalid verdict from AI: ${parsed.verdict}`);
  }
  if (typeof parsed.confidence !== "number" || parsed.confidence < 0 || parsed.confidence > 1) {
    throw new Error(`Invalid confidence from AI: ${parsed.confidence}`);
  }

  return {
    verdict: parsed.verdict,
    confidence: parsed.confidence,
    justification: String(parsed.justification).slice(0, 500),
    model: config.model,
    provider: config.provider,
  };
}

/**
 * Call Google Gemini via REST API (not OpenAI-compatible).
 */
async function callGemini(
  config: ModelAlias,
  userContent: OpenAI.Chat.ChatCompletionContentPart[],
  apiKey: string
): Promise<AIProviderResult> {
  const textParts = userContent
    .filter(p => p.type === "text")
    .map(p => ({ text: (p as OpenAI.Chat.ChatCompletionContentPartText).text }));
  const imageParts = userContent
    .filter(p => p.type === "image_url")
    .map(p => {
      const url = (p as OpenAI.Chat.ChatCompletionContentPartImage).image_url?.url;
      return { fileData: { mimeType: "image/jpeg", fileUri: url } };
    });

  const body = {
    contents: [{
      role: "user",
      parts: [...textParts, ...imageParts],
    }],
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    generationConfig: {
      responseMimeType: "application/json",
      maxOutputTokens: 300,
    },
  };

  const res = await fetch(
    `${config.baseURL}/v1beta/models/${config.model}:generateContent?key=${apiKey}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  );

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Gemini API error: ${err}`);
  }

  const data = await res.json();
  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) throw new Error("No response from Gemini.");

  const parsed = JSON.parse(raw) as {
    verdict: "PAY_VENDOR" | "REFUND_BUYER";
    confidence: number;
    justification: string;
  };

  if (parsed.verdict !== "PAY_VENDOR" && parsed.verdict !== "REFUND_BUYER") {
    throw new Error(`Invalid verdict from Gemini: ${parsed.verdict}`);
  }
  if (typeof parsed.confidence !== "number" || parsed.confidence < 0 || parsed.confidence > 1) {
    throw new Error(`Invalid confidence from Gemini: ${parsed.confidence}`);
  }

  return {
    verdict: parsed.verdict,
    confidence: parsed.confidence,
    justification: String(parsed.justification).slice(0, 500),
    model: config.model,
    provider: config.provider,
  };
}

/**
 * Arbitrate a dispute using the configured AI model priority chain.
 * Falls through to the next provider if the current one fails (quota exhausted, API error, etc.).
 */
export async function arbitrateWithAI(
  itemSpec: string,
  disputeClaim: string,
  evidenceUrl?: string
): Promise<AIProviderResult> {
  const priority = getModelPriority();
  const userContent = buildUserContent(itemSpec, disputeClaim, evidenceUrl);

  for (const modelKey of priority) {
    const config = MODEL_REGISTRY[modelKey];
    if (!config) continue;

    const apiKey = process.env[config.apiKeyEnvVar];
    if (!apiKey) {
      console.warn(`[AI-Providers] Skipping ${modelKey}: ${config.apiKeyEnvVar} not set`);
      continue;
    }

    try {
      console.log(`[AI-Providers] Trying ${config.provider}/${config.model}...`);

      if (config.provider === "gemini") {
        return await callGemini(config, userContent, apiKey);
      }

      // OpenAI, Anthropic (via OpenAI SDK compat), DeepSeek all use the same interface
      return await callOpenAICompatible(config, userContent, apiKey);
    } catch (err: unknown) {
      console.warn(`[AI-Providers] ${modelKey} failed: ${err instanceof Error ? err.message?.slice(0, 100) : String(err)}`);
    }
  }

  // All providers failed — NEVER auto-execute. Force human review.
  console.error("[AI-Providers] CRITICAL: All AI providers failed. Escalating to human review.");
  throw new Error("All AI providers are unavailable. Human arbitration required.");
}