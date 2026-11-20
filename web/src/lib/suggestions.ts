import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { keys as taskKeys, type Difficulty, type Task } from "./tasks";

export interface Suggestion {
  id: string;
  kind: "mentor" | "boost";
  title: string;
  detail: string | null;
  fromName: string | null;
  listId: string | null;
  minutes: number | null;
  difficulty: Difficulty | null;
  day: string | null;
  reason: string | null;
  status: "open" | "added" | "notNow" | "declined";
  taskId: string | null;
  createdAt: string;
}

export interface Answer {
  suggestion: Suggestion;
  task: Task | null;
}

export function useSuggestions(include?: string | null) {
  return useQuery({
    queryKey: ["suggestions", include ?? ""],
    queryFn: () => api<Suggestion[]>(`/suggestions${include ? `?include=${encodeURIComponent(include)}` : ""}`),
    staleTime: 60_000,
  });
}

export function useSuggestionAnswer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: "add" | "not-now" | "undo" }) => api<Answer>(`/suggestions/${id}/${action}`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["suggestions"] });
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      void qc.invalidateQueries({ queryKey: ["notices"] });
    },
  });
}
