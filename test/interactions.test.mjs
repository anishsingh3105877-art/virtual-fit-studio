import assert from "node:assert/strict";
import test from "node:test";
import { interactionImage, interactionText } from "../interactions.mjs";

test("reads text from the Interactions API model-output steps", () => {
  const result = {
    steps: [
      { type: "user_input", content: [{ type: "text", text: "ignore" }] },
      { type: "model_output", content: [{ type: "text", text: " ADULT " }] }
    ]
  };

  assert.equal(interactionText(result), "ADULT");
});

test("prefers the top-level output_text when available", () => {
  assert.equal(interactionText({
    output_text: "ADULT",
    steps: [{ content: [{ type: "text", text: "NOT_ADULT" }] }]
  }), "ADULT");
});

test("ignores non-text output and malformed responses", () => {
  assert.equal(interactionText({ steps: [{ content: [{ type: "image", data: "unused" }] }] }), "");
  assert.equal(interactionText(null), "");
});

test("reads generated images from model-output steps", () => {
  const result = {
    steps: [
      { type: "user_input", content: [{ type: "image", data: "input-image" }] },
      { type: "model_output", content: [{ type: "image", mime_type: "image/png", data: "generated-image" }] }
    ]
  };

  assert.deepEqual(interactionImage(result), {
    type: "image",
    mime_type: "image/png",
    data: "generated-image"
  });
});

test("uses the top-level generated image when provided", () => {
  const image = { data: "generated-image", mime_type: "image/png" };
  assert.equal(interactionImage({ output_image: image }), image);
});
