/** Home page match list with loading/error/retry states. */
import { useCallback, useEffect, useState } from "react";
import { ApiError, fetchMatches } from "../api/client.js";
import type { Match } from "../api/types.js";

interface MatchesState {
  phase: "loading" | "ready" | "error";
  error: string | null;
  matches: Match[];
}

export function useMatches(): MatchesState & { reload(): void } {
  const [state, setState] = useState<MatchesState>({
    phase: "loading",
    error: null,
    matches: [],
  });

  const load = useCallback(async (): Promise<void> => {
    setState((previous) => ({ ...previous, phase: "loading", error: null }));
    try {
      const response = await fetchMatches();
      setState({ phase: "ready", error: null, matches: response.matches });
    } catch (cause) {
      setState({
        phase: "error",
        error: cause instanceof ApiError ? cause.message : "Failed to load matches",
        matches: [],
      });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return { ...state, reload: () => void load() };
}
