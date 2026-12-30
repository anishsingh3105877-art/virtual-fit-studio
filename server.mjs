import { spawn } from "node:child_process";
import { createHash, createHmac, randomBytes, timingSafeEqual, createDecipheriv, createCipheriv } from "node:crypto";
import { createServer } from "node:http";
import { readFile, mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generationPrompt } from "./generation.mjs";
import { interactionImage, interactionText } from "./interactions.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 3000);
const LOCAL_DEV_AUTH = process.argv.includes("--dev-local");
const githubAuth = !LOCAL_DEV_AUTH && (process.env.GITHUB_CLIENT_ID || process.env.GITHUB_CLIENT_SECRET)
  ? (await import("./github-auth.mjs")).configureGitHubAuth(process.env)
  : null;
const DEFAULT_IMAGE_MODEL = "gemini-nano-banana-2.1";
const DEFAULT_SAFETY_MODEL = "gemini-3.8-flash";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const STORE_PATH = path.resolve(ROOT, process.env.ACCOUNT_STORE_PATH || ".data/accounts.json");
const storeDir = path.dirname(STORE_PATH);
const DEV_KEY_PATH = `${STORE_PATH}.dev-key`;
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml"
};
let storeQueue = Promise.resolve();

function isLoopbackRequest(req) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
}

function configError(req) {
  if (githubAuth) return githubAuth.error || null;
  if (!process.env.AUTH_HMAC_SECRET || process.env.AUTH_HMAC_SECRET.length < 32) {
    if (LOCAL_DEV_AUTH && isLoopbackRequest(req)) return null;
    return "Authentication integration is not configured. Configure GitHub sign-in in the Render environment or connect an existing trusted login proxy.";
  }
  return null;
}

async function encryptionKey() {
  const encoded = process.env.KEY_ENCRYPTION_SECRET || "";
  if (encoded) {
    const key = Buffer.from(encoded, "base64");
    if (key.length !== 32) throw new Error("KEY_ENCRYPTION_SECRET must decode to 32 bytes.");
    return key;
  }
  if (!LOCAL_DEV_AUTH) throw new Error("Server encryption is not configured.");
  await mkdir(storeDir, { recursive: true });
  try {
    const key = await readFile(DEV_KEY_PATH);
    if (key.length !== 32) throw new Error("Local development encryption key is invalid.");
    return key;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const key = randomBytes(32);
    try {
      await writeFile(DEV_KEY_PATH, key, { flag: "wx", mode: 0o600 });
      return key;
    } catch (writeError) {
      if (writeError.code !== "EEXIST") throw writeError;
      const existingKey = await readFile(DEV_KEY_PATH);
      if (existingKey.length !== 32) throw new Error("Local development encryption key is invalid.");
      return existingKey;
    }
  }
}

