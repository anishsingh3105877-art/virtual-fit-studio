import assert from "node:assert/strict";
import test from "node:test";
import { generationPrompt } from "../generation.mjs";

test("numbers each model and product reference in the prompt", () => {
  const prompt = generationPrompt({
    mode: "top",
    pose: "front",
    prompt: "",
    images: [{ slot: "model" }, { slot: "top" }]
  });

  assert.match(prompt, /MODEL PHOTO: image part 2\./);
  assert.match(prompt, /TOP PRODUCT MOCKUP: image part 3\./);
});

test("frames bottom-wear results from the waist to the feet", () => {
  const prompt = generationPrompt({
    mode: "bottom",
    pose: "front",
    prompt: "",
    images: [{ slot: "model" }, { slot: "bottom" }]
  });

  assert.match(prompt, /waist to the feet/);
  assert.match(prompt, /original top clothing unchanged/);
});
