import { useState } from 'react';
import { Button } from '../../components/ui/Button';

interface SourceRef {
  source: string;
  snippet: string;
}

interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  sources?: SourceRef[];
}

/**
 * Documentation-only RAG AI assistant widget.
 * Intentionally isolated from wallet state: receives no address, privateKey,
 * mnemonic, or password props.
 */
export function AiAssistant() {
  const [isOpen, setIsOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [isAsking, setIsAsking] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 0,
      role: 'assistant',
      text: 'Ask me about CryptoVault wallets, encryption, orders, EIP-712 signing, or Sepolia settlement. Never paste private keys or recovery phrases here.',
    },
  ]);

  const handleAsk = async () => {
    const trimmed = question.trim();
    if (!trimmed || isAsking) return;

    const userMsg: ChatMessage = {
      id: Date.now(),
      role: 'user',
      text: trimmed,
    };

    setMessages((prev) => [...prev, userMsg]);
    setQuestion('');
    setIsAsking(true);

    try {
      const response = await fetch('/rag/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: trimmed }),
      });

      const data = (await response.json()) as {
        answer?: string;
        sources?: SourceRef[];
        detail?: string;
      };

      if (!response.ok) {
        throw new Error(
          typeof data.detail === 'string'
            ? data.detail
            : `RAG assistant unavailable (HTTP ${response.status}).`
        );
      }

      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          text: data.answer ?? 'No answer returned.',
          sources: Array.isArray(data.sources) ? data.sources : [],
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          text:
            err instanceof Error
              ? err.message
              : 'Local RAG service is offline. Start rag/main.py with Ollama to enable documentation answers.',
        },
      ]);
    } finally {
      setIsAsking(false);
    }
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-full bg-cv-accent text-white text-sm font-semibold shadow-lg shadow-cv-accent/25 hover:bg-cv-accent/90 transition-all focus:outline-none focus:ring-2 focus:ring-cv-accent focus:ring-offset-2"
      >
        AI Help
      </button>
    );
  }

  return (
    <div className="fixed bottom-5 right-5 z-50 w-[92vw] max-w-sm bg-cv-surface border border-cv-border rounded-2xl shadow-2xl flex flex-col max-h-[70vh] overflow-hidden">
      <div className="px-4 py-3 border-b border-cv-border bg-cv-base flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-cv-text-primary">CryptoVault AI Assistant</h3>
          <p className="text-[11px] text-cv-text-muted">Local RAG · Docs only · No wallet access</p>
        </div>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          aria-label="Close AI Assistant"
          className="text-xs font-semibold text-cv-text-secondary hover:text-cv-text-primary px-2 py-1 rounded"
        >
          Close
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-cv-base/40">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`text-xs rounded-xl px-3 py-2 ${
              msg.role === 'user'
                ? 'bg-cv-accent text-white ml-8'
                : 'bg-cv-surface border border-cv-border text-cv-text-primary mr-6'
            }`}
          >
            <p className="whitespace-pre-wrap">{msg.text}</p>
            {msg.sources && msg.sources.length > 0 && (
              <div className="mt-2 pt-1.5 border-t border-cv-border flex flex-wrap gap-1">
                {Array.from(new Set(msg.sources.map((s) => s.source))).map((src) => (
                  <span
                    key={src}
                    className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cv-surface-light text-cv-text-secondary"
                  >
                    {src}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="p-3 border-t border-cv-border bg-cv-surface flex gap-2">
        <input
          type="text"
          value={question}
          disabled={isAsking}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isAsking) void handleAsk();
          }}
          placeholder="Ask about CryptoVault..."
          className="flex-1 bg-cv-base border border-cv-border rounded-lg px-3 py-1.5 text-xs text-cv-text-primary focus:outline-none focus:ring-2 focus:ring-cv-accent"
        />
        <Button
          onClick={() => void handleAsk()}
          variant="primary"
          disabled={isAsking || !question.trim()}
          className="!px-3 !py-1.5 !text-xs"
        >
          {isAsking ? '...' : 'Ask'}
        </Button>
      </div>
    </div>
  );
}
