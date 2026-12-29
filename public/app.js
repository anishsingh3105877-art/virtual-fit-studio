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
const generateButton = document.querySelector("#generate-button");
const previewEmpty = document.querySelector("#preview-empty");
const resultImage = document.querySelector("#result-image");
const loadingOverlay = document.querySelector("#loading-overlay");
const imageActions = document.querySelector("#image-actions");
const previewCard = document.querySelector("#preview-card");
const hasPrecisePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
const toast = document.querySelector("#toast");
const keyDialog = document.querySelector("#key-dialog");
const keyError = document.querySelector("#key-error");
let toastTimer;

const slotDefinitions = {
  model: { title: "Model photo", hint: "A clear photo of an adult model", type: "model-upload" },
  top: { title: "Top mockup", hint: "Product only · flat lay or ghost mannequin", type: "product-upload" },
  bottom: { title: "Bottom mockup", hint: "Product only · flat lay or ghost mannequin", type: "product-upload" },
  back: { title: "Back mockup · optional", hint: "Help preserve unseen back details", type: "product-upload" }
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
    const card = document.createElement("div");
    card.className = `upload-card ${definition.type}${state.files[slot] ? " has-file" : ""}`;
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
      image.alt = `${definition.title} preview`;
      const meta = document.createElement("div");
      meta.className = "upload-meta";
      const title = document.createElement("strong");
      title.textContent = definition.title;
      const info = document.createElement("span");
      info.textContent = `${state.files[slot].name} · ${formatSize(state.files[slot].originalSize)}`;
      meta.append(title, info);
      const actions = document.createElement("div");
      actions.className = "upload-actions";
      actions.append(makeMiniButton("Replace", () => input.click()), makeMiniButton("Remove", () => removeFile(slot)));
      preview.append(image, meta, actions);
      card.append(preview);
    } else {
      const label = document.createElement("label");
      label.className = "upload-label";
      label.htmlFor = input.id;
      const icon = document.createElement("span");
      icon.className = "upload-icon";
      icon.textContent = slot === "model" ? "◉" : "＋";
      const title = document.createElement("span");
      title.className = "upload-title";
      title.textContent = definition.title;
      const hint = document.createElement("span");
      hint.className = "upload-help";
      hint.textContent = definition.hint;
      const browse = document.createElement("span");
      browse.className = "upload-help";
      browse.textContent = "Drop image here or click to browse";
      label.append(icon, title, hint, browse);
      card.append(label);
    }
    uploadList.append(card);
  }
  updateGenerateEnabled();
}

function makeMiniButton(text, callback) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mini-action";
  button.textContent = text;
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
        image.onerror = () => reject(new Error("Your browser cannot decode this image."));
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
      throw new Error("Your browser cannot read this image format. Try converting it to a common image format.");
    }
  }
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not convert this image for generation."));
    }, type, quality);
  });
}

async function normalizeImage(file) {
  const image = await decodeImage(file);
  try {
    if (!image.width || !image.height) throw new Error("This file is not a readable image.");
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare this image for generation.");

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
      throw new Error("This image cannot be converted safely. Try another image file.");
    }
    throw error;
  } finally {
    image.close();
  }
}

async function acceptFile(slot, file) {
  if (!file) return;
  if (file.size > MAX_IMAGE_BYTES) {
    showToast("This file is too large. Each image must be 10 MB or smaller.", "error");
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
      name: file.name || "Image",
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
  const filled = requiredSlots().every((slot) => Boolean(state.files[slot]));
  generateButton.disabled = state.generating || pendingUploads.size > 0 || !filled;
}

function setSelected(selector, attribute, value) {
  document.querySelectorAll(selector).forEach((button) => {
    button.classList.toggle("selected", button.dataset[attribute] === value);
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
    reader.onerror = () => reject(new Error("Could not read one of the selected images."));
    reader.readAsDataURL(file);
  });
}

function setGenerating(value) {
  state.generating = value;
  loadingOverlay.classList.toggle("hidden", !value);
  generateButton.querySelector("span:nth-child(2)").textContent = value ? "Creating…" : "Generate look";
  generateButton.disabled = value || !requiredSlots().every((slot) => Boolean(state.files[slot]));
  if (!value) state.controller = null;
}

async function generate() {
  if (state.generating) return;
  if (!state.session) {
    showToast("Your sign-in connection is not ready. Check the login integration setup.", "error");
    return;
  }
  if (!state.session.hasUserKey) {
    keyDialog.showModal();
    return;
  }
  state.controller = new AbortController();
  setGenerating(true);
  try {
    const images = await Promise.all(Object.entries(state.files)
      .filter(([slot]) => visibleSlots().includes(slot))
      .map(async ([slot, value]) => ({ slot, dataUrl: await imageAsDataUrl(value.file) })));
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: state.controller.signal,
      body: JSON.stringify({
        mode: state.mode,
        pose: state.pose,
        ratio: state.ratio,
        quality: state.quality,
        prompt: document.querySelector("#custom-prompt").value,
        images
      })
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 402) {
        await refreshSession();
        if (state.session && !state.session.hasUserKey) keyDialog.showModal();
      }
      throw new Error(data.error || "Generation failed. Please try again.");
    }
    if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
    state.resultUrl = data.image;
    resultImage.src = data.image;
    previewCard.classList.add("has-result");
    resetPreviewHover();
    resultImage.classList.remove("hidden");
    previewEmpty.classList.add("hidden");
    imageActions.classList.remove("hidden");
    state.feedback = null;
    updateFeedbackButtons();
    showToast("Your try-on look is ready.", "success");
  } catch (error) {
    if (error.name !== "AbortError") showToast(error.message || "Generation failed. Please try again.", "error");
  } finally {
    setGenerating(false);
  }
}