function signedSubject(req) {
  if (LOCAL_DEV_AUTH && isLoopbackRequest(req)) {
    if (!/(^|;\s*)studio_local_session=1(?:;|$)/.test(req.headers.cookie || "")) return null;
    return createHash("sha256").update("365-kp-local-development-account").digest("hex");
  }
  const subject = req.headers["x-authenticated-user"];
  const signature = req.headers["x-auth-signature"];
  if (typeof subject !== "string" || subject.length < 1 || subject.length > 256 || typeof signature !== "string") {
    return null;
  }
  const expected = createHmac("sha256", process.env.AUTH_HMAC_SECRET || "").update(subject).digest();
  let actual;
  try {
    actual = Buffer.from(signature, "base64url");
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  return createHash("sha256").update(subject).digest("hex");
}

function secureRequest(req) {
  if (req.socket.encrypted) return true;
  if (process.env.TRUST_PROXY_HTTPS === "1" && req.headers["x-forwarded-proto"] === "https") return true;
  return LOCAL_DEV_AUTH && isLoopbackRequest(req);
}

async function loadStore() {
  try {
    return JSON.parse(await readFile(STORE_PATH, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return { accounts: {} };
    throw error;
  }
}

function needsKeySetup(account) {
  return !account?.encryptedKey && !account?.keySetupShown;
}

async function withStoreUpdate(update) {
  const operation = storeQueue.then(async () => {
    await mkdir(storeDir, { recursive: true });
    const store = await loadStore();
    const result = await update(store);
    const temporary = `${STORE_PATH}.${process.pid}.${randomBytes(5).toString("hex")}.tmp`;
    await writeFile(temporary, JSON.stringify(store), { mode: 0o600 });
    await rename(temporary, STORE_PATH);
    return result;
  });
  storeQueue = operation.catch(() => {});
  return operation;
}

async function encryptedKey(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", await encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    value: ciphertext.toString("base64")
  };
}

async function decryptedKey(saved) {
  if (!saved) return null;
  const decipher = createDecipheriv("aes-256-gcm", await encryptionKey(), Buffer.from(saved.iv, "base64"));
  decipher.setAuthTag(Buffer.from(saved.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(saved.value, "base64")),
    decipher.final()
  ]).toString("utf8");
}

async function readJson(req, maxBytes = 70 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error("Request is too large."), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Request body must be valid JSON."), { status: 400 });
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(JSON.stringify(payload));
}

function parseImage(image) {
  if (!image || typeof image.dataUrl !== "string") {
    throw Object.assign(new Error("An image is missing."), { status: 400 });
  }
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(image.dataUrl);
  if (!match || !IMAGE_TYPES.has(match[1])) {
    throw Object.assign(new Error("The browser must convert reference images to JPG, PNG, or WEBP before generation."), { status: 415 });
  }
  const data = Buffer.from(match[2], "base64");
  if (data.length === 0 || data.length > MAX_IMAGE_BYTES) {
    throw Object.assign(new Error("Each image must be smaller than 10 MB."), { status: 413 });
  }
  return { mimeType: match[1], data: data.toString("base64") };
}

function providerModel() {
  const model = process.env.GEMINI_IMAGE_MODEL || DEFAULT_IMAGE_MODEL;
  return model.replace(/^models\//, "");
}

async function providerRequest(apiKey, model, body, signal, requestLabel = "image request") {
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
      "api-revision": "2026-05-20"
    },
    body: JSON.stringify({ model, store: false, ...body }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000)
  });
  if (!response.ok) {
    const status = response.status;
    if (status === 401 || status === 403) throw Object.assign(new Error("The Gemini API key was rejected."), { status: 401 });
    if (status === 429) throw Object.assign(new Error("The image service is rate limited or out of quota. Try again later."), { status: 429 });
    if (status === 400) {
      const rawError = await response.text();
      let detail = "";
      if (rawError) {
        try {
          const providerError = JSON.parse(rawError);
          if (typeof providerError?.error?.message === "string") {
            detail = providerError.error.message.replace(/\s+/g, " ").trim().slice(0, 320);
          }
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
      }
      const prefix = `Gemini rejected the ${requestLabel}`;
      const message = detail || "Check the selected model and the converted reference images.";
      throw Object.assign(new Error(`${prefix}: ${message}`), { status: 422 });
    }
    throw Object.assign(new Error("Image generation failed. Please try again."), { status: 502 });
  }
  return response.json();
}

async function screenAdultImage(apiKey, modelImage, signal) {
  const model = process.env.GEMINI_SAFETY_MODEL || DEFAULT_SAFETY_MODEL;
  const result = await providerRequest(apiKey, model, {
    input: [
      { type: "text", text: "Safety preflight only. Decide whether the visible person can be confidently identified as an adult (18 or older). If no person is visible, age is ambiguous, or the person could be under 18, answer NOT_ADULT. Do not describe the person. Reply with exactly ADULT or NOT_ADULT." },
      { type: "image", mime_type: modelImage.mimeType, data: modelImage.data }
    ]
  }, signal, "adult-image check");
  const text = interactionText(result);
  if (!text) throw Object.assign(new Error("The adult-appearance check returned no readable result. Please retry; if it keeps happening, check the safety model configuration."), { status: 502 });
  if (!/^ADULT[.!]?$/i.test(text)) {
    throw Object.assign(new Error("This photo cannot be used: the visible person must clearly appear to be an adult."), { status: 422 });
  }
}

