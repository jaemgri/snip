import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "react-oidc-context";
import { createApi, type Link } from "./api";
import type { AppConfig } from "./config";
import CreateLinkForm from "./components/CreateLinkForm";
import LinkList from "./components/LinkList";
import Logo from "./components/Logo";

// Charts are the heaviest part of the bundle, so they load only when a link is opened.
const StatsPanel = lazy(() => import("./components/StatsPanel"));

export default function App({ config }: { config: AppConfig }) {
  const auth = useAuth();

  if (auth.isLoading) return <main className="center muted">Loading…</main>;
  if (auth.error) {
    return (
      <main className="center">
        <div className="card narrow">
          <h1>Sign-in problem</h1>
          <p className="muted">{auth.error.message}</p>
          <button onClick={() => auth.signinRedirect()}>Try again</button>
        </div>
      </main>
    );
  }
  if (!auth.isAuthenticated) return <Landing onSignIn={() => auth.signinRedirect()} />;

  const signOut = async () => {
    await auth.removeUser();
    // Cognito's hosted UI has its own session, so end that too.
    const params = new URLSearchParams({ client_id: config.clientId, logout_uri: `${window.location.origin}/` });
    window.location.href = `${config.cognitoDomain}/logout?${params}`;
  };

  return <Dashboard config={config} email={auth.user?.profile.email} signOut={signOut} />;
}

function Landing({ onSignIn }: { onSignIn: () => void }) {
  return (
    <main className="landing">
      <Logo size={40} />
      <h1>
        Short links.
        <br />
        <span className="accent">Real click data.</span>
      </h1>
      <p className="muted">
        A serverless link shortener on AWS. Redirects in milliseconds, every click analysed: devices, browsers,
        where people came from, and when.
      </p>
      <button className="big" onClick={onSignIn}>
        Sign in or create an account
      </button>
      <p className="stack-line">Lambda · DynamoDB · API Gateway · Firehose · S3 · Athena · Cognito · CloudFront</p>
    </main>
  );
}

function Dashboard({ config, email, signOut }: { config: AppConfig; email?: string; signOut: () => void }) {
  const auth = useAuth();
  const api = useMemo(() => createApi(config.apiUrl, () => auth.user?.access_token), [config.apiUrl, auth.user]);

  const [links, setLinks] = useState<Link[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setLinks(await api.listLinks());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      setLinks((prev) => prev ?? []);
    }
  }, [api]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const onCreated = (link: Link) => {
    setLinks((prev) => [link, ...(prev ?? [])]);
    setSelected(link.code);
  };

  const onDelete = async (code: string) => {
    if (!confirm(`Delete /${code}? The short link will stop working.`)) return;
    await api.deleteLink(code);
    setLinks((prev) => prev?.filter((l) => l.code !== code) ?? null);
    if (selected === code) setSelected(null);
  };

  const selectedLink = links?.find((l) => l.code === selected) ?? null;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Logo size={26} />
          <span>snip</span>
        </div>
        <div className="user">
          <span className="muted">{email}</span>
          <button className="ghost" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>

      <main className="grid">
        <section className="col">
          <CreateLinkForm api={api} onCreated={onCreated} />
          {error && <p className="error">{error}</p>}
          <LinkList links={links} selected={selected} onSelect={setSelected} onDelete={onDelete} onRefresh={refresh} />
        </section>
        <section className="col">
          {selectedLink ? (
            <Suspense fallback={<div className="card empty muted">Loading charts…</div>}>
              <StatsPanel key={selectedLink.code} api={api} link={selectedLink} />
            </Suspense>
          ) : (
            <div className="card empty">
              <p className="muted">Pick a link to see its clicks.</p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
