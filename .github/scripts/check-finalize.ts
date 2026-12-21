// Workflow copy of housekeeping/appliances/check-finalize.ts.
// Differences to the original:
//  - skips `*.odm.json` files (different format, not disc JSONs)
//  - in a pull request that touches no release folder, nothing is checked
//    (the original would scan the whole repository)
//  - runs from the repository root, see files.ts

import { getModifiedReleases, isPullRequest, releaseOf } from "./files";

const errors: Record<
  string,
  { line?: number; content: string; type?: "error" | "warning" }[]
> = {};

const releaseFolders = await getModifiedReleases();
if (isPullRequest && releaseFolders.length === 0) {
  console.log("No release folders modified; nothing to check.");
  process.exit(0);
}
if (releaseFolders.length !== 0) {
  console.log(
    `Validating ${releaseFolders.length} applicable folders:\n- ${releaseFolders.join("\n- ")}\n`,
  );
}

const files = new Bun.Glob("data/**/disc*.json");
for await (const file of files.scan()) {
  // Placeholder discs have no logs, summary, or titles.
  if (file.endsWith(".placeholder.json")) continue;
  // ODM manifests use a different format; they are validated by the schema job.
  if (file.endsWith(".odm.json")) continue;

  if (
    releaseFolders.length !== 0 &&
    !releaseFolders.includes(releaseOf(file))
  ) {
    continue;
  }

  errors[file] = [];
  const e = errors[file];

  // biome-ignore lint/style/noNonNullAssertion: the path will have at least one slash
  const filename = file.split("/").slice(-1)[0]!;
  const match = filename.match(/^disc(\d+)\.json$/);
  const fileIndex = match ? Number(match[1]) : -1;

  const content = await Bun.file(file).json();
  if (!content.Index || Number.isNaN(content.Index)) {
    e.push({ line: 2, content: "Missing or invalid `Index`" });
  } else if (fileIndex !== -1 && fileIndex !== content.Index) {
    e.push({
      line: 2,
      content: `\`Index\` does not match index of disc according to filename (${content.Index} != ${fileIndex})`,
    });
  }

  if (!content.ContentHash) {
    e.push({
      content: "Missing `ContentHash` in JSON file",
      type: "warning",
    });
  }

  if (!content.Titles?.length) {
    e.push({
      content:
        "No titles present in JSON file; this release may not have been finalized",
    });
  }
}

let code = 0;
for (const [file, es] of Object.entries(errors)) {
  if (es.length === 0) continue;

  console.log(`::group::${file.replace(/^data\//, "")}`);
  for (const e of es) {
    const level = e.type === "warning" ? "warning" : "error";
    if (level === "error") code = 1;
    console.log(
      `::${level} file=${file}${e.line === undefined ? "" : `,line=${e.line}`}::${e.content}`,
    );
  }
  console.log("::endgroup::");
}
if (code === 0) console.log("Everything looks good!");
process.exit(code);
