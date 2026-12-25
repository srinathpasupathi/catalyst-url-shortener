import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { isSignedIn, localUsers, signIn, signOut } from './auth.js';
import Links from './Links.jsx';
import { Notice, useAction } from './ui.jsx';

export default function App() {
  const [state, setState] = useState({ status: 'loading' });

  const load = useCallback(async () => {
    try {
      if (!await isSignedIn()) return setState({ status: 'signed-out' });
      const { user } = await api('GET', '/me');
      setState({ status: 'ready', user });
    } catch (err) {
      setState(err.status === 401 ? { status: 'signed-out' } : { status: 'failed', message: err.message });
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (state.status === 'loading') return <main className="center"><p role="status">Loading</p></main>;
  if (state.status === 'failed') {
    return (
      <main className="center">
        <Notice error={state.message} />
        <button onClick={load}>Try again</button>
      </main>
    );
  }
  if (state.status === 'signed-out') return <SignIn />;
  return (
    <>
      <header>
        <strong>Short links</strong>
        <span className="who">{state.user.email}</span>
        <button className="quiet" onClick={() => signOut()}>Sign out</button>
      </header>
      <main><Links /></main>
    </>
  );
}

function SignIn() {
  const { run, busy, error } = useAction();
  return (
    <main className="center">
      <h1>Short links</h1>
      <p>Sign in to make and manage your links.</p>
      <Notice error={error} />
      {localUsers.length
        ? localUsers.map((name) => <button key={name} onClick={() => signIn(name)}>Continue as {name}</button>)
        : <button disabled={busy} onClick={() => run(() => signIn())}>Sign in</button>}
    </main>
  );
}
