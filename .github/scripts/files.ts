// Shared helpers for the workflow copies of the housekeeping checks.
// Runs from the repository root and has no npm dependencies
// (GitHub API via fetch instead of octokit).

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

export const getModifiedFiles = async (): Promise<string[]> => {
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
export const releaseOf = (path: string) => path.split("/").slice(0, 4).join("/");

export const getModifiedReleases = async (): Promise<string[]> => {
  const releases = new Set<string>();
  for (const file of await getModifiedFiles()) {
    if (file.split("/")[4]) releases.add(releaseOf(file));
  }
  return Array.from(releases);
};

export const isPullRequest = event === "pull_request";