function validateGeneration(input) {
  if (!input) throw Object.assign(new Error("Upload the required reference images."), { status: 400 });
  if (!["top", "bottom", "outfit"].includes(input.mode)) throw Object.assign(new Error("Select a valid try-on mode."), { status: 400 });
  if (!["front", "side1", "side2", "back", "mood", "any"].includes(input.pose)) throw Object.assign(new Error("Select one valid pose."), { status: 400 });
  if (!["1:1", "3:4", "9:16", "4:3", "16:9", "A4+"].includes(input.ratio)) throw Object.assign(new Error("Select a valid aspect ratio."), { status: 400 });
  if (!["1K", "2K"].includes(input.quality)) throw Object.assign(new Error("Select a valid image quality."), { status: 400 });
  if (typeof input.prompt !== "string") throw Object.assign(new Error("Enter a text prompt or leave it empty."), { status: 400 });
  if (!Array.isArray(input.images)) throw Object.assign(new Error("Upload the required reference images."), { status: 400 });
  if (input.images.some((image) => !image || typeof image !== "object" || typeof image.slot !== "string")) {
    throw Object.assign(new Error("Every reference must include a valid image slot."), { status: 400 });
  }
  const slots = new Set(input.images.map((image) => image.slot));
  const required = input.mode === "top" ? ["model", "top"] :
    input.mode === "bottom" ? ["model", "bottom"] : ["model", "top", "bottom"];
  const allowed = new Set([...required, "back"]);
  if (required.some((slot) => !slots.has(slot)) || input.images.length > 5 || slots.size !== input.images.length) {
    throw Object.assign(new Error("Fill every required image slot and remove duplicate references."), { status: 400 });
  }
  if ([...slots].some((slot) => !allowed.has(slot))) {
    throw Object.assign(new Error("Remove references that are not used in the selected mode."), { status: 400 });
  }
  const images = input.images.map((image) => ({ slot: image.slot, ...parseImage(image) }));
  const modelImage = images.find((image) => image.slot === "model");
  return { images: [modelImage, ...images.filter((image) => image.slot !== "model")], modelImage };
}

