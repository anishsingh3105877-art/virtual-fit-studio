export function interactionText(result) {
  if (!result || typeof result !== "object") return "";
  if (typeof result.output_text === "string" && result.output_text.trim()) {
    return result.output_text.trim();
  }
  const outputs = [
    ...(Array.isArray(result.output) ? result.output : []),
    ...(Array.isArray(result.steps)
      ? result.steps.flatMap((step) => step.type === "model_output" && Array.isArray(step.content) ? step.content : [])
      : [])
  ];
  return outputs
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text.trim())
    .filter(Boolean)
    .join(" ");
}

export function interactionImage(result) {
  if (!result || typeof result !== "object") return null;
  if (result.output_image && typeof result.output_image.data === "string" && result.output_image.data) {
    return result.output_image;
  }
  const outputs = [
    ...(Array.isArray(result.output) ? result.output : []),
    ...(Array.isArray(result.steps)
      ? result.steps.flatMap((step) => step.type === "model_output" && Array.isArray(step.content) ? step.content : [])
      : [])
  ];
  return outputs.find((part) => part?.type === "image" && typeof part.data === "string" && part.data) || null;
}
