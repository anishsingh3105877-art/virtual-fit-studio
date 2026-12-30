const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 4096;
const pendingUploads = new Map();
const state = {
  mode: "top",
  pose: "front",
  ratio: "3:4",
  quality: "1K",
  files: {},
  resultUrl: null,
  generating: false,
  controller: null,
  feedback: null,
  session: null
};

const uploadList = document.querySelector("#upload-list");
const uploadCount = document.querySelector("#upload-count");
const accountStatus = document.querySelector("#credit-status");
const generateButton = document.querySelector("#generate-button");
const generateHelp = document.querySelector("#generate-help");
const previewTitle = document.querySelector("#preview-title");
const previewStatus = document.querySelector("#preview-status");
const previewCaption = document.querySelector("#preview-caption");
const previewEmpty = document.querySelector("#preview-empty");
const resultImage = document.querySelector("#result-image");
const loadingOverlay = document.querySelector("#loading-overlay");
const imageActions = document.querySelector("#image-actions");
const toast = document.querySelector("#toast");
const keyDialog = document.querySelector("#key-dialog");
const keyError = document.querySelector("#key-error");
const keySubmitLabel = document.querySelector("#save-key-label");
const loginButton = document.querySelector("#login-button");
const keyInput = document.querySelector("#api-key-input");
const keyVisibility = document.querySelector("#key-visibility");
const KEY_PROMPT_STORAGE = "studio-key-prompt-seen";
let keyPromptSeen = false;
let toastTimer;

const slotDefinitions = {
  model: { title: "Model photo", hint: "The person wearing the outfit" },
  top: { title: "Top garment", hint: "A photo of the top on its own" },
  bottom: { title: "Bottom garment", hint: "A photo of the bottoms on their own" },
  back: { title: "Back of garment", hint: "Optional for a back pose" }
};

function slotsForMode() {
  if (state.mode === "top") return ["model", "top"];
  if (state.mode === "bottom") return ["model", "bottom"];
  return ["model", "top", "bottom"];
}

function visibleSlots() {
  const slots = slotsForMode();
  if (state.pose === "back") slots.push("back");
  return slots;
}

function requiredSlots() {
  return slotsForMode();
}

function renderUploads() {
  uploadList.replaceChildren();
  for (const slot of visibleSlots()) {
    const definition = slotDefinitions[slot];
    const slotTitle = definition.title;
    const card = document.createElement("div");
    card.className = state.files[slot] ? "upload-card has-file" : "upload-card";
    card.dataset.slot = slot;
    card.addEventListener("dragover", (event) => {
      event.preventDefault();
      card.classList.add("drag-over");
    });
    card.addEventListener("dragleave", () => card.classList.remove("drag-over"));
    card.addEventListener("drop", (event) => {
      event.preventDefault();
      card.classList.remove("drag-over");
      acceptFile(slot, event.dataTransfer?.files?.[0]);
    });

    const input = document.createElement("input");
    input.className = "upload-input";
    input.type = "file";
    input.accept = "image/*";
    input.id = `upload-${slot}`;
    input.setAttribute("aria-label", slotTitle);
    input.tabIndex = state.files[slot] ? -1 : 0;
    input.addEventListener("change", () => {
      acceptFile(slot, input.files?.[0]);
      input.value = "";
    });
    card.append(input);

    if (state.files[slot]) {
      const preview = document.createElement("div");
      preview.className = "upload-preview";
      const image = document.createElement("img");
      image.src = state.files[slot].previewUrl;
      image.alt = `${"Preview"} · ${slotTitle}`;
      const meta = document.createElement("div");
      meta.className = "upload-meta";
      const title = document.createElement("strong");
      title.textContent = slotTitle;
      const info = document.createElement("span");
      info.dir = "auto";
      info.textContent = `${state.files[slot].name || slotTitle} · ${formatSize(state.files[slot].originalSize)}`;
      meta.append(title, info);
      const actions = document.createElement("div");
      actions.className = "upload-actions";
      actions.append(
        makeMiniButton("Replace", slotTitle, () => input.click()),
        makeMiniButton("Remove", slotTitle, () => removeFile(slot))
      );
      preview.append(image, meta, actions);
      card.append(preview);
    } else {
      const label = document.createElement("label");
      label.className = "upload-label";
      label.htmlFor = input.id;
      const icon = document.createElement("span");
      icon.className = "upload-icon";
      icon.textContent = "+";
      icon.setAttribute("aria-hidden", "true");
      const info = document.createElement("span");
      info.className = "upload-info";
      const title = document.createElement("span");
      title.className = "upload-title";
      title.textContent = slotTitle;
      const hint = document.createElement("span");
      hint.className = "upload-help";
      hint.textContent = definition.hint;
      const browse = document.createElement("span");
      browse.className = "upload-browse";
      browse.textContent = "Browse";
      info.append(title, hint);
      label.append(icon, info, browse);
      card.append(label);
    }
    uploadList.append(card);
  }
  updateGenerateEnabled();
}

