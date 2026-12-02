import { useState, useEffect } from "react";
import { Provider } from "#/types/settings";
import { GitRepository } from "#/types/git";
import GitService from "#/api/git-service/git-service.api";

export function useUrlSearch(
  inputValue: string,
  provider: Provider | null | undefined,
) {
  const [urlSearchResults, setUrlSearchResults] = useState<GitRepository[]>([]);
  const [isUrlSearchLoading, setIsUrlSearchLoading] = useState(false);

  useEffect(() => {
    // Guard against null/undefined provider to prevent sending requests via
    // the cloud proxy before providers have loaded.
    if (!provider) {
      setUrlSearchResults([]);
      return;
    }

    if (!inputValue.startsWith("https://")) {
      setUrlSearchResults([]);
      return;
    }

    const match = inputValue.match(/https:\/\/[^/]+\/([^/]+\/[^/]+)/);
    if (!match) {
      setUrlSearchResults([]);
      return;
    }

    const repoName = match[1];
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setIsUrlSearchLoading(true);
      try {
        const repositories = await GitService.searchGitRepositories(
          repoName,
          provider,
          3,
        );
        if (!cancelled) setUrlSearchResults(repositories.items);
      } catch {
        if (!cancelled) setUrlSearchResults([]);
      } finally {
        if (!cancelled) setIsUrlSearchLoading(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inputValue, provider]);

  return { urlSearchResults, isUrlSearchLoading };
}
