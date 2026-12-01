import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "react-oidc-context";
import { WebStorageStateStore } from "oidc-client-ts";
import App from "./App";
import { loadConfig } from "./config";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);

loadConfig()
  .then((config) => {
    const redirectUri = `${window.location.origin}/`;
    root.render(
      <StrictMode>
        <AuthProvider
          authority={`https://cognito-idp.${config.region}.amazonaws.com/${config.userPoolId}`}
          client_id={config.clientId}
          redirect_uri={redirectUri}
          post_logout_redirect_uri={redirectUri}
          response_type="code" // authorization code flow with PKCE
          scope="openid email profile"
          userStore={new WebStorageStateStore({ store: window.localStorage })}
          // Remove ?code=...&state=... from the address bar after signing in.
          onSigninCallback={() => window.history.replaceState({}, document.title, window.location.pathname)}
        >
          <App config={config} />
        </AuthProvider>
      </StrictMode>,
    );
  })
  .catch(() => {
    root.render(
      <main className="center">
        <div className="card narrow">
          <h1>Missing config.json</h1>
          <p className="muted">
            Running locally? Copy it from your deployed dashboard:
            <br />
            <code>curl https://YOUR-DASHBOARD/config.json &gt; web/public/config.json</code>
          </p>
        </div>
      </main>,
    );
  });
