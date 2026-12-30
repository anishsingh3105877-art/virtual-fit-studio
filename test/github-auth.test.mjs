import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { calculatePKCECodeChallenge } from "openid-client";
import { configureGitHubAuth } from "../github-auth.mjs";

const origin = "https://studio.example";
const issuer = "https://github.com";
const env = {
  GITHUB_CLIENT_ID: "studio-client",
  GITHUB_CLIENT_SECRET: "test-client-secret",
  GITHUB_SESSION_SECRET: randomBytes(32).toString("base64"),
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

test("selects GitHub sign-in only when configured and reports missing settings", () => {
  assert.equal(configureGitHubAuth({}), null);
  assert.match(configureGitHubAuth({ GITHUB_CLIENT_ID: "studio-client" }).error, /setup is incomplete/);
});

test("validates GitHub callbacks and resolves the GitHub account before creating a studio session", async () => {
  let challenge;
  let tokenRequests = 0;
  let profileRequests = 0;
  let rejectProfile = false;
  const auth = configureGitHubAuth(env, async (url, request) => {
    if (String(url) === "https://api.github.com/user") {
      profileRequests++;
      assert.equal(request.headers.authorization, "Bearer test");
      return rejectProfile ? Response.json({}, { status: 401 }) : Response.json({ id: 1234, login: "example" });
    }
    assert.equal(String(url), `${issuer}/login/oauth/access_token`);
    tokenRequests++;
    const params = new URLSearchParams(request.body);
    assert.equal(params.get("client_id"), env.GITHUB_CLIENT_ID);
    assert.equal(params.get("client_secret"), env.GITHUB_CLIENT_SECRET);
    assert.equal(await calculatePKCECodeChallenge(params.get("code_verifier")), challenge);
    assert.equal(new Headers(request.headers).get("accept"), "application/json");
    return Response.json({ access_token: "test", token_type: "bearer", expires_in: 28800, refresh_token: "test-refresh" });
  });

  const req = { method: "GET", headers: { host: new URL(origin).host } };
  const start = response();
  await auth.handleRedirect(req, start, new URL("/api/auth/github", origin));
  assert.equal(start.status, 303);
  const authorization = new URL(start.headers.location);
  assert.equal(authorization.origin, issuer);
  assert.equal(authorization.searchParams.get("scope"), null);
  assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
  challenge = authorization.searchParams.get("code_challenge");
  req.headers.cookie = start.headers["set-cookie"].split(";")[0];
  assert.match(start.headers["set-cookie"], /Secure; HttpOnly; SameSite=Lax/);
  assert.equal(await auth.subject(req), null);

  const callback = new URL(authorization.searchParams.get("redirect_uri"));
  assert.equal(callback.pathname, "/api/auth/github/callback");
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
  assert.equal(profileRequests, 1);
  assert.equal(signedIn.headers.location, "/");

  rejectProfile = true;
  const rejectedProfile = response();
  await auth.handleRedirect(req, rejectedProfile, callback);
  assert.equal(rejectedProfile.headers.location, "/?signin=failed");
  assert.equal(typeof rejectedProfile.headers["set-cookie"], "string");

  req.headers.cookie = signedIn.headers["set-cookie"][1].split(";")[0];
  assert.equal(await auth.subject(req), "github:1234");
  req.headers.cookie = req.headers.cookie.replace(/\.[^.]+$/, ".invalid");
  assert.equal(await auth.subject(req), null);

  const signedOut = response();
  auth.signOut(signedOut);
  assert.match(signedOut.headers["set-cookie"][0], /^__Host-studio_github_session=; Path=\/; Max-Age=0/);
});
