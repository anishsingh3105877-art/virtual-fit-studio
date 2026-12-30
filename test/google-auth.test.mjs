import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import * as oidc from "openid-client";
import { configureGoogleAuth } from "../google-auth.mjs";

const origin = "https://studio.example";
const issuer = "https://accounts.google.com";
const env = {
  GOOGLE_CLIENT_ID: "studio-client",
  GOOGLE_CLIENT_SECRET: "test-client-secret",
  GOOGLE_SESSION_SECRET: randomBytes(32).toString("base64"),
  KEY_ENCRYPTION_SECRET: randomBytes(32).toString("base64"),
  RENDER_EXTERNAL_URL: origin
};

function response() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    writeHead(status, headers) { Object.assign(this.headers, headers); this.status = status; },
    end() {}
  };
}

test("selects Google sign-in only when configured and reports missing settings", () => {
  assert.equal(configureGoogleAuth({}), null);
  assert.match(configureGoogleAuth({ GOOGLE_CLIENT_ID: "studio-client" }).error, /setup is incomplete/);
});

test("validates Google callbacks before creating a studio session", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...await exportJWK(publicKey), kid: "test-key", alg: "RS256" };
  let nonce;
  let challenge;
  let tokenRequests = 0;
  const auth = configureGoogleAuth(env, async (server, clientId, secret, _, options) => {
    assert.equal(server.origin, issuer);
    const config = new oidc.Configuration({
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      jwks_uri: `${issuer}/jwks`,
      id_token_signing_alg_values_supported: ["RS256"]
    }, clientId, secret);
    config[oidc.customFetch] = async (url, request) => {
      if (String(url) === `${issuer}/jwks`) return Response.json({ keys: [jwk] });
      assert.equal(String(url), `${issuer}/token`);
      tokenRequests++;
      const params = new URLSearchParams(request.body);
      assert.equal(await oidc.calculatePKCECodeChallenge(params.get("code_verifier")), challenge);
      const idToken = await new SignJWT({ nonce })
        .setProtectedHeader({ alg: "RS256", kid: "test-key" })
        .setIssuer(issuer)
        .setAudience(clientId)
        .setSubject("google-account")
        .setIssuedAt()
        .setExpirationTime("2m")
        .sign(privateKey);
      return Response.json({ access_token: "test", token_type: "Bearer", id_token: idToken });
    };
    for (const setup of options.execute) setup(config);
    return config;
  });

  const req = { method: "GET", headers: { host: new URL(origin).host } };
  const start = response();
  await auth.handleRedirect(req, start, new URL("/api/auth/google", origin));
  assert.equal(start.status, 303);
  const authorization = new URL(start.headers.location);
  assert.equal(authorization.origin, issuer);
  assert.equal(authorization.searchParams.get("scope"), "openid email");
  assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
  nonce = authorization.searchParams.get("nonce");
  challenge = authorization.searchParams.get("code_challenge");
  req.headers.cookie = start.headers["set-cookie"].split(";")[0];
  assert.match(start.headers["set-cookie"], /Secure; HttpOnly; SameSite=Lax/);
  assert.equal(await auth.subject(req), null);

  const callback = new URL(authorization.searchParams.get("redirect_uri"));
  assert.equal(callback.pathname, "/api/auth/google/callback");
  callback.search = "?code=test&state=invalid";
  const rejected = response();
  await auth.handleRedirect(req, rejected, callback);
  assert.equal(rejected.headers.location, "/?signin=failed");
  assert.equal(tokenRequests, 0);

  const missingFlow = response();
  callback.searchParams.set("state", authorization.searchParams.get("state"));
  await auth.handleRedirect({ ...req, headers: { host: req.headers.host } }, missingFlow, callback);
  assert.equal(missingFlow.headers.location, "/?signin=failed");
  assert.equal(tokenRequests, 0);

  const signedIn = response();
  await auth.handleRedirect(req, signedIn, callback);
  assert.equal(tokenRequests, 1);
  assert.equal(signedIn.headers.location, "/");
  req.headers.cookie = signedIn.headers["set-cookie"][1].split(";")[0];
  assert.equal(await auth.subject(req), "google:google-account");
  req.headers.cookie = req.headers.cookie.replace(/\.[^.]+$/, ".invalid");
  assert.equal(await auth.subject(req), null);

  const signedOut = response();
  auth.signOut(signedOut);
  assert.match(signedOut.headers["set-cookie"][0], /^__Host-studio_google_session=; Path=\/; Max-Age=0/);
});
