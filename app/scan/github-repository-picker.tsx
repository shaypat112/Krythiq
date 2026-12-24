"use client";

import { useEffect, useRef, useState } from "react";
import { Combobox } from "@base-ui/react";
import { Check, ChevronDown, LoaderCircle, RotateCw } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/app/lib/supabase";
import { buildAuthHeaders } from "@/app/lib/http";
import type { GitHubRepositoryOption } from "@/app/lib/github-repository";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Result = { repos: GitHubRepositoryOption[] } | { message: string };

export function GitHubRepositoryPicker({
  onSelect,
  disabled,
}: {
  onSelect: (repository: string) => void;
  disabled: boolean;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; data: Result }>();
  const data = result?.attempt === attempt ? result.data : undefined;
  const repos = data && "repos" in data ? data.repos : [];
  const loading = !data;

  useEffect(() => {
    const controller = new AbortController();
    const load = async (): Promise<Result> => {
      const { data: sessionData } = await createClient().auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) return { message: "Sign in to browse GitHub repositories." };

      const response = await fetch("/api/github/repos", {
        headers: buildAuthHeaders(token),
        signal: controller.signal,
        cache: "no-store",
      });
      if (response.status === 409)
        return { message: "Reconnect GitHub to refresh repository access." };
      if (response.status === 429)
        return {
          message:
            "GitHub is rate-limiting repository requests. Try again shortly.",
        };
      if (!response.ok) throw new Error("Unable to load repositories.");
      const { repos } = (await response.json()) as {
        repos: GitHubRepositoryOption[];
      };
      return { repos };
    };

    void load()
      .catch((): Result => ({
        message: "Couldn't load GitHub repositories. Try refreshing.",
      }))
      .then((data) => {
        if (!controller.signal.aborted) setResult({ attempt, data });
      });
    return () => controller.abort();
  }, [attempt]);

  return (
    <div ref={anchor} className="mt-2 max-w-2xl">
      <div className="flex flex-wrap items-center gap-2">
        <Combobox.Root<GitHubRepositoryOption>
          items={repos}
          itemToStringLabel={(repo) => repo.fullName}
          value={null}
          disabled={disabled || loading || repos.length === 0}
          onValueChange={(repo) => {
            if (repo) onSelect(repo.fullName);
          }}
        >
          <Combobox.Trigger
            aria-label="Browse GitHub repositories"
            render={<Button type="button" size="sm" variant="glass" />}
            className="max-w-full max-sm:min-h-11"
          >
            Browse GitHub repositories <ChevronDown aria-hidden="true" />
          </Combobox.Trigger>
          <Combobox.Portal>
            <Combobox.Positioner
              anchor={anchor}
              align="start"
              sideOffset={6}
              collisionPadding={12}
              className="z-50 w-(--anchor-width) max-w-(--available-width)"
            >
              <Combobox.Popup
                aria-label="Choose a GitHub repository"
                initialFocus={search}
                className="flex max-h-(--available-height) min-w-0 flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0d0f14] p-2 text-white shadow-xl"
              >
                <Combobox.Input
                  ref={search}
                  render={<Input />}
                  aria-label="Search GitHub repositories"
                  placeholder="Search by owner or repository"
                  className="shrink-0 border-white/10 bg-white/[0.04] focus-visible:ring-sky-400/40 dark:bg-white/[0.04]"
                />
                <Combobox.Empty className="py-3 text-sm text-muted-foreground empty:hidden">
                  No matches. You can enter a repository manually.
                </Combobox.Empty>
                <Combobox.List
                  aria-label="GitHub repositories"
                  className="mt-1 max-h-64 min-h-0 overflow-y-auto overscroll-contain"
                >
                  {(repo: GitHubRepositoryOption) => (
                    <Combobox.Item
                      key={repo.fullName}
                      value={repo}
                      className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 outline-none data-highlighted:bg-sky-400/15 data-highlighted:ring-1 data-highlighted:ring-inset data-highlighted:ring-sky-400/50"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block break-all text-sm font-medium">
                          {repo.fullName}
                        </span>
                        {repo.defaultBranch && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {repo.defaultBranch}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 rounded-md border border-white/10 px-1.5 py-0.5 text-xs capitalize text-muted-foreground">
                        {repo.visibility}
                      </span>
                      <Combobox.ItemIndicator>
                        <Check className="size-4" />
                      </Combobox.ItemIndicator>
                    </Combobox.Item>
                  )}
                </Combobox.List>
              </Combobox.Popup>
            </Combobox.Positioner>
          </Combobox.Portal>
        </Combobox.Root>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Refresh GitHub repositories"
          title="Refresh GitHub repositories"
          disabled={disabled || loading}
          onClick={() => setAttempt((current) => current + 1)}
          className="max-sm:size-11"
        >
          {loading ? <LoaderCircle className="animate-spin" /> : <RotateCw />}
        </Button>
      </div>
      <p
        role="status"
        className="mt-2 text-xs text-muted-foreground empty:hidden"
      >
        {loading && "Loading GitHub repositories…"}
        {data &&
          "repos" in data &&
          data.repos.length === 0 &&
          "No repositories available. Enter an owner/repo or GitHub URL above."}
        {data && "message" in data && (
          <>
            {data.message} You can still enter a repository above.{" "}
            <Link
              href="/settings?section=integrations"
              className="underline underline-offset-2"
            >
              GitHub settings
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
