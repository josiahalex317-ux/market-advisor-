export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-4o-mini";

type OpenRouterTextRequest = {
  model?: string;
  systemInstruction: string;
  contents: Array<{ role: "user" | "model"; text: string }>;
  maxOutputTokens: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function extractOpenRouterText(payload: unknown): string {
  if (!isRecord(payload)) throw new Error("OpenRouter returned an invalid response.");

  const choices = Array.isArray(payload.choices) ? payload.choices : [];
  const choice = choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) {
    throw new Error("OpenRouter returned no text.");
  }

  const content = choice.message.content;
  const text = typeof content === "string"
    ? content.trim()
    : Array.isArray(content)
      ? content
          .filter(isRecord)
          .map((part) => typeof part.text === "string" ? part.text : "")
          .join("")
          .trim()
      : "";
  if (!text) throw new Error("OpenRouter returned an empty text response.");
  return text;
}

export async function generateOpenRouterText(
  input: OpenRouterTextRequest
): Promise<{ text: string; model: string }> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) throw new Error("OPENROUTER_API_KEY is not configured.");

  const model = input.model?.trim() || process.env.OPENROUTER_MODEL?.trim() ||
    DEFAULT_OPENROUTER_MODEL;
  if (!/^[A-Za-z0-9._:/-]+$/.test(model)) {
    throw new Error("OPENROUTER_MODEL contains unsupported characters.");
  }

  let response: Response;
  try {
    response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: input.systemInstruction },
          ...input.contents.map((content) => ({
            role: content.role === "model" ? "assistant" : "user",
            content: content.text,
          })),
        ],
        max_tokens: input.maxOutputTokens,
        temperature: 0.3,
      }),
    });
  } catch (error) {
    throw new Error(
      error instanceof Error && error.name === "TimeoutError"
        ? "OpenRouter request timed out."
        : "Could not reach the OpenRouter API."
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`OpenRouter returned invalid JSON (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    const apiMessage = isRecord(payload) && isRecord(payload.error) &&
      typeof payload.error.message === "string"
      ? payload.error.message.toLowerCase()
      : "";
    if (/quota|rate.?limit/.test(apiMessage) || response.status === 429) {
      throw new Error(`OpenRouter rate limit or quota is unavailable for ${model}.`);
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error("OpenRouter rejected the API key or this key lacks access to the selected model.");
    }
    if (response.status === 404) {
      throw new Error(`OpenRouter model ${model} was not found or is unavailable to this API key.`);
    }
    throw new Error(`OpenRouter request failed with HTTP ${response.status}.`);
  }

  return { text: extractOpenRouterText(payload), model };
}
