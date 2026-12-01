import { useState, type FormEvent } from "react";
import type { Api, Link } from "../api";

export default function CreateLinkForm({ api, onCreated }: { api: Api; onCreated: (link: Link) => void }) {
  const [url, setUrl] = useState("");
  const [alias, setAlias] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim()) {
      setError("Paste a URL first");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const link = await api.createLink(url.trim(), alias.trim());
      onCreated(link);
      setUrl("");
      setAlias("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card create" onSubmit={submit}>
      <label className="field">
        <span>Long URL</span>
        <input
          type="url"
          placeholder="https://example.com/a/very/long/link"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
          autoFocus
        />
      </label>
      <div className="row">
        <label className="field grow">
          <span>Custom alias (optional)</span>
          <input
            placeholder="my-link"
            value={alias}
            onChange={(e) => {
              setAlias(e.target.value);
              setError(null);
            }}
          />
        </label>
        <button type="submit" disabled={busy}>
          {busy ? "Snipping…" : "Snip it"}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}
