// A pretend AI for tests: a right-shaped answer, sent in pieces, at a made-up cost.
import { exampleFromSchema } from "../../engine/schema.js";
export const fakeAi = ({ cost = 40_000, problem, error, answer } = {}) => ({
  model: "claude-sonnet-5-6", calls: [],
  async run({ system, schema, prompt, onStart, onText }) {
    this.calls.push({ system, prompt });
    if (error) throw error;
    if (problem) return { cost, problem };
    const result = answer || exampleFromSchema(schema), json = JSON.stringify(result);
    onStart(); for (let i = 0; i < json.length; i += 40) onText(json.slice(i, i + 40));
    return { cost, result };
  },
});
