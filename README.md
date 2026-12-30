# Anish's studio

A dark, responsive virtual try-on interface with mode-aware image slots, pose and
output controls, and a Gemini image-generation adapter.

## Run

1. Use Node.js 20.6 or newer.
2. For a local preview, double-click `Open Studio.cmd` on Windows or run
   `npm run dev`. Either option opens the browser when the app is ready.
   Keep the terminal open while using the app. Press `Ctrl+C` to stop it.
   This development mode creates a local-only account and permits key entry
   over loopback HTTP; never expose it beyond your own computer.
3. On the first signed-out visit in your browser, the studio asks for your
   Gemini key. Paste it and click **Sign in & save key**. The studio saves
   the key after signing you in. Open **Manage API key** to add, replace,
   or remove your key later.

If port 3000 is busy, stop the previous preview with `Ctrl+C` in its terminal.
To use port 3001 instead, run `$env:PORT = '3001'` and then `npm run dev` in
PowerShell. Open `http://localhost:3001`.

Image generation uses Gemini's Interactions API and defaults to the Nano Banana
2.1 model ID, `gemini-nano-banana-2.1`. The default model for adult-appearance
screening is `gemini-3.8-flash`. The server operator can override them using
`GEMINI_IMAGE_MODEL` and `GEMINI_SAFETY_MODEL` in the host's runtime settings.

Uploads accept image formats the browser can decode and convert them to PNG or
WebP before sending them to Gemini. Each source image must be 10 MB or smaller.
Custom directions have no app-imposed character cap; Gemini's context and request
size limits still apply.

## Deploy on Render with Google sign-in

1. In Google Cloud Console, configure Google Auth Platform and create an OAuth
   client of type **Web application**. Add your public studio URL followed by
   `/api/auth/google/callback` to **Authorized redirect URIs**. For example,
   use `https://your-studio.onrender.com/api/auth/google/callback`. If your
   Google project restricts access in testing, allow the account you will use.
2. In the Render service, set the build command to `npm ci` and the start
   command to `npm start`. In **Environment**, add these variables.

   | Variable | Value |
   | --- | --- |
   | `GOOGLE_CLIENT_ID` | OAuth web client ID from Google |
   | `GOOGLE_CLIENT_SECRET` | OAuth web client secret from Google |
   | `GOOGLE_SESSION_SECRET` | Random, base64-encoded 32-byte secret for studio sessions |
   | `KEY_ENCRYPTION_SECRET` | Separate random, base64-encoded 32-byte key for saved Gemini keys. Keep the existing value if it is already configured. |
   | `TRUST_PROXY_HTTPS` | `1` to use the HTTPS scheme forwarded by Render |
   | `STUDIO_ORIGIN` | Set only to use a different public HTTPS origin, such as a custom domain. The default is Render's `RENDER_EXTERNAL_URL`. Match the origin in the Google redirect URI. |

   Generate each new random secret separately in your terminal and paste it
   directly into Render.

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

3. Deploy the updated source from the branch linked to Render. Open the public
   studio URL, click **Sign in with Google**, then add your Gemini API key.
4. To keep saved Gemini keys across Render restarts, attach a persistent disk
   at `/var/data` and set `ACCOUNT_STORE_PATH=/var/data/accounts.json`. Render's
   default filesystem is ephemeral. Keep the encryption key backed up.

Google sign-in uses a separate account namespace from the trusted proxy and
local preview. If switching from either mode, each user adds their Gemini key
to their Google-backed account once.

## Trusted login proxy integration

For deployment with an existing login proxy, set `AUTH_HMAC_SECRET` and `KEY_ENCRYPTION_SECRET` in your
hosting service's server-side settings, connect the login proxy, and run
`npm start`. `KEY_ENCRYPTION_SECRET` is a random, base64-encoded 32-byte key.
Generate it with
`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`.

The `npm run dev` script enables one local-only development account for
requests from the same computer. It is not production authentication. For
deployment, connect the existing login through a trusted reverse proxy/auth
middleware that sets:

- `x-authenticated-user`: the authenticated account's stable subject ID.
- `x-auth-signature`: base64url HMAC-SHA256 of that exact subject, keyed with
  `AUTH_HMAC_SECRET`.

The proxy must remove client-supplied values for both headers before adding its
own. Do not expose this service directly to the internet without that trusted
authentication layer. The server verifies the signature and never accepts an
account ID from request JSON.

## Security and operations

- Deploy behind HTTPS. User API keys are accepted only on HTTPS in production.
  The local development mode permits loopback-only HTTP. If TLS terminates at a trusted
  reverse proxy, set `TRUST_PROXY_HTTPS=1`; the proxy must strip and set
  `x-forwarded-proto` itself and the app server must not be directly exposed.
- User Gemini keys are verified against the configured model and stored
  AES-256-GCM encrypted in the
  account store. Local development creates a separate encryption-key file.
  In production, the encryption secret must be
  backed up securely; losing it makes stored keys unrecoverable. The delete-key
  action removes the encrypted key.
- Model screening and image generation use the signed-in user's saved key.
- The app uses the provider's default safety settings and automatically screens
  for clearly adult appearance, rejecting uncertain results. Age screening
  cannot prove age or photo permission; only upload images you have permission
  to use.
- The default account store is a local JSON file intended for a single server
  instance. Use a shared transactional database before running multiple server
  instances.
