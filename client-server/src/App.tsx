import { FormEvent, useState } from 'react';

interface ShortLink {
  shortCode: string;
  shortUrl: string;
  originalUrl: string;
  clicks?: number;
}

const STORAGE_KEY = 'shortener_history';

function loadHistory(): ShortLink[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as ShortLink[]) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [url, setUrl] = useState('');
  const [customAlias, setCustomAlias] = useState('');
  const [expiresInDays, setExpiresInDays] = useState('');
  const [showOptions, setShowOptions] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latest, setLatest] = useState<ShortLink | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [history, setHistory] = useState<ShortLink[]>(loadHistory);

  function saveHistory(items: ShortLink[]) {
    setHistory(items);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 15)));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const payload: Record<string, unknown> = { url: url.trim() };
      if (customAlias.trim()) payload.customAlias = customAlias.trim();
      if (expiresInDays.trim()) payload.expiresInDays = Number(expiresInDays);

      const res = await fetch('/api/shorten', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        const msg =
          typeof data.error === 'string'
            ? data.error
            : data.error?.[0]?.message ?? 'Invalid URL';
        throw new Error(msg);
      }

      const item: ShortLink = {
        shortCode: data.shortCode,
        shortUrl: data.shortUrl,
        originalUrl: url.trim(),
        clicks: 0,
      };

      setLatest(item);
      saveHistory([item, ...history.filter((h) => h.shortCode !== item.shortCode)]);
      setUrl('');
      setCustomAlias('');
      setExpiresInDays('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }

  async function copy(text: string, code: string) {
    await navigator.clipboard.writeText(text);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 1500);
  }

  async function refreshClicks(code: string) {
    const res = await fetch(`/api/urls/${code}`);
    if (!res.ok) return;
    const data = await res.json();
    saveHistory(
      history.map((item) =>
        item.shortCode === code ? { ...item, clicks: data.clicks } : item
      )
    );
  }

  return (
    <main className="wrap">
      <header className="header">
        <div className="brand">
          <img className="logo" src="/favicon.svg" alt="Shortener logo" />
          <h1 className="title">Shortener</h1>
        </div>
        <span className="subtitle">100k-ready</span>
      </header>

      <form className="card" onSubmit={handleSubmit}>
        <div className="row">
          <input
            className="input"
            type="url"
            required
            placeholder="https://example.com/long-url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button className="btn" type="submit" disabled={loading}>
            {loading ? 'Shortening…' : 'Shorten'}
          </button>
        </div>

        <button
          type="button"
          className="toggle"
          onClick={() => setShowOptions((v) => !v)}
        >
          {showOptions ? '− Hide options' : '+ Alias & expiration'}
        </button>

        {showOptions && (
          <div className="options">
            <input
              className="input input-sm"
              type="text"
              placeholder="Custom alias (optional)"
              value={customAlias}
              onChange={(e) => setCustomAlias(e.target.value)}
            />
            <input
              className="input input-sm"
              type="number"
              min={1}
              max={365}
              placeholder="Days TTL"
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(e.target.value)}
            />
          </div>
        )}

        {error && <p className="error">{error}</p>}
      </form>

      {latest && (
        <div className="result">
          <a
            className="short-link"
            href={latest.shortUrl}
            target="_blank"
            rel="noreferrer"
          >
            {latest.shortUrl}
          </a>
          <div className="result-actions">
            <a
              className="btn-ghost"
              href={latest.shortUrl}
              target="_blank"
              rel="noreferrer"
            >
              Open
            </a>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => copy(latest.shortUrl, latest.shortCode)}
            >
              {copiedCode === latest.shortCode ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      {history.length > 0 && (
        <section className="history">
          <div className="history-head">
            <span className="history-label">Recent</span>
            <button
              type="button"
              className="toggle"
              onClick={() => saveHistory([])}
            >
              Clear
            </button>
          </div>

          <div className="list">
            {history.map((item) => (
              <div className="item" key={item.shortCode}>
                <div className="item-meta">
                  <a
                    className="item-short"
                    href={item.shortUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    /{item.shortCode}
                  </a>
                  <div className="item-orig">{item.originalUrl}</div>
                </div>

                <div className="item-actions">
                  <span className="clicks">{item.clicks ?? 0} clicks</span>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => refreshClicks(item.shortCode)}
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => copy(item.shortUrl, item.shortCode)}
                  >
                    {copiedCode === item.shortCode ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