function makeMiniButton(text, title, callback) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mini-action";
  button.textContent = text;
  button.setAttribute("aria-label", `${button.textContent} · ${title}`);
  button.addEventListener("click", callback);
  return button;
}

function formatSize(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function decodeImage(file) {
  try {
    const bitmap = await createImageBitmap(file);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (context, width, height) => context.drawImage(bitmap, 0, 0, width, height),
      close: () => bitmap.close()
    };
  } catch {
    const url = URL.createObjectURL(file);
    const image = new Image();
    try {
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error("Could not read this image. Try a different image file."));
        image.src = url;
      });
      return {
        width: image.naturalWidth,
        height: image.naturalHeight,
        draw: (context, width, height) => context.drawImage(image, 0, 0, width, height),
        close: () => URL.revokeObjectURL(url)
      };
    } catch {
      URL.revokeObjectURL(url);
      throw new Error("Could not read this image. Try a different image file.");
    }
  }
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not read this image. Try a different image file."));
    }, type, quality);
  });
}

async function normalizeImage(file) {
  const image = await decodeImage(file);
  try {
    if (!image.width || !image.height) throw new Error("Could not read this image. Try a different image file.");
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not read this image. Try a different image file.");

    let currentScale = scale;
    for (let attempt = 0; attempt < 7; attempt += 1) {
      canvas.width = Math.max(1, Math.round(image.width * currentScale));
      canvas.height = Math.max(1, Math.round(image.height * currentScale));
      image.draw(context, canvas.width, canvas.height);

      const png = await canvasToBlob(canvas, "image/png");
      if (png.size <= MAX_IMAGE_BYTES) return png;

      const webp = await canvasToBlob(canvas, "image/webp", 0.94);
      if (webp.type === "image/webp" && webp.size <= MAX_IMAGE_BYTES) return webp;
      currentScale *= 0.8;
    }
    throw new Error("This image is still too large after conversion. Choose a smaller image.");
  } catch (error) {
    if (error.name === "SecurityError") {
      throw new Error("Could not read this image. Try a different image file.");
    }
    throw error;
  } finally {
    image.close();
  }
}

async function acceptFile(slot, file) {
  if (!file) return;
  if (file.size > MAX_IMAGE_BYTES) {
    showToast("Each image must be 10 MB or smaller.");
    return;
  }
  const token = Symbol(slot);
  pendingUploads.set(slot, token);
  updateGenerateEnabled();
  try {
    const normalized = await normalizeImage(file);
    if (pendingUploads.get(slot) !== token) return;
    const old = state.files[slot];
    if (old) URL.revokeObjectURL(old.previewUrl);
    state.files[slot] = {
      file: normalized,
      name: file.name,
      originalSize: file.size,
      previewUrl: URL.createObjectURL(normalized)
    };
    renderUploads();
  } catch (error) {
    if (pendingUploads.get(slot) === token) showToast(error.message, "error");
  } finally {
    if (pendingUploads.get(slot) === token) {
      pendingUploads.delete(slot);
      updateGenerateEnabled();
    }
  }
}

