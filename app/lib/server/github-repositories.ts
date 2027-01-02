import type { GitHubRepositoryOption } from "../github-repository";
import { readGitHubResponse } from "./github-read";

type GitHubRepository = {
  full_name: string;
  private: boolean;
  visibility?: string;
  default_branch?: string | null;
};

export async function listGitHubRepositories(token: string): Promise<GitHubRepositoryOption[]> {
  const repositories: GitHubRepositoryOption[] = [];
  for (let page = 1; page <= 20; page++) {
    const response = await readGitHubResponse(
      `/user/repos?per_page=100&sort=full_name&affiliation=owner,collaborator,organization_member&page=${page}`,
      token,
    );
    const entries = await response.json() as GitHubRepository[];
    for (const entry of entries) {
      repositories.push({
        fullName: entry.full_name,
        visibility: entry.visibility === "internal" ? "internal" : entry.private ? "private" : "public",
        defaultBranch: entry.default_branch ?? null,
      });
    }
    if (!/;\s*rel="next"/.test(response.headers.get("link") ?? "")) return repositories;
  }
  return repositories;
}
