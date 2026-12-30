// A fake provider: instant, free, offline. Uses the feature's mock builder if it has one,
// otherwise placeholder data shaped by the schema.
// Tests use it, and the UI can be built against it before any real AI is connected.
import { exampleFromSchema } from "../schema.js";

export const mock = {
  id: "mock",
  label: "Mock (no AI)",
  via: "built in",
  setup: "",

  async detect() {
    return { installed: true, signedIn: true };
  },

  async ask({ schema, mock, onPartial }) {
    const out = mock ? mock() : exampleFromSchema(schema);
    onPartial?.(JSON.stringify(out)); // like the real ones: the first part can show early
    return out;
  },
};
