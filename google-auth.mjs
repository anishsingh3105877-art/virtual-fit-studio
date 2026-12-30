import * as oidc from "openid-client";
import { EncryptJWT, jwtDecrypt } from "jose";

const FLOW_COOKIE = "__Host-studio_google_flow";
const SESSION_COOKIE = "__Host-studio_google_session";
const FLOW_SECONDS = 600;
const SESSION_SECONDS = 8 * 60 * 60;
const LOGIN_PATH = "/api/auth/google";
const CALLBACK_PATH = "/api/auth/google/callback";

function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
}

function redirect(res, destination) {
  res.writeHead(303, { location: destination, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  res.end();
}

export function configureGoogleAuth(env, discover = oidc.discovery) {
  if (!env.GOOGLE_CLIENT_ID && !env.GOOGLE_CLIENT_SECRET) return null;

  const key = Buffer.from(env.GOOGLE_SESSION_SECRET || "", "base64");
  const encryptionKey = Buffer.from(env.KEY_ENCRYPTION_SECRET || "", "base64");
  const configuredUrl = env.STUDIO_ORIGIN || env.RENDER_EXTERNAL_URL || "";
  const origin = URL.canParse(configuredUrl) ? new URL(configuredUrl) : null;
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || key.length !== 32 || encryptionKey.length !== 32 ||
      origin?.protocol !== "https:" || origin.href !== `${origin.origin}/`) {
    return { error: "Google sign-in setup is incomplete. Check GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_SESSION_SECRET, KEY_ENCRYPTION_SECRET and the studio HTTPS URL." };
  }

  const callback = new URL(CALLBACK_PATH, origin);
  let configPromise;

  function config() {
    configPromise ??= discover(new URL("https://accounts.google.com"), env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET,
      undefined, { execute: [oidc.enableNonRepudiationChecks] })
      .catch((error) => {
        configPromise = undefined;
        throw error;
      });
    return configPromise;
  }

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
      return typeof session?.sub === "string" ? `google:${session.sub}` : null;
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
          const verifier = oidc.randomPKCECodeVerifier();
          const flow = { verifier, state: oidc.randomState(), nonce: oidc.randomNonce() };
          const destination = oidc.buildAuthorizationUrl(await config(), {
            redirect_uri: callback.href,
            scope: "openid email",
            code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
            code_challenge_method: "S256",
            state: flow.state,
            nonce: flow.nonce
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
        const tokens = await oidc.authorizationCodeGrant(await config(), responseUrl, {
          pkceCodeVerifier: flow.verifier,
          expectedState: flow.state,
          expectedNonce: flow.nonce,
          idTokenExpected: true
        });
        const sub = tokens.claims()?.sub;
        if (typeof sub !== "string" || !sub) throw new Error("Missing account ID");
        const session = await seal(SESSION_COOKIE, { sub }, SESSION_SECONDS);
        res.setHeader("set-cookie", [cookie(FLOW_COOKIE, "", 0), cookie(SESSION_COOKIE, session, SESSION_SECONDS)]);
        redirect(res, "/");
      } catch {
        redirect(res, "/?signin=failed");
      }
      return true;
    }
  };
}
