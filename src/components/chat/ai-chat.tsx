'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  Bot,
  Mic,
  X,
  Send,
  Square,
  Loader2,
  Volume2,
  VolumeX,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';

type ChatAction = {
  toolCallId: string;
  toolName: string;
  success: boolean;
  summary: string;
};

type Message = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions?: ChatAction[];
};

const QUICK_PROMPTS = [
  'Crea attività giornaliera "Allenamento" alle 18:00',
  'Aggiungi scadenza "Pagare bolletta" per domani',
  'Quali attività sono scadute?',
];

export function AiChat({ userName }: { userName: string }) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<any>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const sendMessageRef = useRef<(text: string) => void>(() => {});

  const speak = (text: string) => {
    if (!voiceEnabled) return;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'it-IT';
      const voices = window.speechSynthesis.getVoices();
      const italianVoice = voices.find((v) => v.lang.startsWith('it'));
      if (italianVoice) {
        utterance.voice = italianVoice;
      }
      window.speechSynthesis.speak(utterance);
    }
  };

  const sendMessage = async (inputStr: string) => {
    const trimmed = inputStr.trim();
    if (!trimmed || isLoading) return;

    const newMsg: Message = { id: Date.now().toString(), role: 'user', content: trimmed };
    const newMessages = [...messages, newMsg];
    setMessages(newMessages);
    setIsLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: newMessages.map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data.error || `Errore del server (${res.status})`);
      }

      const actions: ChatAction[] = Array.isArray(data.actions)
        ? data.actions
        : Array.isArray(data.toolCalls)
        ? data.toolCalls.map((tc: any) => ({
            toolCallId: tc.toolCallId || tc.id,
            toolName: tc.toolName || tc.function?.name || 'tool',
            success: true,
            summary: `Azione eseguita: ${tc.toolName || 'tool'}`,
          }))
        : [];

      const responseText = data.text || 'Operazione completata.';

      const assistantMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: responseText,
        actions,
      };

      setMessages((prev) => [...prev, assistantMsg]);

      if (data.mutated) {
        router.refresh();
      }

      speak(responseText);
    } catch (err: any) {
      setError(err?.message || 'Impossibile contattare Kairon AI.');
    } finally {
      setIsLoading(false);
    }
  };

  sendMessageRef.current = sendMessage;

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!input.trim() || isLoading) return;
    const currentInput = input;
    setInput('');
    sendMessage(currentInput);
  };

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)
    ) {
      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = 'it-IT';

      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        setIsListening(false);
        sendMessageRef.current(transcript);
      };

      recognition.onerror = (event: any) => {
        console.error('Speech recognition error', event.error);
        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
    }

    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const toggleListening = () => {
    if (!recognitionRef.current) {
      setError('Il riconoscimento vocale non è supportato su questo browser.');
      return;
    }
    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setError(null);
      recognitionRef.current.start();
      setIsListening(true);
    }
  };

  const resetChat = () => {
    setMessages([]);
    setError(null);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  };

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="fixed bottom-6 right-6 z-40 group flex items-center gap-3 p-1.5 pr-4 rounded-full bg-gradient-to-r from-indigo-600 via-violet-600 to-purple-600 text-white shadow-2xl shadow-indigo-600/40 hover:scale-105 active:scale-95 transition-all cursor-pointer"
        aria-label="Apri Kairon AI"
      >
        <div className="w-10 h-10 rounded-full bg-white/15 backdrop-blur flex items-center justify-center ai-orb-glow">
          <Bot size={22} />
        </div>
        <div className="text-left hidden sm:block">
          <p className="text-xs font-extrabold leading-none">Kairon AI</p>
          <p className="text-xs text-indigo-200 leading-tight mt-0.5">Assistente Vocale</p>
        </div>
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-end p-0 sm:p-6 bg-black/60 backdrop-blur-sm">
          <div className="glass-elevated w-full sm:w-[440px] h-[85vh] sm:h-[600px] flex flex-col rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden border border-indigo-500/30">
            {/* Header */}
            <div
              className="p-4 bg-gradient-to-r from-indigo-600/25 to-purple-600/25 border-b flex justify-between items-center"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-3">
                <div className="bg-indigo-600 p-2 rounded-xl shadow">
                  <Bot size={20} className="text-white" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm sm:text-base" style={{ color: 'var(--text-primary)' }}>
                    Kairon AI Copilot
                  </h3>
                  <p className="text-emerald-400 text-xs flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Connesso al tuo DB
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const next = !voiceEnabled;
                    setVoiceEnabled(next);
                    if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                      window.speechSynthesis.cancel();
                    }
                  }}
                  title={voiceEnabled ? 'Disattiva lettura vocale' : 'Attiva lettura vocale'}
                  className="p-1.5 rounded-xl hover:bg-slate-500/20 transition-colors cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {voiceEnabled ? <Volume2 size={18} /> : <VolumeX size={18} />}
                </button>

                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={resetChat}
                    title="Nuova conversazione"
                    className="p-1.5 rounded-xl hover:bg-slate-500/20 transition-colors cursor-pointer"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <RotateCcw size={17} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                      window.speechSynthesis.cancel();
                    }
                  }}
                  className="p-1.5 rounded-xl hover:bg-slate-500/20 transition-colors cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            {/* Messages */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {messages.length === 0 && (
                <div className="text-center mt-6 px-3 space-y-4" style={{ color: 'var(--text-secondary)' }}>
                  <Bot size={44} className="mx-auto opacity-30 text-indigo-400" />
                  <p className="text-sm font-medium">
                    Ciao {userName}, chiedimi a voce o via testo di creare, modificare o controllare le tue attività!
                  </p>
                  <div className="flex flex-col gap-2 pt-2">
                    {QUICK_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => sendMessage(prompt)}
                        className="text-xs px-3 py-2 rounded-xl glass-surface hover:border-indigo-500/40 text-left transition-all cursor-pointer"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        ✨ {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl p-3 text-sm whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-gradient-to-r from-indigo-600 to-purple-600 text-white rounded-tr-sm shadow-md'
                        : 'glass-surface rounded-tl-sm'
                    }`}
                  >
                    <div>{m.content}</div>
                    {m.actions && m.actions.length > 0 && (
                      <div className="mt-2.5 space-y-1.5">
                        {m.actions.map((action, i) => (
                          <div
                            key={action.toolCallId || i}
                            className={`text-xs px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 ${
                              action.success
                                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                                : 'bg-rose-500/10 border-rose-500/25 text-rose-400'
                            }`}
                          >
                            {action.success ? (
                              <CheckCircle2 size={13} className="shrink-0" />
                            ) : (
                              <AlertCircle size={13} className="shrink-0" />
                            )}
                            <span>{action.summary}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {error && (
                <div className="text-center text-rose-400 text-xs mt-2 bg-rose-500/15 border border-rose-500/30 p-2.5 rounded-xl">
                  {error}
                </div>
              )}

              {isLoading && (
                <div className="flex justify-start">
                  <div
                    className="glass-surface rounded-2xl rounded-tl-sm p-3 flex gap-2 items-center text-xs"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <Loader2 size={16} className="animate-spin text-indigo-400" /> Kairon sta elaborando...
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Input */}
            <div className="p-3.5 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <form onSubmit={handleSubmit} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleListening}
                  className={`p-3 rounded-xl flex-shrink-0 transition-colors cursor-pointer ${
                    isListening
                      ? 'bg-rose-500/20 text-rose-400 animate-pulse border border-rose-500/30'
                      : 'glass-surface hover:bg-indigo-500/20 text-indigo-400'
                  }`}
                  disabled={isLoading}
                  aria-label={isListening ? 'Ferma ascolto' : 'Attiva microfono'}
                >
                  {isListening ? <Square size={18} /> : <Mic size={18} />}
                </button>

                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={isListening ? '🎙️ In ascolto...' : 'Scrivi o parla a Kairon AI...'}
                  className="flex-1 kairon-input rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  disabled={isListening || isLoading}
                />

                <button
                  type="submit"
                  disabled={isLoading || !input.trim()}
                  className="p-3 bg-gradient-to-r from-indigo-600 to-purple-600 text-white rounded-xl flex-shrink-0 hover:from-indigo-500 hover:to-purple-500 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-md shadow-indigo-500/25 cursor-pointer"
                  aria-label="Invia messaggio"
                >
                  <Send size={18} />
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
