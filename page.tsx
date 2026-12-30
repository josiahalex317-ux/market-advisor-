 "use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, AudioLines, Bell, Bot, ChevronDown, CircleHelp, Command, Gauge, LayoutDashboard, MessageCircle, Mic, MicOff, Minus, Plus, Radio, Send, Settings2, ShieldCheck, Signal, Sparkles, TrendingDown, TrendingUp, Wallet, Waves } from "lucide-react";

type Tick = { price: number; time: number };
type ChatMessage = { role: "user" | "assistant"; content: string };

function money(n: number | null) {
  return n === null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
}

export default function Home() {
  const [price, setPrice] = useState<number | null>(null);
  const [change, setChange] = useState<number | null>(null);
  const [feed, setFeed] = useState("Connecting to Coinbase…");
  const [ticks, setTicks] = useState<Tick[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: "assistant", content: "I'm online as your market-analysis partner. BTC live data will appear when the exchange feed connects. Ask me to explain a setup, or tell me what market and timeframe you're watching." }
  ]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [voiceNote, setVoiceNote] = useState("Voice connection not configured");
  const [symbol, setSymbol] = useState("BTC-USD");
  const [marketTab, setMarketTab] = useState("BTC-USD");
  const [clock, setClock] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const updateClock = () => setClock(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let retry: number | undefined;
    let closed = false;
    const connect = () => {
      setFeed("Connecting to Coinbase…");
      socket = new WebSocket("wss://ws-feed.exchange.coinbase.com");
      socket.onopen = () => {
        setFeed("Coinbase live feed");
        socket?.send(JSON.stringify({ type: "subscribe", product_ids: ["BTC-USD"], channels: ["ticker"] }));
      };
      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type !== "ticker" || data.product_id !== "BTC-USD") return;
          const p = Number(data.price);
          if (!Number.isFinite(p)) return;
          setPrice(p);
          setChange(Number(data.open_24h) > 0 ? ((p - Number(data.open_24h)) / Number(data.open_24h)) * 100 : null);
          setTicks(old => [...old.slice(-119), { price: p, time: Date.now() }]);
        } catch {}
      };
      socket.onerror = () => setFeed("Feed error — retrying");
      socket.onclose = () => {
        if (!closed) { setFeed("Feed disconnected — retrying"); retry = window.setTimeout(connect, 3000); }
      };
    };
    connect();
    return () => { closed = true; if (retry) window.clearTimeout(retry); socket?.close(); };
  }, []);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  const chartPoints = useMemo(() => {
    if (ticks.length < 2) return "";
    const values = ticks.map(t => t.price);
    const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
    return values.map((v, i) => `${(i / (values.length - 1)) * 100},${92 - ((v - min) / span) * 78}`).join(" ");
  }, [ticks]);

  async function sendMessage() {
    const content = draft.trim();
    if (!content || sending) return;
    const next = [...messages, { role: "user" as const, content }];
    setMessages(next); setDraft(""); setSending(true);
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: next }) });
      const data = await res.json();
      setMessages(prev => [...prev, { role: "assistant", content: data.text || data.error || "No response received." }]);
    } catch {
      setMessages(prev => [...prev, { role: "assistant", content: "I couldn't reach the AI service. Check the server connection and try again." }]);
    } finally { setSending(false); }
  }

  function startVoice() {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) { setVoiceNote("Speech recognition isn't supported in this browser. Try Safari or Chrome."); return; }
    const recognition = new SpeechRecognition();
    recognition.lang = "en-US"; recognition.interimResults = false;
    recognition.onresult = (event: any) => {
      const text = event.results?.[0]?.[0]?.transcript || "";
      setDraft(text); setVoiceNote("Voice input captured — press send to ask.");
    };
    recognition.onerror = () => setVoiceNote("Microphone input failed or permission was denied.");
    recognition.onend = () => {};
    recognition.start();
    setVoiceNote("Listening…");
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark"><Activity size={21}/></div><div><b>MARKET ADVISOR</b><span>AI TRADING PARTNER</span></div></div>
        <div className="nav-label">WORKSPACE</div>
        <nav>
          <a className="nav-item active"><LayoutDashboard size={17}/> Overview</a>
          <a className="nav-item"><Waves size={17}/> Market scanner <span className="nav-dot"/></a>
          <a className="nav-item"><Wallet size={17}/> Portfolio</a>
          <a className="nav-item"><MessageCircle size={17}/> AI advisor</a>
        </nav>
        <div className="side-bottom">
          <div className="connection-card"><div className="connection-head"><span className="pulse-dot"/><b>MARKET DATA</b></div><p>{feed}</p><small>BTC-USD · Coinbase Exchange</small></div>
          <a className="nav-item"><Settings2 size={17}/> Settings</a>
          <div className="profile"><div className="avatar">MA</div><div><b>Market Advisor</b><small>Personal workspace</small></div><ChevronDown size={15}/></div>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> <b>Overview</b></div><div className="top-actions"><div className="market-status"><span className="pulse-dot"/>{feed.includes("live") ? "LIVE MARKET" : "MARKET FEED"}</div><span className="clock">{clock}</span><button className="icon-button" aria-label="Notifications"><Bell size={18}/></button></div></header>
        <div className="content">
          <div className="welcome-row"><div><div className="eyebrow"><Sparkles size={14}/> YOUR MARKET COMMAND CENTER</div><h1>Good trading starts with <em>clarity.</em></h1><p>Live market context, setup tracking, and an AI partner that explains what matters.</p></div><div className="session-pill"><span className="pulse-dot"/> SESSION ACTIVE</div></div>

          <div className="stats-grid">
            <div className="stat-card primary-stat"><div className="stat-top"><span>BITCOIN / USD</span><span className="coin-icon">₿</span></div><div className="big-price">{money(price)}</div><div className={`change ${change !== null && change < 0 ? "negative" : ""}`}>{change === null ? "24H change unavailable" : `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`} <span>24H</span></div><div className="stat-foot"><span className="live-dot"/>{feed}</div></div>
            <div className="stat-card"><div className="stat-top"><span>MARKET BIAS</span><Gauge size={17}/></div><div className="stat-value">Waiting</div><p className="stat-desc">Not enough candle context yet</p><div className="mini-track"><span style={{width:"42%"}}/></div><div className="stat-foot">No directional bias assumed</div></div>
            <div className="stat-card"><div className="stat-top"><span>ACTIVE SETUPS</span><Signal size={17}/></div><div className="stat-value">0 <small>/ 2</small></div><p className="stat-desc">Long and short conditions</p><div className="setup-legend"><span><i className="green-dot"/> Long</span><span><i className="red-dot"/> Short</span></div><div className="stat-foot">Signals require confirmed candles</div></div>
            <div className="stat-card"><div className="stat-top"><span>RISK STATUS</span><ShieldCheck size={17}/></div><div className="stat-value safe">Not set</div><p className="stat-desc">No position is being managed</p><div className="stat-foot">Paper/live execution is OFF</div></div>
          </div>

          <div className="dashboard-grid">
            <section className="panel chart-panel">
              <div className="panel-heading"><div><div className="panel-kicker">MARKET OVERVIEW</div><h2>Price action</h2></div><div className="chart-controls"><button className="selected">BTC-USD</button><button disabled>1m</button><button disabled>5m</button><button disabled>15m</button></div></div>
              <div className="chart-summary"><strong>{money(price)}</strong><span className={change !== null && change < 0 ? "negative" : "positive"}>{change === null ? "Waiting for 24H data" : `${change >= 0 ? "+" : ""}${change.toFixed(2)}% today`}</span></div>
              <div className="chart-wrap">
                {ticks.length > 1 ? <svg className="price-chart" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Live BTC ticker movement"><defs><linearGradient id="chartFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#31d6a0" stopOpacity=".24"/><stop offset="100%" stopColor="#31d6a0" stopOpacity="0"/></linearGradient></defs><polygon points={`0,100 ${chartPoints} 100,100`} fill="url(#chartFill)"/><polyline points={chartPoints} fill="none" stroke="#31d6a0" strokeWidth=".8" vectorEffect="non-scaling-stroke"/></svg> : <div className="chart-empty"><Activity size={24}/><b>Waiting for live BTC ticks</b><span>Chart draws as real exchange prices arrive.</span></div>}
                <div className="chart-grid-lines"><i/><i/><i/><i/></div>
              </div>
              <div className="chart-footer"><span>LIVE TICK VIEW · BTC-USD</span><span>{ticks.length} updates received</span></div>
              <div className="chart-note">This is a live tick-movement view, not a candlestick chart. Candle-based setup confirmation is not enabled yet.</div>
            </section>

            <section className="panel scanner-panel">
              <div className="panel-heading"><div><div className="panel-kicker">SMART SCANNER</div><h2>Setup radar</h2></div><span className="scan-badge"><span className="pulse-dot"/> MONITORING</span></div>
              <div className="scanner-intro">Looking for your preferred liquidity model.</div>
              <div className="setup-step"><div className="step-icon neutral"><Waves size={16}/></div><div><b>Liquidity sweep</b><p>Price takes a prior swing high or low, then closes back through it.</p></div><span className="waiting-tag">WAITING</span></div>
              <div className="setup-step"><div className="step-icon neutral"><Activity size={16}/></div><div><b>Structure break (BOS)</b><p>Displacement confirms a shift in short-term structure.</p></div><span className="waiting-tag">WAITING</span></div>
              <div className="setup-step"><div className="step-icon neutral"><Command size={16}/></div><div><b>FVG + retest</b><p>Price revisits the imbalance zone before a possible entry.</p></div><span className="waiting-tag">WAITING</span></div>
              <div className="scanner-result"><div className="result-icon"><CircleHelp size={18}/></div><div><b>No confirmed setup</b><p>Conditions are not being evaluated from candle data yet. No trade signal is being issued.</p></div></div>
              <div className="scanner-foot"><span>LONG + SHORT MODE</span><span>NO ORDERS · ANALYSIS ONLY</span></div>
            </section>

            <section className="panel watch-panel">
              <div className="panel-heading"><div><div className="panel-kicker">MARKETS</div><h2>Watchlist</h2></div><button className="text-action" onClick={() => setMarketTab("BTC-USD")}>Manage <Plus size={14}/></button></div>
              <div className="watch-row chosen"><div className="asset-icon bitcoin">₿</div><div className="asset-name"><b>Bitcoin</b><small>BTC / USD</small></div><div className="asset-price">{money(price)}<small>Coinbase feed</small></div><div className="asset-change">{change === null ? "—" : `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`}</div></div>
              <div className="watch-row muted-row"><div className="asset-icon eth">◆</div><div className="asset-name"><b>Ethereum</b><small>ETH / USD</small></div><div className="asset-price">—<small>Not connected</small></div><div className="asset-change muted">—</div></div>
              <div className="watch-row muted-row"><div className="asset-icon sol">◎</div><div className="asset-name"><b>Solana</b><small>SOL / USD</small></div><div className="asset-price">—<small>Not connected</small></div><div className="asset-change muted">—</div></div>
              <div className="watch-note"><Radio size={14}/> Only BTC-USD is connected in this starter build.</div>
            </section>

            <section className="panel advisor-panel">
              <div className="panel-heading"><div className="advisor-title"><div className="bot-avatar"><Bot size={19}/></div><div><div className="panel-kicker">MARKET ADVISOR AI</div><h2>Your trading partner</h2></div></div><span className="ai-status"><span className="pulse-dot"/> READY</span></div>
              <div className="chat-messages">{messages.map((m, i) => <div key={i} className={`chat-message ${m.role}`}><div className="chat-avatar">{m.role === "assistant" ? <Bot size={15}/> : "YOU"}</div><div className="chat-bubble">{m.content}</div></div>)}<div ref={endRef}/></div>
              <div className="voice-line"><AudioLines size={15}/><span>{voiceNote}</span><button onClick={startVoice} title="Use browser speech recognition"><Mic size={15}/> Voice input</button></div>
              <form className="chat-input" onSubmit={e => { e.preventDefault(); void sendMessage(); }}><input value={draft} onChange={e => setDraft(e.target.value)} placeholder="Ask about BTC, liquidity, BOS, FVG…" aria-label="Message the AI advisor"/><button disabled={sending || !draft.trim()} aria-label="Send message"><Send size={17}/></button></form>
              <div className="chat-disclaimer">AI analysis only. Verify every level; no trade is placed by this app.</div>
            </section>
          </div>
          <footer className="footer"><span>MARKET ADVISOR AI <b>·</b> BUILD 01</span><span>DATA STATUS: {feed.toUpperCase()} <b>·</b> {clock}</span></footer>
        </div>
      </section>
    </main>
  );
}
