import { useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "@/api/client";
import { FormError } from "@/features/auth/AuthShell";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Dialog } from "@/ui/primitives";

export interface EditFieldDef { name: string; label: string; defaultValue?: string | null; inputMode?: "decimal" | "numeric" | "tel" | "text"; type?: "password" | "text" }

/**
 * One dialog for every edit (owner/manager): fields in, Save out, and an optional delete that asks twice.
 * `onSave` gets the form values by name and throws to show the server's message.
 */
export function EditDialog({ title, fields, extra, onSave, onDelete, deleteLabel = "Delete", onClose }: {
  title: string; fields: EditFieldDef[]; extra?: ReactNode; deleteLabel?: string;
  onSave?: (values: Record<string, string>) => Promise<unknown>; onDelete?: () => Promise<unknown>; onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setError(null);
    try { await fn(); onClose(); } catch (e) { setError(e instanceof ApiError ? e.message : "Couldn't save."); } finally { setBusy(false); }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (onSave) void run(() => onSave(values));
  }
  return (
    <Dialog open onClose={onClose} title={confirm ? "Are you sure?" : title}>
      <form onSubmit={submit} className="space-y-4">
        <FormError message={error} />
        {confirm ? (
          <>
            <p className="text-text-2">{deleteLabel}? This can't be undone here.</p>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" className="flex-1" onClick={() => setConfirm(false)}>No</Button>
              <Button type="button" className="flex-1 !bg-danger" loading={busy} onClick={() => void run(onDelete!)}>Yes, {deleteLabel.toLowerCase()}</Button>
            </div>
          </>
        ) : (
          <>
            {fields.map((f) => <Field key={f.name} label={f.label} name={f.name} defaultValue={f.defaultValue ?? ""} inputMode={f.inputMode} type={f.type} />)}
            {extra}
            <div className="flex gap-2">
              {onDelete && <Button type="button" variant="ghost" className="flex-1 text-danger" onClick={() => setConfirm(true)}>{deleteLabel}</Button>}
              {onSave && <Button type="submit" className="flex-1" loading={busy}>Save</Button>}
            </div>
          </>
        )}
      </form>
    </Dialog>
  );
}
