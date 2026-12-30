import { NextResponse } from "next/server";

export async function POST(req: Request) {
  try {
    const { messages } = await req.json();
    const key = process.env.OPENAI_API_KEY;
    if (!key) {
      return NextResponse.json({
        error: "AI is not connected yet. Add OPENAI_API_KEY to .env.local, then restart the app."
      }, { status: 503 });
    }
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
        instructions: "You are MARKET ADVISOR AI, an educational market-analysis assistant. Be concise, explain uncertainty, never invent live prices or claim certainty. You are not a broker and must not place trades. Ask for timeframe and instrument when missing. Explain liquidity sweeps, break of structure, fair value gaps, retests, entry invalidation, stop-loss, take-profit and risk/reward as analysis, not guarantees.",
        input: Array.isArray(messages) ? messages.slice(-16) : []
      })
    });
    const data = await response.json();
    if (!response.ok) {
      return NextResponse.json({ error: data?.error?.message || "AI provider request failed." }, { status: response.status });
    }
    const output = (data.output || []).flatMap((item: any) => item.content || [])
      .filter((part: any) => part.type === "output_text")
      .map((part: any) => part.text).join("\n");
    return NextResponse.json({ text: output || "I couldn't generate a response. Try again." });
  } catch {
    return NextResponse.json({ error: "The chat request could not be completed." }, { status: 500 });
  }
}
