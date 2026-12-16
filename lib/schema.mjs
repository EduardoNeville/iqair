// Minimal JSON-schema subset validator for ENDPOINTS[].input. Returns null when
// the value matches, or a short message naming the offending field.
const ARTICLES = {
  object: "an object",
  array: "an array",
  string: "a string",
  integer: "an integer",
  number: "a number",
  boolean: "a boolean",
};

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

const typeOk = (type, v) =>
  type === "object" ? isObject(v)
  : type === "integer" ? Number.isInteger(v)
  : type === "number" ? typeof v === "number" && Number.isFinite(v)
  : type === "array" ? Array.isArray(v)
  : typeof v === type; // string / boolean; anything else passes through

export function validateInput(schema, input, path = "input") {
  if (!schema) return null;
  if (schema.type && !typeOk(schema.type, input)) {
    return `${path} must be ${ARTICLES[schema.type] ?? schema.type}`;
  }
  if (typeof input === "number") {
    if (schema.minimum !== undefined && input < schema.minimum) return `${path} must be >= ${schema.minimum}`;
    if (schema.maximum !== undefined && input > schema.maximum) return `${path} must be <= ${schema.maximum}`;
  }
  if (!isObject(input)) return null;
  for (const key of schema.required ?? []) {
    if (input[key] === undefined) return `${path}.${key} is required`;
  }
  const props = schema.properties ?? {};
  if (schema.additionalProperties === false) {
    const extra = Object.keys(input).find((k) => !Object.hasOwn(props, k));
    if (extra) return `${path}.${extra} is not allowed`;
  }
  for (const [key, sub] of Object.entries(props)) {
    if (input[key] === undefined) continue;
    const msg = validateInput(sub, input[key], `${path}.${key}`);
    if (msg) return msg;
  }
  return null;
}
