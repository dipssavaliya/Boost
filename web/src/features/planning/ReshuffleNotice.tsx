import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { keys, type Reshuffle } from "../../lib/tasks";
import { tr } from "../../lib/format";

/** After Boost moves things around, say what changed and offer Undo. */
export function ReshuffleNotice({ reshuffle, onClose }: { reshuffle: Reshuffle | null; onClose: () => void }) {
  const qc = useQueryClient();
  const undo = useMutation({
    mutationFn: () => api(`/reshuffles/${reshuffle!.id}/undo`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.all });
      onClose();
    },
  });
  if (!reshuffle) return null;
  return (
    <div className="reshuffle" role="status">
      <p>
        <strong>{tr(reshuffle.message)}</strong>
        {undo.isError && <span className="small"> {errorMessage(undo.error)}</span>}
      </p>
      <div className="row">
        <Button size="sm" onClick={() => undo.mutate()} busy={undo.isPending} busyLabel={tr("Undoing…")}>
          {tr("Undo")}
        </Button>
        <Button size="sm" onClick={onClose}>
          {tr("OK")}
        </Button>
      </div>
    </div>
  );
}
