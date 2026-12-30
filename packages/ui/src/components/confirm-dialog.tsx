import { Button } from "./button.tsx";
import { Dialog, type DialogProps } from "./dialog.tsx";

export interface ConfirmDialogProps extends Omit<DialogProps, "actions" | "onOpenChange" | "trigger"> {
  /** What the action's button says. */
  readonly action: string;
  readonly variant?: "destructive" | "primary" | "secondary";
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  /** The action is on its way and cannot be taken back: the question stays until it settles. */
  readonly busy?: boolean;
  /** The action's button spins, while the question can still be left. */
  readonly loading?: boolean;
  /** The action cannot be taken now. */
  readonly disabled?: boolean;
}

/** A question with two answers: Cancel, and the one action it asks about. */
export function ConfirmDialog({
  action,
  variant = "destructive",
  onConfirm,
  onCancel,
  busy = false,
  loading = busy,
  disabled = false,
  open = true,
  ...dialog
}: ConfirmDialogProps) {
  return (
    <Dialog
      {...dialog}
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant={variant} loading={loading} disabled={disabled} onClick={onConfirm}>
            {action}
          </Button>
        </>
      }
    />
  );
}
