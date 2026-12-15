import { useState } from "react";
import type { Link } from "../api";

interface Props {
  links: Link[] | null;
  selected: string | null;
  onSelect: (code: string) => void;
  onDelete: (code: string) => void;
  onRefresh: () => void;
  readOnly?: boolean;
}

export default function LinkList({ links, selected, onSelect, onDelete, onRefresh, readOnly = false }: Props) {
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (link: Link) => {
    await navigator.clipboard.writeText(link.shortUrl);
    setCopied(link.code);
    setTimeout(() => setCopied((c) => (c === link.code ? null : c)), 1500);
  };

  return (
    <div className="card list">
      <div className="list-head">
        <h2>{readOnly ? "Demo links" : "Your links"}</h2>
        <button className="ghost small" onClick={onRefresh}>
          Refresh
        </button>
      </div>

      {links === null && <p className="muted">Loading…</p>}
      {links?.length === 0 && (
        <p className="muted">{readOnly ? "No demo links set up yet." : "No links yet. Snip your first one above."}</p>
      )}

      <ul>
        {links?.map((link) => (
          <li key={link.code} className={link.code === selected ? "active" : ""}>
            <button className="link-main" onClick={() => onSelect(link.code)}>
              <span className="code">/{link.code}</span>
              <span className="dest">{link.url.replace(/^https?:\/\//, "")}</span>
            </button>
            <span className="clicks" title="Total clicks">
              {link.clicks.toLocaleString()}
            </span>
            <div className="actions">
              <button className="ghost small" onClick={() => copy(link)}>
                {copied === link.code ? "Copied" : "Copy"}
              </button>
              {!readOnly && (
<button className="ghost small danger" onClick={() => onDelete(link.code)} aria-label={`Delete ${link.code}`}>
                Delete
              </button>
)}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