function removeFile(slot) {
  pendingUploads.delete(slot);
  const saved = state.files[slot];
  if (saved) URL.revokeObjectURL(saved.previewUrl);
  delete state.files[slot];
  renderUploads();
}

function updateGenerateEnabled() {
  const required = requiredSlots();
  const added = required.filter((slot) => state.files[slot]).length;
  const filled = added === required.length;
  uploadCount.textContent = `${added} of ${required.length} added`;
  generateButton.disabled = state.generating || pendingUploads.size > 0 || !filled;
  generateHelp.textContent = pendingUploads.size ? "Preparing your photos…" : filled ? "Your photos are ready." : "Add the required photos to get started.";
}

function setSelected(selector, attribute, value) {
  document.querySelectorAll(selector).forEach((button) => {
    const selected = button.dataset[attribute] === value;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function showToast(message, kind = "error") {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.className = `toast ${kind}`;
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 5000);
}

async function imageAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Could not read this image. Try a different image file."));
    reader.readAsDataURL(file);
  });
}

function setGenerating(value) {
  state.generating = value;
  loadingOverlay.classList.toggle("hidden", !value);
  document.querySelector("#generate-label").textContent = value ? "Creating…" : "Generate look";
  previewStatus.textContent = value ? "Generating…" : state.resultUrl ? "Generated image" : "Example image";
  updateGenerateEnabled();
  if (!value) state.controller = null;
}

async function generate() {
  if (state.generating) return;
  if (!state.session) {
    showToast("Sign in to continue.");
    return;
  }
  if (!state.session.hasUserKey) {
    showToast("Add your Gemini key in Manage API key to generate a look.");
    return;
  }
  state.controller = new AbortController();
  setGenerating(true);
  if (window.matchMedia("(max-width: 725px)").matches) previewTitle.focus();
  try {
    const settings = {
      mode: state.mode,
      pose: state.pose,
      ratio: state.ratio,
      quality: state.quality,
      prompt: document.querySelector("#custom-prompt").value
    };
    const images = await Promise.all(Object.entries(state.files)
      .filter(([slot]) => visibleSlots().includes(slot))
      .map(async ([slot, value]) => ({ slot, dataUrl: await imageAsDataUrl(value.file) })));
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: state.controller.signal,
      body: JSON.stringify({ ...settings, images })
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 402) {
        await refreshSession();
      }
      throw new Error(data.error || "Generation failed. Please try again.");
    }
    if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
    state.resultUrl = data.image;
    resultImage.src = data.image;
    previewCaption.textContent = "Your try-on image is ready.";
    resultImage.classList.remove("hidden");
    previewEmpty.classList.add("hidden");
    imageActions.classList.remove("hidden");
    state.feedback = null;
    updateFeedbackButtons();
    showToast("Your try-on image is ready.", "success");
  } catch (error) {
    if (error.name !== "AbortError") showToast(error instanceof TypeError ? "Generation failed. Please try again." : error.message);
  } finally {
    setGenerating(false);
  }
}

function updateFeedbackButtons() {
  for (const rating of ["good", "bad"]) {
    const button = document.querySelector(`#${rating}-button`);
    button.setAttribute("aria-pressed", String(state.feedback === rating));
    button.classList.toggle("selected", state.feedback === rating);
  }
}

