// A fake provider: instant, free, offline. Returns placeholder data shaped by the schema.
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

  async ask({ schema }) {
    return exampleFromSchema(schema);
  },
};
