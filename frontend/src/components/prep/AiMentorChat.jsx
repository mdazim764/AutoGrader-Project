import { useState } from "react";
import { prepApi } from "../../api/services";

const QUICK_PROMPTS = [
  { label: "Syntax & STL", q: "Give me the exact syntax & STL tips needed for this problem." },
  { label: "Dry Run", q: "Do a step-by-step dry run of my current logic on edge cases." },
  { label: "Fix Error", q: "Explain why my code failed and how to fix it step-by-step." },
  { label: "Complexity", q: "Analyze time & space complexity and suggest an optimal approach." },
];

function renderInline(text) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={idx}
          className="rounded bg-gray-800 px-1.5 py-0.5 font-mono text-[11px] text-amber-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function FormattedMarkdown({ text }) {
  const [copiedIdx, setCopiedIdx] = useState(null);
  const segments = String(text || "").split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-xs leading-relaxed text-gray-200">
      {segments.map((seg, sIdx) => {
        if (seg.startsWith("```") && seg.endsWith("```")) {
          const inner = seg.slice(3, -3);
          const firstNl = inner.indexOf("\n");
          const lang = firstNl !== -1 ? inner.slice(0, firstNl).trim() : "code";
          const code = firstNl !== -1 ? inner.slice(firstNl + 1) : inner;

          return (
            <div key={sIdx} className="overflow-hidden rounded-lg border border-gray-700 bg-[#0d1117]">
              <div className="flex items-center justify-between border-b border-gray-800 bg-gray-900 px-2.5 py-1 text-[10px] text-gray-400">
                <span className="uppercase">{lang || "code"}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(code);
                    setCopiedIdx(sIdx);
                    setTimeout(() => setCopiedIdx(null), 1500);
                  }}
                  className="rounded border border-gray-700 px-2 py-0.5 text-gray-300 hover:bg-gray-800"
                >
                  {copiedIdx === sIdx ? "Copied!" : "Copy"}
                </button>
              </div>
              <pre className="overflow-x-auto p-2.5 font-mono text-[11px] text-emerald-200">
                <code>{code}</code>
              </pre>
            </div>
          );
        }

        const lines = seg.split("\n");
        return (
          <div key={sIdx} className="space-y-1.5">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return null;

              if (trimmed.startsWith("### ")) {
                return (
                  <h4 key={lIdx} className="pt-1 text-xs font-bold text-blue-300">
                    {renderInline(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith("## ")) {
                return (
                  <h3 key={lIdx} className="pt-1 text-sm font-bold text-blue-200">
                    {renderInline(trimmed.slice(3))}
                  </h3>
                );
              }
              if (trimmed.startsWith("# ")) {
                return (
                  <h2 key={lIdx} className="pt-1 text-sm font-extrabold text-white">
                    {renderInline(trimmed.slice(2))}
                  </h2>
                );
              }
              if (/^[-*•]\s+/.test(trimmed)) {
                return (
                  <div key={lIdx} className="flex gap-2 pl-1">
                    <span className="text-blue-400">•</span>
                    <span>{renderInline(trimmed.replace(/^[-*•]\s+/, ""))}</span>
                  </div>
                );
              }
              if (/^\d+\.\s+/.test(trimmed)) {
                const match = trimmed.match(/^(\d+\.)\s+(.*)$/);
                return (
                  <div key={lIdx} className="flex gap-2 pl-1">
                    <span className="font-semibold text-blue-400">{match[1]}</span>
                    <span>{renderInline(match[2])}</span>
                  </div>
                );
              }
              return <p key={lIdx}>{renderInline(trimmed)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
}

export default function AiMentorChat({
  mode = "sheet",
  slug,
  customTitle,
  customStatement,
  customUrl,
  language,
  code,
  lastError,
}) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);

  async function sendQuestion(text) {
    const q = (text ?? input).trim();
    if (!q || loading) return;

    const nextHistory = [...messages, { role: "user", content: q }];
    setMessages(nextHistory);
    setInput("");
    setLoading(true);

    try {
      const res = await prepApi.mentorChat({
        mode,
        slug,
        customTitle,
        customStatement,
        customUrl,
        language,
        code,
        lastError,
        history: nextHistory,
        question: q,
      });
      setMessages([
        ...nextHistory,
        {
          role: "assistant",
          content: res.content || "No response",
          meta: `${res.provider || "ai"} · ${res.latencyMs ?? 0}ms`,
        },
      ]);
    } catch (err) {
      setMessages([
        ...nextHistory,
        { role: "assistant", content: `Error: ${err?.response?.data?.error || err.message}` },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex h-full min-h-[380px] flex-col rounded-xl border border-gray-800 bg-gray-950">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 px-3 py-2">
        <span className="text-xs font-semibold text-blue-300">AI Mentor</span>
        <div className="flex flex-wrap gap-1">
          {QUICK_PROMPTS.map((qp) => (
            <button
              key={qp.label}
              type="button"
              onClick={() => sendQuestion(qp.q)}
              className="rounded border border-gray-700 bg-gray-900 px-2 py-0.5 text-[11px] text-gray-300 hover:border-blue-500 hover:text-white"
            >
              {qp.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 && (
          <p className="text-xs text-gray-500">
            Syntax, logic, dry run, ya edge cases ke baare me pooch — AI Mentor headings, bullets aur code blocks me guide karega.
          </p>
        )}
        {messages.map((m, idx) => (
          <div
            key={idx}
            className={`rounded-lg p-3 ${
              m.role === "user"
                ? "ml-6 border border-blue-500/30 bg-blue-600/15 text-xs text-blue-100"
                : "border border-gray-800 bg-gray-900"
            }`}
          >
            {m.role === "user" ? (
              <div className="whitespace-pre-wrap">{m.content}</div>
            ) : (
              <FormattedMarkdown text={m.content} />
            )}
            {m.meta && <div className="mt-2 text-[10px] text-gray-500">{m.meta}</div>}
          </div>
        ))}
        {loading && <div className="text-xs text-blue-400">Mentor thinking...</div>}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendQuestion();
        }}
        className="flex gap-2 border-t border-gray-800 p-2.5"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask syntax, logic, or dry run..."
          className="flex-1 rounded-lg border border-gray-700 bg-gray-900 px-3 py-1.5 text-xs text-gray-100 focus:border-blue-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading}
          className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
        >
          Ask
        </button>
      </form>
    </div>
  );
}