function updateFeedbackButtons() {
  document.querySelector("#good-button").classList.toggle("selected", state.feedback === "good");
  document.querySelector("#bad-button").classList.toggle("selected", state.feedback === "bad");
}

async function refreshSession() {
  try {
    const response = await fetch("/api/session", { cache: "no-store" });
    if (!response.ok) {
      const data = await response.json();
      state.session = null;
      document.querySelector("#credit-status").textContent = response.status === 401 ? "Signed out" : "Login setup needed";
      document.querySelector("#login-button").classList.toggle("hidden", response.status !== 401);
      document.querySelector("#logout-button").classList.add("hidden");
      document.querySelector("#add-key-button").classList.add("hidden");
      document.querySelector("#remove-key-button").classList.add("hidden");
      if (response.status !== 401 && data.error) showToast(data.error, "error");
      return;
    }
    state.session = await response.json();
    const statusText = state.session.hasUserKey ? "Personal API key active" : "Gemini key required";
    document.querySelector("#credit-status").textContent = statusText;
    const addButton = document.querySelector("#add-key-button");
    addButton.textContent = state.session.hasUserKey ? "Manage API key" : "Add API key";
    addButton.classList.remove("hidden");
    document.querySelector("#remove-key-button").classList.toggle("hidden", !state.session.hasUserKey);
    document.querySelector("#login-button").classList.add("hidden");
    document.querySelector("#logout-button").classList.remove("hidden");
  } catch {
    state.session = null;
    document.querySelector("#credit-status").textContent = "Account unavailable";
    document.querySelector("#logout-button").classList.add("hidden");
    document.querySelector("#add-key-button").classList.add("hidden");
  }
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
document.querySelector("#custom-prompt").addEventListener("input", (event) => {
  document.querySelector("#prompt-counter").textContent = `${event.target.value.length} characters`;
});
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
keyDialog.addEventListener("close", () => {
  document.querySelector("#api-key-input").value = "";
  keyError.classList.add("hidden");
});
document.querySelector("#key-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  keyError.classList.add("hidden");
  const button = document.querySelector("#save-key-button");
  const key = document.querySelector("#api-key-input").value.trim();
  if (!key) {
    keyError.textContent = "Enter your Gemini API key.";
    keyError.classList.remove("hidden");
    return;
  }
  button.disabled = true;
  button.textContent = "Verifying securely…";
  try {
    const response = await fetch("/api/key", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not verify this key.");
    document.querySelector("#api-key-input").value = "";
    keyDialog.close();
    await refreshSession();
    showToast("Key verified and saved securely.", "success");
  } catch (error) {
    keyError.textContent = error.message;
    keyError.classList.remove("hidden");
  } finally {
    button.disabled = false;
    button.innerHTML = "Verify &amp; save key <span>↗</span>";
  }
});

document.querySelector("#remove-key-button").addEventListener("click", async () => {
  if (!confirm("Remove your saved Gemini API key? You can add it again later.")) return;
  try {
    const response = await fetch("/api/key", { method: "DELETE" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not delete the key.");
    keyDialog.close();
    await refreshSession();
    showToast("Your saved key was removed.", "success");
  } catch (error) {
    showToast(error.message, "error");
  }
});

document.querySelector("#logout-button").addEventListener("click", async () => {
  try {
    const response = await fetch("/api/logout", { method: "POST" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not log out.");
    Object.values(state.files).forEach((entry) => URL.revokeObjectURL(entry.previewUrl));
    state.files = {};
    if (state.resultUrl?.startsWith("blob:")) URL.revokeObjectURL(state.resultUrl);
    state.resultUrl = null;
    resultImage.removeAttribute("src");
    previewCard.classList.remove("has-result");
    resetPreviewHover();
    resultImage.classList.add("hidden");
    previewEmpty.classList.remove("hidden");
    imageActions.classList.add("hidden");
    renderUploads();
    await refreshSession();
    showToast("You are logged out.", "success");
  } catch (error) {
    showToast(error.message, "error");
  }
});

document.querySelector("#login-button").addEventListener("click", async () => {
  try {
    const response = await fetch("/api/login", { method: "POST" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not sign in.");
    await refreshSession();
    showToast("You are signed in.", "success");
  } catch (error) {
    showToast(error.message, "error");
  }
});

function resetPreviewHover() {
  previewCard.style.setProperty("--mx", "50%");
  previewCard.style.setProperty("--my", "50%");
  previewCard.style.setProperty("--star-x", "0px");
  previewCard.style.setProperty("--star-y", "0px");
}

previewCard.addEventListener("pointermove", (event) => {
  if (previewCard.classList.contains("has-result")) return;
  const bounds = previewCard.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const x = event.clientX - bounds.left;
  const y = event.clientY - bounds.top;
  const px = Math.max(0, Math.min(1, x / bounds.width));
  const py = Math.max(0, Math.min(1, y / bounds.height));
  previewCard.style.setProperty("--mx", `${px * 100}%`);
  previewCard.style.setProperty("--my", `${py * 100}%`);
  if (hasPrecisePointer) {
    previewCard.style.setProperty("--star-x", `${((px - 0.5) * -16).toFixed(1)}px`);
    previewCard.style.setProperty("--star-y", `${((py - 0.5) * -12).toFixed(1)}px`);
  }
});

previewCard.addEventListener("pointerleave", () => {
  resetPreviewHover();
});

window.addEventListener("beforeunload", () => {
  Object.values(state.files).forEach((entry) => URL.revokeObjectURL(entry.previewUrl));
  if (state.resultUrl?.startsWith("blob:")) URL.revokeObjectURL(state.resultUrl);
});

renderUploads();
refreshSession();