async function refreshSession({ promptForKey = false } = {}) {
  try {
    const response = await fetch("/api/session", { cache: "no-store" });
    if (!response.ok) {
      const data = await response.json();
      const googleSignIn = data.signInMethod === "google";
      state.session = null;
      accountStatus.textContent = response.status === 401 ? "Signed out" : "Login setup needed";
      loginButton.classList.toggle("hidden", response.status !== 401);
      loginButton.dataset.signInMethod = googleSignIn ? "google" : "";
      loginButton.textContent = googleSignIn ? "Sign in with Google" : "Sign in";
      document.querySelector("#logout-button").classList.add("hidden");
      document.querySelector("#add-key-button").classList.toggle("hidden", response.status !== 401 || googleSignIn);
      document.querySelector("#remove-key-button").classList.add("hidden");
      keySubmitLabel.textContent = "Sign in & save key";
      if (response.status === 401 && !googleSignIn && promptForKey && !hasSeenKeyPrompt()) {
        rememberKeyPrompt();
        if (!keyDialog.open) keyDialog.showModal();
      }
      if (response.status !== 401 && data.error) showToast(data.error);
      return;
    }
    state.session = await response.json();
    accountStatus.textContent = state.session.hasUserKey ? "Personal API key active" : "Gemini key required";
    document.querySelector("#add-key-button").classList.remove("hidden");
    document.querySelector("#remove-key-button").classList.toggle("hidden", !state.session.hasUserKey);
    loginButton.classList.add("hidden");
    document.querySelector("#logout-button").classList.remove("hidden");
    keySubmitLabel.textContent = "Verify & save key";
    if (promptForKey && state.session.needsKeySetup) void showFirstKeyPrompt(state.session);
  } catch {
    state.session = null;
    accountStatus.textContent = "Account unavailable";
    document.querySelector("#logout-button").classList.add("hidden");
    document.querySelector("#add-key-button").classList.add("hidden");
  }
}

function hasSeenKeyPrompt() {
  try {
    return keyPromptSeen || localStorage.getItem(KEY_PROMPT_STORAGE) === "1";
  } catch {
    return keyPromptSeen;
  }
}

function rememberKeyPrompt() {
  keyPromptSeen = true;
  try {
    localStorage.setItem(KEY_PROMPT_STORAGE, "1");
  } catch {
    // The in-memory flag still prevents repeat prompts on this page.
  }
}

async function showFirstKeyPrompt(session) {
  try {
    const response = await fetch("/api/key/setup-prompt", { method: "POST" });
    if (!response.ok) return;
    const { showPrompt } = await response.json();
    if (showPrompt && state.session === session && !hasSeenKeyPrompt() && !keyDialog.open) {
      rememberKeyPrompt();
      keyDialog.showModal();
    }
  } catch {
    // Users can still open the form from Manage API key.
  }
}

