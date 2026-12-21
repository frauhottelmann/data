// Validates the given *.odm.json files (NUL-separated on stdin) against the
// Optical Disc Manifest schema. Findings are reported as GitHub annotations.
// Set ODM_STRICT=true to fail the run on schema violations (default: warn only).
const fs = require("fs");
const Ajv2020 = require("ajv/dist/2020");
const addFormats = require("ajv-formats");

const schema = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const strict = process.env.ODM_STRICT === "true";
const level = strict ? "error" : "warning";
const MAX_ERRORS = 5;

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);

const files = fs.readFileSync(0, "utf8").split("\0").filter(Boolean);
let invalid = 0;
for (const file of files) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    invalid++;
    console.log(`::error file=${file}::Invalid JSON: ${e.message}`);
    continue;
  }
  if (validate(data)) continue;
  invalid++;
  // Collapse repeated errors (e.g. one per stream) to keep annotations readable.
  const seen = new Map();
  for (const e of validate.errors) {
    const key = `${e.instancePath.replace(/\/\d+/g, "/*") || "/"}: ${e.message}${
      e.params.additionalProperty ? ` ('${e.params.additionalProperty}')` : ""
    }`;
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  const lines = [...seen].slice(0, MAX_ERRORS).map(([k, n]) => `${k}${n > 1 ? ` (x${n})` : ""}`);
  if (seen.size > MAX_ERRORS) lines.push(`... and ${seen.size - MAX_ERRORS} more`);
  console.log(`::${level} file=${file}::Does not match ODM schema:%0A${lines.join("%0A")}`);
}
console.log(`Checked ${files.length} ODM file(s), ${invalid} not schema-conformant.`);
process.exit(strict && invalid ? 1 : 0);
