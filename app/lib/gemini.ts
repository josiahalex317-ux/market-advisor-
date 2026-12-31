export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

type GeminiTextRequest = {
  model?: string;
  systemInstruction: string;
  contents: Array<{ role: "user" | "model"; text: string }>;
  maxOutputTokens: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function extractGeminiText(payload: unknown): string {
  if (!isRecord(payload)) throw new Error("Gemini returned an invalid response.");

  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  const candidate = candidates[0];
  if (!isRecord(candidate) || !isRecord(candidate.content)) {
    const feedback = isRecord(payload.promptFeedback) &&
      typeof payload.promptFeedback.blockReason === "string"
      ? ` Prompt blocked: ${payload.promptFeedback.blockReason}.`
      : "";
    throw new Error(`Gemini returned no text.${feedback}`);
  }

  const parts = Array.isArray(candidate.content.parts) ? candidate.content.parts : [];
  const text = parts
    .filter(isRecord)
    .map((part) => typeof part.text === "string" ? part.text : "")
    .join("")
    .trim();
  if (!text) throw new Error("Gemini returned an empty text response.");
  return text;
}

export async function generateGeminiText(
  input: GeminiTextRequest
): Promise<{ text: string; model: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured.");

  const model = input.model?.trim() || process.env.GEMINI_MODEL?.trim() ||
    DEFAULT_GEMINI_MODEL;
  if (!/^[A-Za-z0-9._-]+$/.test(model)) {
    throw new Error("GEMINI_MODEL contains unsupported characters.");
  }

  let response: Response;
  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: input.systemInstruction }],
          },
          contents: input.contents.map((content) => ({
            role: content.role,
            parts: [{ text: content.text }],
          })),
          generationConfig: {
            maxOutputTokens: input.maxOutputTokens,
            temperature: 0.3,
          },
        }),
      }
    );
  } catch (error) {
    throw new Error(
      error instanceof Error && error.name === "TimeoutError"
        ? "Gemini request timed out."
        : "Could not reach the Gemini API."
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Gemini returned invalid JSON (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    const apiMessage = isRecord(payload) && isRecord(payload.error) &&
      typeof payload.error.message === "string"
      ? payload.error.message.toLowerCase()
      : "";
    if (/quota|rate.?limit/.test(apiMessage)) {
      throw new Error(`Gemini quota is unavailable for ${model}. Check the model's quota or choose a model enabled for your account.`);
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error("Gemini rejected the API key or this key lacks access to the selected model.");
    }
    if (response.status === 404) {
      throw new Error(`Gemini model ${model} was not found or is unavailable to this API key.`);
    }
    throw new Error(`Gemini request failed with HTTP ${response.status}.`);
  }

  return { text: extractGeminiText(payload), model };
}
