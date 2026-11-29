import { useRef, useState } from "react";
import { Check, Pencil, X } from "lucide-react";
import { versionNameCopy, versionNameError } from "../../lib/versionNameCopy";
import { api } from "../../api/client";
import type { GuiLanguage, PerformanceVersion } from "../../types";

export function VersionLabelEditor({ version, language, editing, disabled, edit, finish, onSaved }: {
  version: PerformanceVersion; language: GuiLanguage; editing: boolean; disabled: boolean;
  edit: () => void; finish: () => void; onSaved: (updated: PerformanceVersion) => void;
}) {
  const text = versionNameCopy[language];
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  function close() {
    const restoreFocus = input.current?.form?.contains(document.activeElement);
    finish();
    if (restoreFocus) requestAnimationFrame(() => pencil.current?.focus());
  }
  if (!editing) return <span className="version-name">
    <span className="version-label">{version.label}</span>
    <button ref={pencil} type="button" className="version-pencil" disabled={disabled || saving}
      aria-label={`${text.rename} · ${version.label}`} title={text.rename}
      onClick={() => { setDraft(version.label); setError(""); edit(); }}>
      <Pencil size={14} aria-hidden="true" />
    </button>
  </span>;
  return <form className="version-name-editor" onKeyDown={event => {
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation();
      if (!saving) close();
    }
  }} onSubmit={async event => {
    event.preventDefault();
    if (disabled || saving) return;
    setSaving(true);
    setError("");
    try {
      const updated = await api.renameVersion(version.performance_id, version.id, draft);
      onSaved(updated);
      close();
    } catch (cause) {
      setError(versionNameError(cause, language));
      requestAnimationFrame(() => input.current?.focus());
    } finally { setSaving(false); }
  }}>
    <input ref={input} autoFocus value={draft} aria-label={`${text.rename} · ${version.label}`}
      aria-invalid={!!error} aria-describedby={error ? `version-error-${version.id}` : undefined}
      readOnly={saving} onFocus={e => e.currentTarget.select()}
      onChange={e => { setDraft(e.target.value); setError(""); }} />
    <button type="submit" title={text.apply} aria-label={text.apply} disabled={disabled || saving}><Check size={16} aria-hidden="true" /></button>
    <button type="button" title={text.cancel} aria-label={text.cancel} disabled={saving} onClick={close}><X size={16} aria-hidden="true" /></button>
    {error && <span className="version-name-error" role="alert" id={`version-error-${version.id}`}>{error}</span>}
  </form>;
}
