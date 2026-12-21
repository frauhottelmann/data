// Workflow copy of housekeeping/appliances/check-finalize.ts (+ files.ts).
// Differences to the original:
//  - skips `*.odm.json` files (different format, not disc JSONs)
//  - runs from the repository root and has no npm dependencies
//    (GitHub API via fetch instead of octokit)

const event = process.env.GITHUB_EVENT_NAME;
const repoFull = process.env.GITHUB_REPOSITORY;

const getPullRequestNumber = async (): Promise<number | undefined> => {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (eventPath) {
    try {
      const payload = await Bun.file(eventPath).json();
      const num = payload?.pull_request?.number;
      if (typeof num === "number" && Number.isInteger(num)) return num;
    } catch {
      // fall through to ref-name parsing
    }
  }
  // For pull requests, GITHUB_REF_NAME is <pr_number>/merge.
  const refNumber = Number(process.env.GITHUB_REF_NAME?.split("/")[0]);
  return Number.isInteger(refNumber) ? refNumber : undefined;
};

const getModifiedFiles = async (): Promise<string[]> => {
  if (event !== "pull_request") return [];

  const prNumber = await getPullRequestNumber();
  if (prNumber === undefined || !repoFull) {
    console.warn(
      "Could not determine the pull request number; skipping file scoping.",
    );
    return [];
  }

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "disc-data-check",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const files: { filename: string; status: string }[] = [];
  // the API returns at most 3000 files, 100 per page
  for (let page = 1; page <= 30; page++) {
    const res = await fetch(
      `https://api.github.com/repos/${repoFull}/pulls/${prNumber}/files?per_page=100&page=${page}`,
      { headers },
    );
    if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
    const batch = (await res.json()) as { filename: string; status: string }[];
    files.push(...batch);
    if (batch.length < 100) break;
  }
  return files
    .filter((d) => d.status !== "renamed" && d.status !== "unchanged")
    .map((d) => d.filename);
};

// data/<type>/<title>/<release>
const releaseOf = (path: string) => path.split("/").slice(0, 4).join("/");

const getModifiedReleases = async (): Promise<string[]> => {
  const releases = new Set<string>();
  for (const file of await getModifiedFiles()) {
    if (file.split("/")[4]) releases.add(releaseOf(file));
  }
  return Array.from(releases);
};

const errors: Record<
  string,
  { line?: number; content: string; type?: "error" | "warning" }[]
> = {};

const releaseFolders = await getModifiedReleases();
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
