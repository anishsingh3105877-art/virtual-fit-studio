import * as oauth from "openid-client";
import { EncryptJWT, jwtDecrypt } from "jose";

const FLOW_COOKIE = "__Host-studio_github_flow";
const SESSION_COOKIE = "__Host-studio_github_session";
const FLOW_SECONDS = 600;
const SESSION_SECONDS = 8 * 60 * 60;
const LOGIN_PATH = "/api/auth/github";
const CALLBACK_PATH = "/api/auth/github/callback";

function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
}

function redirect(res, destination) {
  res.writeHead(303, { location: destination, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  res.end();
}

export function configureGitHubAuth(env, request = fetch) {
  if (!env.GITHUB_CLIENT_ID && !env.GITHUB_CLIENT_SECRET) return null;

  const key = Buffer.from(env.GITHUB_SESSION_SECRET || "", "base64");
  const encryptionKey = Buffer.from(env.KEY_ENCRYPTION_SECRET || "", "base64");
  const configuredUrl = env.STUDIO_ORIGIN || env.RENDER_EXTERNAL_URL || "";
  const origin = URL.canParse(configuredUrl) ? new URL(configuredUrl) : null;
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || key.length !== 32 || encryptionKey.length !== 32 ||
      origin?.protocol !== "https:" || origin.href !== `${origin.origin}/`) {
    return { error: "GitHub sign-in setup is incomplete. Check GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_SESSION_SECRET, KEY_ENCRYPTION_SECRET and the studio HTTPS URL." };
  }

  const callback = new URL(CALLBACK_PATH, origin);
  const config = new oauth.Configuration({
    issuer: "https://github.com",
    authorization_endpoint: "https://github.com/login/oauth/authorize",
    token_endpoint: "https://github.com/login/oauth/access_token"
  }, env.GITHUB_CLIENT_ID, {}, oauth.ClientSecretPost(env.GITHUB_CLIENT_SECRET));
  config[oauth.customFetch] = request;

  async function seal(name, claims, lifetime) {
    return new EncryptJWT(claims)
      .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
      .setAudience(name)
      .setExpirationTime(Math.floor(Date.now() / 1000) + lifetime)
      .encrypt(key);
  }

  async function unseal(req, name) {
    const prefix = `${name}=`;
    const token = req.headers.cookie?.split(/;\s*/).find((entry) => entry.startsWith(prefix))?.slice(prefix.length);
    if (!token) return null;
    try {
      const { payload } = await jwtDecrypt(token, key, {
        audience: name,
        keyManagementAlgorithms: ["dir"],
        contentEncryptionAlgorithms: ["A256GCM"],
        requiredClaims: ["exp"]
      });
      return payload;
    } catch {
      return null;
    }
  }

  return {
    origin: origin.origin,
    async subject(req) {
      const session = await unseal(req, SESSION_COOKIE);
      return typeof session?.sub === "string" ? `github:${session.sub}` : null;
    },
    signOut(res) {
      res.setHeader("set-cookie", [cookie(SESSION_COOKIE, "", 0), cookie(FLOW_COOKIE, "", 0)]);
    },
    async handleRedirect(req, res, url) {
      if (req.method !== "GET" || ![LOGIN_PATH, CALLBACK_PATH].includes(url.pathname)) return false;
      try {
        if (url.pathname === LOGIN_PATH) {
          if (req.headers.host !== origin.host) {
            redirect(res, new URL(LOGIN_PATH, origin).href);
            return true;
          }
          const verifier = oauth.randomPKCECodeVerifier();
          const flow = { verifier, state: oauth.randomState() };
          const destination = oauth.buildAuthorizationUrl(config, {
            redirect_uri: callback.href,
            code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
            code_challenge_method: "S256",
            state: flow.state
          });
          res.setHeader("set-cookie", cookie(FLOW_COOKIE, await seal(FLOW_COOKIE, flow, FLOW_SECONDS), FLOW_SECONDS));
          redirect(res, destination.href);
          return true;
        }

        res.setHeader("set-cookie", cookie(FLOW_COOKIE, "", 0));
        const flow = await unseal(req, FLOW_COOKIE);
        if (!flow || req.headers.host !== origin.host) throw new Error("Missing login flow");
        const responseUrl = new URL(callback);
        responseUrl.search = url.search;
        const tokens = await oauth.authorizationCodeGrant(config, responseUrl, {
          pkceCodeVerifier: flow.verifier,
          expectedState: flow.state
        });
        const profile = await request("https://api.github.com/user", {
          headers: { authorization: `Bearer ${tokens.access_token}`, accept: "application/vnd.github+json" },
          redirect: "error",
          signal: AbortSignal.timeout(5_000)
        });
        if (!profile.ok) throw new Error("GitHub account lookup failed");
        const { id } = await profile.json();
        if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Missing GitHub account ID");
        const session = await seal(SESSION_COOKIE, { sub: String(id) }, SESSION_SECONDS);
        res.setHeader("set-cookie", [cookie(FLOW_COOKIE, "", 0), cookie(SESSION_COOKIE, session, SESSION_SECONDS)]);
        redirect(res, "/");
      } catch {
        redirect(res, "/?signin=failed");
      }
      return true;
    }
  };
}
