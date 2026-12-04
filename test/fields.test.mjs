import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { generateCases } from "../dist/fields.js";

const kinds = ["text", "email", "password", "number", "tel", "url", "date", "textarea", "select", "checkbox"];
const fieldArb = fc
  .record({
    key: fc.stringMatching(/^[a-z][a-z0-9_]{0,12}$/),
    kind: fc.constantFrom(...kinds),
    required: fc.boolean(),
    min: fc.option(fc.integer({ min: 0, max: 50 }).map(String), { nil: undefined }),
    max: fc.option(fc.integer({ min: 51, max: 200 }).map(String), { nil: undefined }),
    options: fc.option(fc.array(fc.stringMatching(/^[a-z]{1,6}$/), { minLength: 1, maxLength: 5 }), { nil: undefined }),
  })
  .map((f) => ({ ...f, selector: `#${f.key}`, label: f.key, options: f.kind === "select" ? f.options ?? ["a", "b"] : undefined }));
const fieldsArb = fc.uniqueArray(fieldArb, { minLength: 1, maxLength: 8, selector: (f) => f.key });

test("every variant fills exactly the discovered fields", () => {
  fc.assert(fc.property(fieldsArb, (fields) => {
    for (const c of generateCases(fields, ["valid", "invalid", "edge", "empty", "xss"])) {
      assert.deepEqual(Object.keys(c.values).sort(), fields.map((f) => f.key).sort());
    }
  }));
});

test("valid data respects field constraints", () => {
  fc.assert(fc.property(fieldsArb, (fields) => {
    const [c] = generateCases(fields, ["valid"]);
    for (const f of fields) {
      const v = c.values[f.key];
      if (f.kind === "email") assert.match(v, /^[^@\s]+@[^@\s]+\.[^@\s]+$/);
      if (f.kind === "select") assert.ok(f.options.includes(v));
      if (f.kind === "number") {
        if (f.min !== undefined) assert.ok(Number(v) >= Number(f.min), `${v} < min ${f.min}`);
        if (f.max !== undefined) assert.ok(Number(v) <= Number(f.max), `${v} > max ${f.max}`);
      }
    }
  }));
});

test("expectations match the variant", () => {
  fc.assert(fc.property(fieldsArb, (fields) => {
    const by = Object.fromEntries(generateCases(fields, ["valid", "invalid", "edge", "empty", "xss"]).map((c) => [c.name, c.expect]));
    assert.deepEqual(by, { valid: "accepted", invalid: "rejected", edge: "accepted", empty: "rejected", xss: "safe" });
  }));
});