async function signIn() {
  const response = await fetch("/api/login", { method: "POST" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not sign in. Please try again.");
}

document.querySelectorAll(".mode-button").forEach((button) => button.addEventListener("click", () => {
  if (state.mode === button.dataset.mode) return;
  state.mode = button.dataset.mode;
  setSelected(".mode-button", "mode", state.mode);
  renderUploads();
}));

document.querySelectorAll(".pose-button").forEach((button) => button.addEventListener("click", () => {
  state.pose = button.dataset.pose;
  setSelected(".pose-button", "pose", state.pose);
  document.querySelector("#back-hint").classList.toggle("hidden", state.pose !== "back");
  renderUploads();
}));

document.querySelectorAll(".option-button[data-ratio]").forEach((button) => button.addEventListener("click", () => {
  state.ratio = button.dataset.ratio;
  setSelected(".option-button[data-ratio]", "ratio", state.ratio);
}));

document.querySelectorAll(".option-button[data-quality]").forEach((button) => button.addEventListener("click", () => {
  state.quality = button.dataset.quality;
  setSelected(".option-button[data-quality]", "quality", state.quality);
}));

document.querySelector("#generate-button").addEventListener("click", generate);
document.querySelector("#stop-button").addEventListener("click", () => state.controller?.abort());
document.querySelector("#download-button").addEventListener("click", () => {
  if (!state.resultUrl) return;
  const link = document.createElement("a");
  link.href = state.resultUrl;
  link.download = `studio-try-on-${Date.now()}.png`;
  link.click();
});
document.querySelector("#good-button").addEventListener("click", () => {
  state.feedback = state.feedback === "good" ? null : "good";
  updateFeedbackButtons();
  showToast("Thanks for the feedback.", "success");
});
document.querySelector("#bad-button").addEventListener("click", () => {
  state.feedback = state.feedback === "bad" ? null : "bad";
  updateFeedbackButtons();
  showToast("Thanks for the feedback.", "success");
});

document.querySelector("#add-key-button").addEventListener("click", () => keyDialog.showModal());
function setKeyVisibility(visible) {
  keyInput.type = visible ? "text" : "password";
  keyVisibility.textContent = visible ? "Hide" : "Show";
  keyVisibility.setAttribute("aria-label", visible ? "Hide API key" : "Show API key");
}
keyVisibility.addEventListener("click", () => setKeyVisibility(keyInput.type === "password"));
keyDialog.addEventListener("close", () => {
  keyInput.value = "";
  setKeyVisibility(false);
  keyError.classList.add("hidden");
});
document.querySelector("#key-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  keyError.classList.add("hidden");
  const button = document.querySelector("#save-key-button");
  const key = keyInput.value.trim();
  if (!key) {
    keyError.textContent = "Enter your Gemini API key.";
    keyError.classList.remove("hidden");
    return;
  }
  button.disabled = true;
  try {
    if (!state.session) {
      keySubmitLabel.textContent = "Signing in…";
      await signIn();
      await refreshSession();
      if (!state.session) throw new Error("Could not sign in. Please try again.");
    }
    keySubmitLabel.textContent = "Verifying key…";
    const response = await fetch("/api/key", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not verify this key. Check it and try again.");
    keyInput.value = "";
    keyDialog.close();
    await refreshSession();
    showToast("Key verified and saved securely.", "success");
  } catch (error) {
    keyError.textContent = error instanceof TypeError ? "Could not verify this key. Check it and try again." : error.message;
    keyError.classList.remove("hidden");
  } finally {
    button.disabled = false;
    keySubmitLabel.textContent = state.session ? "Verify & save key" : "Sign in & save key";
  }
});

document.querySelector("#remove-key-button").addEventListener("click", async () => {
  if (!confirm("Remove your saved Gemini API key? You can add it again later.")) return;
  try {
    const response = await fetch("/api/key", { method: "DELETE" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not remove the key. Please try again.");
    keyDialog.close();
    await refreshSession();
    showToast("Your saved key was removed.", "success");
  } catch (error) {
    showToast(error instanceof TypeError ? "Could not remove the key. Please try again." : error.message);
  }
});

document.querySelector("#logout-button").addEventListener("click", async () => {
  try {
    const response = await fetch("/api/logout", { method: "POST" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not sign out. Please try again.");
    Object.values(state.files).forEach((entry) => URL.revokeObjectURL(entry.previewUrl));
    state.files = {};
    if (state.resultUrl?.startsWith("blob:")) URL.revokeObjectURL(state.resultUrl);
    state.resultUrl = null;
    resultImage.removeAttribute("src");
    previewStatus.textContent = "Example image";
    previewCaption.textContent = "Your generated image will appear here.";
    resultImage.classList.add("hidden");
    previewEmpty.classList.remove("hidden");
    imageActions.classList.add("hidden");
    renderUploads();
    await refreshSession();
    showToast("You are signed out.", "success");
  } catch (error) {
    showToast(error instanceof TypeError ? "Could not sign out. Please try again." : error.message);
  }
});

loginButton.addEventListener("click", async () => {
  if (loginButton.dataset.signInMethod === "google") {
    window.location.assign("/api/auth/google");
    return;
  }
  try {
    await signIn();
    await refreshSession({ promptForKey: true });
    showToast("You are signed in.", "success");
  } catch (error) {
    showToast(error instanceof TypeError ? "Could not sign in. Please try again." : error.message);
  }
});

window.addEventListener("beforeunload", () => {
  Object.values(state.files).forEach((entry) => URL.revokeObjectURL(entry.previewUrl));
  if (state.resultUrl?.startsWith("blob:")) URL.revokeObjectURL(state.resultUrl);
});

renderUploads();
const currentUrl = new URL(window.location.href);
if (currentUrl.searchParams.get("signin") === "failed") {
  currentUrl.searchParams.delete("signin");
  window.history.replaceState(null, "", currentUrl);
  showToast("Google sign-in could not be completed. Please try again.");
}
refreshSession({ promptForKey: true });
