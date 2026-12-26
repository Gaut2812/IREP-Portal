"use client";

import { useRef, useState } from "react";
import { Code2, Paperclip, Send, Smile, X } from "lucide-react";

function encode(file: File) {
  return new Promise<{ name: string; data: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => resolve({ name: file.name, data: String(reader.result).split(",")[1] });
    reader.readAsDataURL(file);
  });
}

interface Props {
  target?: { id: string; text: string; name: string };
  cancel: () => void;
  notify: (text: string) => void;
  send: (text: string, extras: object) => Promise<boolean>;
}

export function Composer({ target, cancel, notify, send }: Props) {
  const [text, update] = useState("");
  const [code, snippet] = useState("");
  const [showCode, toggle] = useState(false);
  const [file, attach] = useState<File>();
  const [emoji, show] = useState(false);
  const [busy, setBusy] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const retry = useRef<{ draft: string; id: string } | null>(null);

  async function submit() {
    const message = text.trim() || (file ? "Shared a file" : code.trim() ? "Code snippet" : "");
    if (!message || busy) return;
    setBusy(true);
    show(false);
    try {
      const extras = { reply_to_id: target?.id, code_snippet: code || undefined, attachment: file && await encode(file) };
      const draft = JSON.stringify([message, extras]);
      if (retry.current?.draft !== draft) retry.current = { draft, id: crypto.randomUUID() };
      if (await send(message, { ...extras, client_message_id: retry.current.id })) {
        retry.current = null;
        update(""); snippet(""); toggle(false); attach(undefined); cancel(); notify("");
      }
    } catch { notify("Unable to prepare this message. Please try again."); }
    finally { setBusy(false); requestAnimationFrame(() => input.current?.focus()); }
  }

  return <form className="max-h-[55%] shrink-0 overflow-y-auto border-t border-line bg-white p-2 sm:p-3" onSubmit={e => { e.preventDefault(); void submit(); }}>
    <fieldset disabled={busy} className="min-w-0 space-y-2">
      {target && <div className="flex items-center gap-2 rounded-tile border-l-2 border-brand bg-brand-soft p-2 text-xs">
        <span className="flex-1 truncate"><strong className="text-brand">{target.name}</strong> · {target.text}</span>
        <button type="button" aria-label="Cancel reply" onClick={cancel}><X size={16} /></button>
      </div>}
      {file && <div className="flex items-center gap-2 text-xs text-brand"><span className="truncate">{file.name}</span><button type="button" aria-label="Remove file" onClick={() => attach(undefined)}><X size={16} /></button></div>}
      {showCode && <textarea aria-label="Code snippet" className="block w-full resize-none rounded-tile border border-line bg-surface-2 p-2 font-mono text-xs" rows={3} value={code} maxLength={8000} onChange={e => snippet(e.target.value)} placeholder="Paste a code snippet" data-testid="code-input" />}
      {emoji && <div data-testid="emoji-panel" className="flex flex-wrap">
        {["🙂", "😄", "🤔", "👍", "❤️", "😂", "👏", "🙏", "🎉", "😊", "🙌", "🚀"].map(e => <button key={e} type="button" className="rounded-tile p-2 hover:bg-surface-2" data-testid={`emoji-${e}`} onClick={() => {
          const el = input.current!;
          const pos = el.selectionStart;
          const value = text.slice(0, pos) + e + text.slice(el.selectionEnd);
          if (value.length <= 4000) update(value);
          show(false);
          requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos + e.length, pos + e.length); });
        }}>{e}</button>)}
      </div>}
      <input ref={upload} type="file" className="hidden" aria-label="Upload file" accept=".pdf,.png,.jpeg,.jpg,.txt" onChange={e => {
        const value = e.target.files?.[0];
        e.target.value = "";
        if (!value) return;
        if (!value.size || value.size > 2097152 || !/\.(pdf|png|jpe?g|txt)$/i.test(value.name)) notify("Choose a non-empty PDF, PNG, JPEG or text file up to 2 MB.");
        else attach(value);
      }} />
      <div className="flex items-center gap-0.5 text-muted sm:gap-1 [&_button]:shrink-0 [&_button]:rounded-tile [&_button]:p-2 [&_button:not([type=submit]):hover]:bg-brand-soft">
        <button type="button" aria-label="Attach file" title="PDF, PNG, JPEG or text up to 2 MB" onClick={() => upload.current?.click()}><Paperclip size={17} /></button>
        <button type="button" aria-label="Emoji" data-testid="emoji-button" aria-expanded={emoji} onClick={() => show(!emoji)}><Smile size={17} /></button>
        <button type="button" aria-label="Code snippet" data-testid="toggle-code" aria-expanded={showCode} onClick={() => { toggle(!showCode); snippet(""); }}><Code2 size={18} /></button>
        <textarea rows={1} ref={input} aria-label="Message" data-testid="message-input" value={text} maxLength={4000} onChange={e => update(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
          placeholder="Type a message" className="mx-1 min-w-0 flex-1 resize-none rounded-tile border border-line bg-surface-2 p-2 text-sm text-ink focus:border-brand focus:outline-none" />
        <button type="submit" aria-label="Send message" data-testid="send" disabled={!text.trim() && !code.trim() && !file} className="flex items-center gap-2 bg-brand text-sm font-semibold text-white disabled:opacity-50"><Send size={18} /><span className="hidden sm:inline">Send</span></button>
      </div>
    </fieldset>
  </form>;
}
