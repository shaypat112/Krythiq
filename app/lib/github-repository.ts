export type GitHubRepositoryOption = {
  fullName: string;
  visibility: "public" | "private" | "internal";
  defaultBranch: string | null;
};

export function normalizeGitHubRepository(value: string): string | null {
  const slug = value.trim().replace(/^(?:https:\/\/)?github\.com\//i, "").replace(/\/$/, "").replace(/\.git$/, "");
  if (!/^[\w-]+\/[\w.-]+$/.test(slug) || /\/\.{1,2}$/.test(slug)) return null;
  return `https://github.com/${slug}`;
}
