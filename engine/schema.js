// Small helpers for the JSON Schemas in prompts.js.

// OpenAI's strict mode (used by Codex) needs every object to list all its properties as
// required and to forbid extra ones. Claude and Gemini accept this stricter form too.
export function strictSchema(schema) {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, strictSchema(v)]));
  if (out.type === "object" && out.properties) {
    out.additionalProperties = false;
    out.required = Object.keys(out.properties);
  }
  return out;
}

// A placeholder value that fits the schema. The mock provider uses it so the whole app
// works with no AI at all (tests, demos, building the UI).
export function exampleFromSchema(schema, name = "value") {
  switch (schema.type) {
    case "object":
      return Object.fromEntries(Object.entries(schema.properties || {}).map(([k, v]) => [k, exampleFromSchema(v, k)]));
    case "array":
      return Array.from({ length: Math.max(1, schema.minItems || 0) }, () => exampleFromSchema(schema.items, name));
    case "integer":
    case "number":
      return Math.round(((schema.minimum ?? 1) + (schema.maximum ?? 5)) / 2);
    case "boolean":
      return true;
    default:
      return schema.enum ? schema.enum[0] : `mock ${name}`;
  }
}

// Does `value` match the schema? Returns a list of problems ([] means it matches).
// Checks types, required fields, enums and number ranges: the things code later relies on.
export function validate(value, schema, at = "$") {
  const problems = [];
  const t = schema.type;
  const isObj = value !== null && typeof value === "object" && !Array.isArray(value);
  if (t === "object") {
    if (!isObj) return [`${at} should be an object`];
    for (const key of schema.required || []) if (!(key in value)) problems.push(`${at}.${key} is missing`);
    for (const [key, sub] of Object.entries(schema.properties || {}))
      if (key in value) problems.push(...validate(value[key], sub, `${at}.${key}`));
  } else if (t === "array") {
    if (!Array.isArray(value)) return [`${at} should be a list`];
    value.forEach((item, i) => problems.push(...validate(item, schema.items, `${at}[${i}]`)));
  } else if (t === "string") {
    if (typeof value !== "string") return [`${at} should be text`];
    if (schema.enum && !schema.enum.includes(value)) problems.push(`${at} should be one of ${schema.enum.join(", ")}`);
  } else if (t === "integer" || t === "number") {
    if (typeof value !== "number" || (t === "integer" && !Number.isInteger(value))) return [`${at} should be a ${t}`];
    if (schema.minimum !== undefined && value < schema.minimum) problems.push(`${at} is below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) problems.push(`${at} is above ${schema.maximum}`);
  } else if (t === "boolean") {
    if (typeof value !== "boolean") return [`${at} should be true or false`];
  }
  return problems;
}
