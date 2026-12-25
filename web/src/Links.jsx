import { useCallback, useState } from 'react';
import { api, shortUrl } from './api.js';
import { Notice, useAction, useLoad } from './ui.jsx';

// The date field has no time zone. It means the time on this device.
const toIso = (local) => (local ? new Date(local).toISOString() : null);
const showDate = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export default function Links() {
  const [page, setPage] = useState(1);
  const { data, error, refresh } = useLoad(useCallback(() => api('GET', `/links?page=${page}`), [page]));
  const action = useAction();
  const [message, setMessage] = useState('');

  function create(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const { url, alias, expires } = form.elements;
    setMessage('');
    action.run(async () => {
      const link = await api('POST', '/links', {
        url: url.value, ...(alias.value && { alias: alias.value }), ...(expires.value && { expires_at: toIso(expires.value) })
      });
      form.reset();
      setMessage(`Created ${shortUrl(link.alias)}`);
      if (page === 1) await refresh();
      else setPage(1);
    });
  }
  const act = (work) => {
    setMessage('');
    action.run(async () => { await work(); await refresh(); });
  };
  const toggle = (link) => act(() => api('PATCH', `/links/${link.id}`, { status: link.status === 'active' ? 'disabled' : 'active' }));
  const remove = (link) => window.confirm(`Delete "${link.alias}"? The alias can't be used again.`)
    && act(() => api('DELETE', `/links/${link.id}`));
  const copy = (link) => action.run(async () => {
    await navigator.clipboard.writeText(shortUrl(link.alias));
    setMessage(`Copied ${shortUrl(link.alias)}`);
  });

  return (
    <>
      <h1>Your links</h1>
      <form className="card" onSubmit={create}>
        <label>Long address<input name="url" type="url" required maxLength={2048} placeholder="https://example.com/a/long/page" autoComplete="off" /></label>
        <div className="row fields">
          <label className="grow">Alias (optional)<input name="alias" minLength={3} maxLength={32} autoCapitalize="none" autoComplete="off" spellCheck={false} /></label>
          <label className="grow">Expires (optional)<input name="expires" type="datetime-local" /></label>
        </div>
        <button disabled={action.busy}>Shorten</button>
      </form>
      <Notice error={action.error || error}>{message}</Notice>
      {!data && !error && <p role="status">Loading</p>}
      {data?.links.length === 0 && <p className="empty">No links here yet.</p>}
      <ul className="list">
        {data?.links.map((link) => (
          <li key={link.id}>
            <div className="grow">
              <a href={shortUrl(link.alias)} target="_blank" rel="noreferrer">{link.alias}</a>
              <p>{link.url}</p>
              {link.status === 'disabled' && <p>Switched off</p>}
              {link.expires_at && <p>{link.expired ? 'Expired' : 'Expires'} {showDate(link.expires_at)}</p>}
            </div>
            <span className="clicks">{link.clicks} {link.clicks === 1 ? 'click' : 'clicks'}</span>
            <div className="row">
              <button className="quiet" disabled={action.busy} aria-label={`Copy ${link.alias}`} onClick={() => copy(link)}>Copy</button>
              <button className="quiet" disabled={action.busy} aria-label={`Switch ${link.alias} ${link.status === 'active' ? 'off' : 'on'}`} onClick={() => toggle(link)}>
                {link.status === 'active' ? 'Switch off' : 'Switch on'}
              </button>
              <button className="quiet" disabled={action.busy} aria-label={`Delete ${link.alias}`} onClick={() => remove(link)}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
      {data && (
        <div className="row">
          {(page > 1 || data.has_more) && (
            <>
              <button className="quiet" disabled={page === 1} onClick={() => setPage(page - 1)}>Newer</button>
              <span>Page {page}</span>
              <button className="quiet" disabled={!data.has_more} onClick={() => setPage(page + 1)}>Older</button>
            </>
          )}
          <button className="quiet" disabled={action.busy} onClick={() => act(async () => {})}>Refresh</button>
        </div>
      )}
    </>
  );
}
