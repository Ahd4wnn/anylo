import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Trash2, UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "@/api/client";
import { FormError } from "@/features/auth/AuthShell";
import { useAuth } from "@/features/auth/store";
import { useStaff, type Staff } from "@/features/shop/api";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Select } from "@/ui/Select";
import { EditDialog } from "@/ui/EditDialog";
import { Badge, Dialog, Section, useToast } from "@/ui/primitives";

export function AddStaffForm({ onCreated }: { onCreated: (s: Staff) => void }) {
  const canManagers = useAuth((s) => s.can("staff.managers"));
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: (body: Record<string, string | null>) => api<Staff>("/shop/staff", { method: "POST", json: body }),
    onSuccess: (c) => { void qc.invalidateQueries({ queryKey: ["staff"] }); onCreated(c); },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Couldn't add this person."),
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setError(null);
    create.mutate({ ...f, phone: f.phone?.trim() || null });
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <FormError message={error} />
      <Field label="Full name" name="full_name" required />
      <Field label="Email (used to log in)" name="email" type="email" required />
      <Field label="Mobile (optional)" name="phone" inputMode="numeric" maxLength={10} />
      <Field label="Password for them" name="password" type="password" required minLength={8} hint="At least 8 characters. Tell them yourself; you can change it any time." />
      <Select label="Role" name="role" defaultValue="salesperson"
        options={[{ value: "salesperson", label: "Salesperson: makes bills" }, ...(canManagers ? [{ value: "manager", label: "Manager: runs the shop" }] : [])]} />
      <Button type="submit" className="w-full" loading={create.isPending}><UserPlus className="h-4 w-4" aria-hidden />Add staff</Button>
    </form>
  );
}

export function StaffPanel() {
  const { data: staff = [], isLoading } = useStaff();
  const me = useAuth((s) => s.me);
  const canManagers = useAuth((s) => s.can("staff.managers"));
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const [adding, setAdding] = useState(false);
  const [settingPw, setSettingPw] = useState<Staff | null>(null);
  const [deleting, setDeleting] = useState<Staff | null>(null);

  const [editing, setEditing] = useState<Staff | null>(null);
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; is_active: boolean }) => api(`/shop/staff/${id}`, { method: "PATCH", json: body }),
    onSuccess: (_d, v) => { void qc.invalidateQueries({ queryKey: ["staff"] }); toast(v.is_active ? "Switched on" : "Switched off. They've been logged out."); },
  });

  return (
    <Section title="Staff" description="Each person gets their own login, so every bill shows who made it."
      footer={<Button size="md" onClick={() => setAdding(true)}><UserPlus className="h-4 w-4" aria-hidden />Add staff</Button>}>
      {settingPw && <EditDialog title={`New password for ${settingPw.full_name}`} onClose={() => setSettingPw(null)}
        fields={[{ name: "password", label: "New password (at least 8 characters)", type: "password" }]}
        extra={<p className="text-sm text-text-2">They're logged out everywhere and log in again with this password.</p>}
        onSave={async (v) => { await api(`/shop/staff/${settingPw.id}/reset-password`, { method: "POST", json: { password: v.password } }); toast("Password changed"); }} />}
      {deleting && <EditDialog title={`Delete ${deleting.full_name}`} fields={[]} deleteLabel="Delete staff" onClose={() => setDeleting(null)}
        extra={<p className="text-text-2">Their login stops working. Old bills still show their name.</p>}
        onDelete={async () => { await api(`/shop/staff/${deleting.id}`, { method: "DELETE" }); void qc.invalidateQueries({ queryKey: ["staff"] }); toast("Staff deleted"); }} />}
      {editing && <EditDialog title={`Edit ${editing.full_name}`} onClose={() => setEditing(null)}
        fields={[{ name: "full_name", label: "Name", defaultValue: editing.full_name }]}
        extra={<label className="block text-sm font-semibold">Role
          <select name="role" defaultValue={editing.role} className="mt-1 h-12 w-full rounded-md border border-border-strong bg-surface px-3 font-normal">
            <option value="salesperson">Salesperson</option>{canManagers && <option value="manager">Manager</option>}
          </select></label>}
        onSave={async (v) => { await api(`/shop/staff/${editing.id}`, { method: "PATCH", json: { full_name: v.full_name, role: v.role } }); void qc.invalidateQueries({ queryKey: ["staff"] }); toast("Saved"); }} />}
      {isLoading ? <p className="text-text-2">Loading…</p> : staff.length === 0 ? (
        <p className="rounded-lg bg-surface-2 p-5 text-center text-text-2">No staff yet. Add a salesperson so they can make bills on their own login.</p>
      ) : (
        <ul className="divide-y divide-border">
          {staff.map((s) => {
            const locked = s.role === "manager" && !canManagers;
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary-soft font-semibold text-on-primary-soft">{s.full_name[0]}</div>
                <div className="min-w-0 flex-1">
                  <p className={`truncate font-medium ${s.is_active ? "" : "text-text-3 line-through"}`}>{s.full_name}</p>
                  <p className="truncate text-sm text-text-2">{s.email}</p>
                </div>
                <Badge tone={s.role === "manager" ? "brand" : "neutral"}>{s.role === "manager" ? "Manager" : "Salesperson"}</Badge>
                {s.must_change_password && s.is_active && <Badge tone="warning">Not logged in yet</Badge>}
                {!locked && s.id !== me?.user.id && (
                  <div className="flex gap-1">
                    <Button variant="ghost" size="md" onClick={() => setSettingPw(s)} aria-label={`New password for ${s.full_name}`}><KeyRound className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="md" onClick={() => setEditing(s)}>Edit</Button>
                    <Button variant="ghost" size="md" onClick={() => update.mutate({ id: s.id, is_active: !s.is_active })}>{s.is_active ? "Switch off" : "Switch on"}</Button>
                    <Button variant="ghost" size="md" onClick={() => setDeleting(s)} aria-label={`Delete ${s.full_name}`}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Dialog open={adding} onClose={() => setAdding(false)} title="Add staff">
        <AddStaffForm onCreated={(c) => { setAdding(false); toast(`${c.full_name} added. They log in with ${c.email} and the password you set.`); }} />
      </Dialog>
    </Section>
  );
}
