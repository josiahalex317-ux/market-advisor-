"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Play, Volume2, VolumeX } from "lucide-react";

type RecognitionResult = {
  isFinal: boolean;
  0?: { transcript: string };
};

type RecognitionEvent = {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
};

type RecognitionErrorEvent = {
  error: string;
};

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

type RecognitionConstructor = new () => Recognition;
type SpeechWindow = Window & {
  SpeechRecognition?: RecognitionConstructor;
  webkitSpeechRecognition?: RecognitionConstructor;
};

type Props = {
  disabled: boolean;
  onSend: (question: string) => Promise<string | null>;
};

function splitSpeechText(text: string) {
  const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [text];
  const chunks: string[] = [];

  for (const sentence of sentences) {
    let chunk = "";
    for (const word of sentence.trim().split(/\s+/)) {
      const next = chunk ? `${chunk} ${word}` : word;
      if (next.length > 220 && chunk) {
        chunks.push(chunk);
        chunk = word;
      } else {
        chunk = next;
      }
    }
    if (chunk) chunks.push(chunk);
  }

  return chunks;
}

export default function AdvisorVoiceControl({ disabled, onSend }: Props) {
  const [listening, setListening] = useState(false);
  const [speakingEnabled, setSpeakingEnabled] = useState(true);
  const [lastReply, setLastReply] = useState("");
  const [voiceStatus, setVoiceStatus] = useState("Tap the mic to talk to your advisor.");
  const recognitionRef = useRef<Recognition | null>(null);
  const transcriptRef = useRef("");
  const recognitionErrorRef = useRef(false);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentRecognitionRef = useRef(false);
  const onSendRef = useRef(onSend);
  const speakingEnabledRef = useRef(speakingEnabled);
  const speechSessionRef = useRef(0);

  useEffect(() => {
    onSendRef.current = onSend;
    speakingEnabledRef.current = speakingEnabled;
  }, [onSend, speakingEnabled]);

  function cancelSpeech() {
    speechSessionRef.current += 1;
    window.speechSynthesis?.cancel();
  }

  useEffect(() => () => {
    recognitionRef.current?.abort();
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    cancelSpeech();
  }, []);

  function speakReply(reply: string) {
    if (!speakingEnabledRef.current) {
      setVoiceStatus("Reply is ready in the advisor chat.");
      return;
    }
    if (!window.speechSynthesis) {
      setVoiceStatus("Spoken replies aren't supported in this browser.");
      return;
    }
    cancelSpeech();
    const speechSession = speechSessionRef.current;
    setVoiceStatus("Speaking reply…");
    const chunks = splitSpeechText(reply);
    chunks.forEach((chunk, index) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.lang = navigator.language || "en-US";
      utterance.rate = 0.98;
      utterance.onend = () => {
        if (speechSession === speechSessionRef.current && index === chunks.length - 1) {
          setVoiceStatus("Reply finished. Tap the mic to continue.");
        }
      };
      utterance.onerror = () => {
        if (speechSession === speechSessionRef.current) {
          setVoiceStatus("Reply is ready in the advisor chat.");
        }
      };
      window.speechSynthesis.speak(utterance);
    });
  }

  function toggleListening() {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }

    if (!window.isSecureContext) {
      setVoiceStatus("Voice chat needs a secure HTTPS connection.");
      return;
    }

    const speechWindow = window as SpeechWindow;
    const RecognitionApi = speechWindow.SpeechRecognition ??
      speechWindow.webkitSpeechRecognition;
    if (!RecognitionApi) {
      setVoiceStatus("Voice input isn't supported in this browser. You can still type to the advisor.");
      return;
    }

    cancelSpeech();
    const recognition = new RecognitionApi();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = true;
    recognitionErrorRef.current = false;
    sentRecognitionRef.current = false;
    transcriptRef.current = "";
    recognition.onresult = (event) => {
      const recognizedParts: string[] = [];
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        const transcript = result?.[0]?.transcript?.trim();
        if (transcript) recognizedParts.push(transcript);
      }
      transcriptRef.current = recognizedParts.join(" ").trim();
      if (!transcriptRef.current) return;

      setVoiceStatus("Listening. Take your time; I’ll wait for a pause.");
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = setTimeout(() => recognition.stop(), 2400);
    };
    recognition.onerror = (event) => {
      recognitionErrorRef.current = true;
      setListening(false);
      setVoiceStatus(
        event.error === "not-allowed" || event.error === "service-not-allowed"
          ? "Allow microphone access in your browser settings, then try again."
          : event.error === "no-speech"
          ? "I didn't hear anything. Tap the mic to try again."
          : "I couldn't hear that clearly. Please try again."
      );
    };
    recognition.onend = () => {
      setListening(false);
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
      recognitionRef.current = null;
      if (sentRecognitionRef.current) return;
      sentRecognitionRef.current = true;
      const question = transcriptRef.current.trim();
      transcriptRef.current = "";
      if (!question) {
        if (!recognitionErrorRef.current) {
          setVoiceStatus("Tap the mic and speak when you're ready.");
        }
        recognitionErrorRef.current = false;
        return;
      }

      setVoiceStatus("Thinking about the current chart…");
      void onSendRef.current(question)
        .then((reply) => {
          if (!reply) {
            setVoiceStatus("The advisor couldn't respond. Try again in a moment.");
            return;
          }
          setLastReply(reply);
          setVoiceStatus("Advisor replied.");
          speakReply(reply);
        })
        .catch(() => {
          setVoiceStatus("The advisor couldn't respond. Try again in a moment.");
        });
    };
    recognitionRef.current = recognition;

    try {
      recognition.start();
      setListening(true);
      setVoiceStatus("Listening. Speak naturally; tap Stop when you’re done.");
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setVoiceStatus("Microphone couldn't start. Check browser permissions and try again.");
    }
  }

  return (
    <div className="advisor-voice-control">
      <button
        type="button"
        className={`advisor-voice-button${listening ? " listening" : ""}`}
        onClick={() => {
          if (listening) setVoiceStatus("Finishing your question…");
          toggleListening();
        }}
        disabled={disabled && !listening}
        aria-pressed={listening}
        title={listening ? "Stop listening" : "Talk to your market advisor"}
      >
        {listening ? <MicOff size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
        {listening ? "Stop" : "Talk"}
      </button>
      <button
        type="button"
        className="advisor-voice-volume"
        onClick={() => speakReply(lastReply)}
        disabled={!lastReply || !speakingEnabled}
        aria-label="Replay the advisor’s last reply"
        title="Replay the advisor’s last reply"
      >
        <Play size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="advisor-voice-volume"
        onClick={() => setSpeakingEnabled((enabled) => !enabled)}
        aria-pressed={speakingEnabled}
        title={speakingEnabled ? "Mute spoken replies" : "Speak advisor replies"}
      >
        {speakingEnabled
          ? <Volume2 size={15} aria-hidden="true" />
          : <VolumeX size={15} aria-hidden="true" />}
      </button>
      <span className="advisor-voice-status" aria-live="polite">
        {voiceStatus}
      </span>
      <style jsx>{`
        .advisor-voice-control { display:flex; align-items:center; gap:6px; min-width:0; }
        .advisor-voice-button,.advisor-voice-volume { display:inline-flex; align-items:center; justify-content:center; gap:5px; border:1px solid #2b4359; border-radius:7px; background:#122133; color:#d5e4f3; min-height:34px; padding:7px 9px; font-size:10px; font-weight:700; }
        .advisor-voice-button.listening { border-color:#4ac6a0; background:#153b37; color:#8bf0d1; }
        .advisor-voice-button:disabled { opacity:.55; cursor:not-allowed; }
        .advisor-voice-volume:disabled { opacity:.4; cursor:not-allowed; }
        .advisor-voice-status { max-width:190px; color:#a0b2c8; font-size:9px; line-height:1.35; }
        @media(max-width:650px) {
          .advisor-voice-status { max-width:118px; }
        }
      `}</style>
    </div>
  );
}