async function handleApi(req, res, url) {
  const configurationIssue = configError(req);
  if (configurationIssue) return sendJson(res, 503, { error: configurationIssue });
  if (githubAuth) {
    if (await githubAuth.handleRedirect(req, res, url)) return;
    if (req.method !== "GET" && req.headers.origin !== githubAuth.origin) {
      return sendJson(res, 403, { error: "Open the studio at its configured HTTPS address and try again." });
    }
    if (req.method === "POST" && url.pathname === "/api/logout") {
      githubAuth.signOut(res);
      return sendJson(res, 200, { ok: true });
    }
  }
  if (LOCAL_DEV_AUTH && isLoopbackRequest(req) && req.method === "POST" && url.pathname === "/api/logout") {
    res.setHeader("set-cookie", "studio_local_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
    return sendJson(res, 200, { ok: true });
  }
  if (LOCAL_DEV_AUTH && isLoopbackRequest(req) && req.method === "POST" && url.pathname === "/api/login") {
    res.setHeader("set-cookie", "studio_local_session=1; Path=/; HttpOnly; SameSite=Strict");
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === "POST" && url.pathname === "/api/logout") {
    return sendJson(res, 503, { error: "Connect the login provider's logout endpoint before using production sign-out." });
  }
  const githubSubject = githubAuth ? await githubAuth.subject(req) : null;
  const accountId = githubAuth
    ? (githubSubject && createHash("sha256").update(githubSubject).digest("hex"))
    : signedSubject(req);
  if (!accountId) return sendJson(res, 401, {
    error: "Your session is unavailable. Sign in again.",
    ...(githubAuth && { signInMethod: "github" })
  });

  if (req.method === "GET" && url.pathname === "/api/session") {
    const store = await loadStore();
    const account = store.accounts[accountId];
    return sendJson(res, 200, {
      hasUserKey: Boolean(account?.encryptedKey),
      needsKeySetup: needsKeySetup(account)
    });
  }

  if (req.method === "POST" && url.pathname === "/api/key/setup-prompt") {
    const showPrompt = await withStoreUpdate((store) => {
      const account = store.accounts[accountId];
      if (!needsKeySetup(account)) return false;
      store.accounts[accountId] = { ...account, keySetupShown: true };
      return true;
    });
    return sendJson(res, 200, { showPrompt });
  }

  if (req.method === "POST" && url.pathname === "/api/key") {
    if (!secureRequest(req)) return sendJson(res, 400, { error: "API keys can only be sent over HTTPS." });
    const body = await readJson(req, 8192);
    const key = typeof body?.key === "string" ? body.key.trim() : "";
    if (key.length < 10 || key.length > 512) {
      return sendJson(res, 400, { error: "Enter a valid Gemini API key." });
    }
    let response;
    const configuredModel = providerModel();
    try {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(configuredModel)}`, {
        headers: { "x-goog-api-key": key },
        signal: AbortSignal.timeout(15000)
      });
    } catch {
      return sendJson(res, 502, { error: "Could not verify the key with Gemini. Try again." });
    }
    if (!response.ok) return sendJson(res, 401, { error: "Gemini rejected that key or it cannot access the configured image model." });
    const saved = await encryptedKey(key);
    await withStoreUpdate((store) => {
      store.accounts[accountId] = { ...store.accounts[accountId], encryptedKey: saved, keySetupShown: true };
    });
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === "DELETE" && url.pathname === "/api/key") {
    await withStoreUpdate((store) => {
      const account = store.accounts[accountId];
      if (account?.encryptedKey) {
        account.encryptedKey = null;
        account.keySetupShown = true;
      }
    });
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === "POST" && url.pathname === "/api/generate") {
    const body = await readJson(req);
    const valid = validateGeneration(body);
    const store = await loadStore();
    let apiKey;
    try {
      apiKey = await decryptedKey(store.accounts[accountId]?.encryptedKey);
    } catch {
      return sendJson(res, 503, { error: "The saved API key cannot be decrypted. Delete it and add it again." });
    }
    if (!apiKey) return sendJson(res, 402, { error: "Add your Gemini key in Manage API key to generate a look." });

    const generationController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) generationController.abort();
    });
    await screenAdultImage(apiKey, valid.modelImage, generationController.signal);
    const ratio = body.ratio === "A4+" ? "2:3" : body.ratio;
    const promptInput = { ...body, images: valid.images };
    const input = [
      { type: "text", text: generationPrompt(promptInput) },
      ...valid.images.map((image) => ({ type: "image", mime_type: image.mimeType, data: image.data }))
    ];
    const result = await providerRequest(apiKey, providerModel(), {
      input,
      response_format: {
        type: "image",
        mime_type: "image/png",
        aspect_ratio: ratio,
        image_size: body.quality
      }
    }, generationController.signal, "image-generation request");
    const imageData = interactionImage(result);
    const imageMimeType = imageData?.mime_type || imageData?.mimeType || "image/png";
    if (!imageData?.data || !IMAGE_TYPES.has(imageMimeType)) {
      throw Object.assign(new Error("The image service returned no usable image. Try again."), { status: 502 });
    }
    return sendJson(res, 200, { image: `data:${imageMimeType};base64,${imageData.data}` });
  }

  return sendJson(res, 404, { error: "API route not found." });
}

async function serveStatic(res, pathname) {
  const requested = pathname === "/" ? "/index.html" : pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${requested}`);
  if (!resolved.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    res.writeHead(403);
    return res.end();
  }
  try {
    const contents = await readFile(resolved);
    res.writeHead(200, {
      "content-type": MIME_TYPES[path.extname(resolved)] || "application/octet-stream",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      "referrer-policy": "no-referrer"
    });
    res.end(contents);
  } catch (error) {
    if (error.code === "ENOENT") {
      res.writeHead(404);
      return res.end("Not found");
    }
    throw error;
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) await handleApi(req, res, url);
    else if (req.method === "GET") await serveStatic(res, decodeURIComponent(url.pathname));
    else sendJson(res, 405, { error: "Method not allowed." });
  } catch (error) {
    if (res.destroyed) return;
    if (!error.status) console.error("Unexpected request failure:", error);
    if (!res.headersSent) sendJson(res, error.status || 500, { error: error.status ? error.message : "The request failed unexpectedly." });
    else res.destroy();
  }
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use. Stop the process using that port or set PORT to a free port and rerun.`);
  } else {
    console.error("Could not start Anish's studio:", error);
  }
  process.exitCode = 1;
});

server.listen(PORT, () => {
  const url = `http://localhost:${server.address().port}`;
  console.log(`Anish's studio is ready at ${url}`);

  if (LOCAL_DEV_AUTH && process.argv.includes("--open")) {
    const [command, ...args] = process.platform === "win32"
      ? ["rundll32.exe", "url.dll,FileProtocolHandler", url]
      : [process.platform === "darwin" ? "open" : "xdg-open", url];
    const browser = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    const showBrowserLink = () => console.error(`Could not open the browser automatically. Open ${url} manually.`);
    browser.once("error", showBrowserLink);
    browser.once("exit", (code) => {
      if (code !== 0) showBrowserLink();
    });
    browser.unref();
  }
});
