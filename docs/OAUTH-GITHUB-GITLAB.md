# GitLab & GitHub OAuth / OIDC Setup

Kanbrix supports standards-compliant OpenID Connect (Authorization Code + PKCE) out of the box via `OIDC_*` environment variables.

## GitLab (Native OIDC)

GitLab.com and self-hosted GitLab expose standard OpenID Connect discovery at `/.well-known/openid-configuration`.

1. In GitLab, go to **User Settings -> Applications** (or **Group / Admin -> Applications**).
2. Create an application with:
   - **Name**: `Kanbrix`
   - **Redirect URI**: `https://your-kanbrix-domain/api/v1/auth/oidc/callback`
   - **Confidential**: Checked
   - **Scopes**: `openid`, `profile`, `email`
3. Configure Kanbrix's environment:

```env
OIDC_ISSUER=https://gitlab.com
OIDC_CLIENT_ID=<your-gitlab-application-id>
OIDC_CLIENT_SECRET=<your-gitlab-secret>
OIDC_REDIRECT_URI=https://your-kanbrix-domain/api/v1/auth/oidc/callback
OIDC_SCOPES=openid profile email
OIDC_PROVIDER_NAME=GitLab
OIDC_SINGLE_LOGOUT=false
```

For self-hosted GitLab, set `OIDC_ISSUER=https://gitlab.example.com`.

## GitHub (via Keycloak Identity Brokering)

GitHub uses OAuth 2.0 rather than OpenID Connect (`/.well-known/openid-configuration` and signed ID tokens). The cleanest way to enable **Continue with GitHub** without custom token handling is to broker GitHub through Kanbrix's included Keycloak stack ([docs/KEYCLOAK.md](KEYCLOAK.md)):

1. Create a GitHub OAuth App under **GitHub Settings -> Developer settings -> OAuth Apps**.
2. Set the Authorization callback URL to your Keycloak broker URL:
   `https://<keycloak-host>/realms/kanbrix/broker/github/endpoint`
3. In Keycloak Admin Console (**Identity Providers -> GitHub**), paste the GitHub Client ID and Client Secret.
4. Set `OIDC_PROVIDER_NAME=GitHub` (or `SSO`) in Kanbrix's `.env`.

Users can then sign in with their GitHub account and automatically receive Kanbrix sessions, 2FA, and workspace role sync.
