import { useRef } from "react";

export default function CodeEditorBox({
  value,
  onChange,
  onRun,
  language = "cpp",
  fontSize = 13,
  placeholder = "// Write your solution here...",
}) {
  const gutterRef = useRef(null);
  const textareaRef = useRef(null);

  const lineCount = Math.max(1, (value || "").split("\n").length);

  function handleScroll(e) {
    if (gutterRef.current) {
      gutterRef.current.scrollTop = e.target.scrollTop;
    }
  }

  function handleKeyDown(e) {
    // Ctrl+Enter or Cmd+Enter -> Run code
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      if (onRun) onRun();
      return;
    }

    // Tab -> insert 4 spaces
    if (e.key === "Tab") {
      e.preventDefault();
      const el = e.target;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = value.substring(0, start) + "    " + value.substring(end);
      onChange(next);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = textareaRef.current.selectionEnd = start + 4;
        }
      });
    }
  }

  return (
    <div className="flex flex-1 overflow-hidden rounded-lg border border-gray-800 bg-[#0d1117] font-mono">
      {/* Line numbers gutter */}
      <div
        ref={gutterRef}
        style={{ fontSize: `${fontSize}px`, lineHeight: "1.6" }}
        className="select-none overflow-hidden border-r border-gray-800 bg-[#0a0e14] px-3 py-3 text-right text-gray-500"
      >
        {Array.from({ length: lineCount }, (_, i) => (
          <div key={i + 1}>{i + 1}</div>
        ))}
      </div>

      {/* Main code textarea */}
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        placeholder={placeholder}
        data-lang={language}
        style={{ fontSize: `${fontSize}px`, lineHeight: "1.6", tabSize: 4 }}
        className="h-full w-full resize-none bg-transparent p-3 text-gray-100 outline-none placeholder:text-gray-600"
      />
    </div>
  );
}