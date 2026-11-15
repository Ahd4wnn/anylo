import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, RotateCcw, Send, Trash2, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "@/api/client";
import { FormError } from "@/features/auth/AuthShell";
import { Button } from "@/ui/Button";
import { Badge, Dialog, PageHeader, Section, useToast } from "@/ui/primitives";
import { ago, date, err, Pager, PersonActions, ReasonDialog, rupees, SearchBox, Tile, useDebounced, type Page } from "./AdminPages";

const field = "h-12 w-full rounded-lg border border-border-strong bg-surface px-3";
const today = () => new Date().toLocaleDateString("en-CA");
const monthStart = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toLocaleDateString("en-CA"); };

// --- staff ---

interface StaffRow { id: string; full_name: string; email: string; phone: string | null; role: string; is_active: boolean; last_login_at: string | null; created_at: string; shop_id: string | null; shop_name: string | null; bills: number; last_bill_at: string | null }

export function AdminStaff() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const qc = useQueryClient();
  useEffect(() => setPage(1), [dq]);
  const { data } = useQuery({
    queryKey: ["admin", "staff", dq, page],
    queryFn: () => api<Page<StaffRow>>(`/admin/staff?${new URLSearchParams({ q: dq, page: String(page) })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader title="Staff" description={data ? `${data.total} managers, salespeople and accountants across all shops` : undefined} />
      <div className="mb-4"><SearchBox value={q} onChange={setQ} placeholder="Name, phone, email or shop" /></div>
      <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
        {data?.items.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{p.full_name} <span className="text-sm font-normal capitalize text-text-2">· {p.role}</span> {!p.is_active && <Badge tone="warning">Login off</Badge>}</p>
              <p className="text-sm text-text-2">
                {p.shop_id && <Link to={`/admin/shops/${p.shop_id}`} className="font-medium text-primary hover:underline">{p.shop_name}</Link>}
                {" "}· {p.bills} bills · last bill {ago(p.last_bill_at)} · last login {ago(p.last_login_at)}
              </p>
            </div>
            <PersonActions p={p} onDone={() => void qc.invalidateQueries({ queryKey: ["admin"] })} />
          </li>
        ))}
        {data?.items.length === 0 && <li className="p-8 text-center text-text-2">No staff match.</li>}
      </ul>
      {data && <div className="mt-3"><Pager page={page} total={data.total ?? 0} size={data.page_size} onPage={setPage} /></div>}
    </>
  );
}

// --- customers (PII) ---

interface CustomerRow { id: string; name: string | null; phone: string | null; gstin: string | null; created_at: string; shop_id: string; shop_name: string; bills: number }

export function AdminCustomers() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const toast = useToast((s) => s.show);
  const dq = useDebounced(q);
  useEffect(() => setPage(1), [dq]);
  const { data } = useQuery({
    queryKey: ["admin", "customers", dq, page],
    queryFn: () => api<Page<CustomerRow>>(`/admin/customers?${new URLSearchParams({ q: dq, page: String(page) })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader title="Customers" description="Every shop's customers. This is personal data: phones are hidden, and the full export is logged with your reason."
        action={<Button size="md" variant="secondary" onClick={() => setExporting(true)}><Download className="h-4 w-4" aria-hidden />Export CSV</Button>} />
      <div className="mb-4"><SearchBox value={q} onChange={setQ} placeholder="Name, phone, GSTIN or shop" /></div>
      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full text-sm">
          <thead className="text-left text-text-2"><tr className="border-b border-border">
            <th className="px-4 py-2.5 font-medium">Customer</th><th className="px-4 py-2.5 font-medium">Phone</th><th className="px-4 py-2.5 font-medium">Shop</th>
            <th className="px-4 py-2.5 text-right font-medium">Bills</th><th className="px-4 py-2.5 font-medium">Added</th>
          </tr></thead>
          <tbody className="divide-y divide-border">
            {data?.items.map((c) => (
              <tr key={c.id}>
                <td className="px-4 py-3"><p className="font-medium">{c.name ?? "—"}</p>{c.gstin && <p className="text-xs text-text-2">{c.gstin}</p>}</td>
                <td className="tnum px-4 py-3">{c.phone ?? "—"}</td>
                <td className="px-4 py-3"><Link to={`/admin/shops/${c.shop_id}`} className="text-primary hover:underline">{c.shop_name}</Link></td>
                <td className="tnum px-4 py-3 text-right">{c.bills}</td>
                <td className="px-4 py-3 text-text-2">{date(c.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data?.items.length === 0 && <p className="p-8 text-center text-text-2">No customers match.</p>}
      </div>
      {data && <div className="mt-3"><Pager page={page} total={data.total ?? 0} size={data.page_size} onPage={setPage} /></div>}
      {exporting && (
        <ReasonDialog title="Export all customers" confirm="Download CSV" onClose={() => setExporting(false)}
          note="The file has every phone number in full. Keep it safe and delete it when done."
          onSubmit={async (reason) => {
            const blob = await api<Blob>(`/admin/customers/export?reason=${encodeURIComponent(reason)}`, { blob: true });
            const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `anylo-customers-${today()}.csv` });
            a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); toast("Downloaded.");
          }} />
      )}
    </>
  );
}

// --- notifications ---

interface Sent { id: string; title: string; body: string; action_url: string | null; target: "all" | "shops"; created_at: string; expires_at: string | null; sent_by: string | null; shop_count: number; read_by_shops: number; all_shops: number }
interface ShopPick { id: string; name: string; city: string | null }

export function AdminNotifications() {
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const { data } = useQuery({ queryKey: ["admin", "notifications"], queryFn: () => api<Sent[]>("/admin/notifications") });
  const [composing, setComposing] = useState(false);
  const [revoking, setRevoking] = useState<Sent | null>(null);
  return (
    <>
      <PageHeader title="Notifications" description="Messages to shops. They appear under the bell in the app and on the website."
        action={<Button size="md" onClick={() => setComposing(true)}><Send className="h-4 w-4" aria-hidden />New notification</Button>} />
      <ul className="space-y-3">
        {data?.map((n) => {
          const reach = n.target === "all" ? n.all_shops : n.shop_count;
          return (
            <li key={n.id} className="rounded-xl border border-border bg-surface p-4">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{n.title}</p>
                  {n.body && <p className="mt-1 whitespace-pre-line text-sm text-text-2">{n.body}</p>}
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-text-2">
                    <Badge tone={n.target === "all" ? "brand" : "neutral"}>{n.target === "all" ? "All shops" : `${n.shop_count} shop${n.shop_count === 1 ? "" : "s"}`}</Badge>
                    <span>Read by {n.read_by_shops} of {reach}</span>
                    <span>· {new Date(n.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}{n.sent_by && ` by ${n.sent_by}`}</span>
                    {n.expires_at && <span>· until {date(n.expires_at)}</span>}
                  </p>
                </div>
                <button onClick={() => setRevoking(n)} aria-label={`Take back ${n.title}`} title="Take back" className="grid h-9 w-9 place-items-center rounded-lg text-text-2 hover:bg-surface-2 hover:text-danger"><Trash2 className="h-4 w-4" /></button>
              </div>
            </li>
          );
        })}
        {data?.length === 0 && <li className="rounded-xl border border-dashed border-border-strong bg-surface p-8 text-center text-text-2">Nothing sent yet. Tell shops about a new feature, a holiday, or their trial.</li>}
      </ul>
      {composing && <ComposeDialog onClose={() => setComposing(false)} />}
      {revoking && (
        <Dialog open onClose={() => setRevoking(null)} title="Take this notification back?">
          <p className="text-sm text-text-2">It disappears for every shop, including those who already read it.</p>
          <div className="mt-4 flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setRevoking(null)}>Keep</Button>
            <Button className="flex-1 !bg-danger" onClick={async () => { await api(`/admin/notifications/${revoking.id}`, { method: "DELETE" }); setRevoking(null); void qc.invalidateQueries({ queryKey: ["admin", "notifications"] }); toast("Taken back."); }}>Take back</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function ComposeDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [days, setDays] = useState("");
  const [everyone, setEveryone] = useState(true);
  const [picked, setPicked] = useState<ShopPick[]>([]);
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const found = useQuery({
    queryKey: ["admin", "shops", "pick", dq],
    queryFn: () => api<Page<ShopPick>>(`/admin/shops?${new URLSearchParams({ q: dq })}`),
    enabled: !everyone && dq.length > 1,
  });
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(null); setBusy(true);
    try {
      await api("/admin/notifications", {
        method: "POST",
        json: { title, body, action_url: url || null, expires_in_days: days ? Number(days) : null, shop_ids: everyone ? [] : picked.map((s) => s.id) },
      });
      void qc.invalidateQueries({ queryKey: ["admin", "notifications"] }); toast("Sent."); onClose();
    } catch (e2) { setError(err(e2, "Couldn't send.")); } finally { setBusy(false); }
  }
  return (
    <Dialog open onClose={onClose} title="New notification">
      <form onSubmit={submit} className="space-y-3">
        <FormError message={error} />
        <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} placeholder="Title" aria-label="Title" className={field} />
        <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={4} placeholder="Message (optional)" aria-label="Message" className="w-full rounded-lg border border-border-strong bg-surface p-3" />
        <div className="grid grid-cols-2 gap-3">
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Link (optional), e.g. /app/reports" aria-label="Link" pattern="(https://|/).*" className={field} />
          <input value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, "").slice(0, 3))} inputMode="numeric" placeholder="Hide after days (optional)" aria-label="Hide after days" className={field} />
        </div>
        <div className="flex gap-2" role="radiogroup" aria-label="Send to">
          {[[true, "All shops"], [false, "Chosen shops"]].map(([v, l]) => (
            <button type="button" role="radio" aria-checked={everyone === v} key={String(v)} onClick={() => setEveryone(v as boolean)}
              className={`h-10 flex-1 rounded-lg text-sm font-semibold ${everyone === v ? "bg-primary text-on-primary" : "bg-surface-2"}`}>{l as string}</button>
          ))}
        </div>
        {!everyone && (
          <div className="space-y-2">
            {picked.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {picked.map((s) => (
                  <span key={s.id} className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-3 py-1 text-sm text-on-primary-soft">
                    {s.name}<button type="button" onClick={() => setPicked(picked.filter((x) => x.id !== s.id))} aria-label={`Remove ${s.name}`}><X className="h-3.5 w-3.5" /></button>
                  </span>
                ))}
              </div>
            )}
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a shop to add" aria-label="Find a shop" className={field} />
            {found.data && (
              <ul className="max-h-40 overflow-y-auto rounded-lg border border-border">
                {found.data.items.filter((s) => !picked.some((p) => p.id === s.id)).map((s) => (
                  <li key={s.id}><button type="button" onClick={() => { setPicked([...picked, s]); setQ(""); }} className="w-full px-3 py-2 text-left text-sm hover:bg-surface-2">{s.name}{s.city && <span className="text-text-2"> · {s.city}</span>}</button></li>
                ))}
              </ul>
            )}
          </div>
        )}
        <Button type="submit" className="w-full" loading={busy} disabled={!title.trim() || (!everyone && picked.length === 0)}>
          <Send className="h-4 w-4" aria-hidden />Send to {everyone ? "all shops" : `${picked.length} shop${picked.length === 1 ? "" : "s"}`}
        </Button>
      </form>
    </Dialog>
  );
}

// --- crashes ---

interface CrashGroup { signature: string; count: number; last_seen: string; devices: number; versions: string[] | null }
interface CrashRow { id: string; platform: string; app_version: string | null; os_version: string | null; device: string | null; message: string | null; created_at: string; shop_id: string | null; shop_name: string | null; stack_head: string | null }
interface CrashFull extends CrashRow { stack_trace: string | null; installation_id: string | null; report: Record<string, unknown> }

export function AdminCrashes() {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const { data } = useQuery({ queryKey: ["admin", "crashes", page], queryFn: () => api<{ groups: CrashGroup[]; items: CrashRow[]; page_size: number }>(`/admin/crash-reports?page=${page}`), placeholderData: keepPreviousData });
  const full = useQuery({ queryKey: ["admin", "crash", open], queryFn: () => api<CrashFull>(`/admin/crash-reports/${open}`), enabled: !!open });
  return (
    <>
      <PageHeader title="Crashes" description="Errors the app sent in. Nothing leaves our server." />
      <Section title="Most common (30 days)">
        {data?.groups.length ? (
          <ul className="divide-y divide-border text-sm">
            {data.groups.map((g) => (
              <li key={g.signature} className="flex flex-wrap items-center gap-3 py-2.5">
                <code className="min-w-0 flex-1 truncate font-mono text-xs">{g.signature || "(no stack)"}</code>
                <Badge tone={g.count > 5 ? "warning" : "neutral"}>{g.count}×</Badge>
                <span className="text-text-2">{g.devices} device{g.devices === 1 ? "" : "s"} · {g.versions?.join(", ") ?? "?"} · last {ago(g.last_seen)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-text-2">No crashes in the last 30 days.</p>}
      </Section>
      <h2 className="mb-2 mt-6 text-lg font-semibold">Latest</h2>
      <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
        {data?.items.map((c) => (
          <li key={c.id}>
            <button onClick={() => setOpen(c.id)} className="w-full px-4 py-3 text-left hover:bg-surface-2">
              <p className="truncate font-mono text-xs">{c.stack_head?.split("\n")[0] ?? c.message ?? "(empty)"}</p>
              <p className="mt-1 text-sm text-text-2">{new Date(c.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · {c.device ?? c.platform} · v{c.app_version ?? "?"}{c.shop_name && ` · ${c.shop_name}`}</p>
            </button>
          </li>
        ))}
      </ul>
      {data && <div className="mt-3 flex justify-end gap-2">
        <Button size="md" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button>
        <Button size="md" variant="secondary" disabled={data.items.length < data.page_size} onClick={() => setPage(page + 1)}>Older</Button>
      </div>}
      {open && (
        <Dialog open onClose={() => setOpen(null)} title="Crash report">
          {!full.data ? <p className="text-text-2">Loading…</p> : (
            <div className="space-y-3 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
                {[["When", new Date(full.data.created_at).toLocaleString("en-IN")], ["App", `${full.data.platform} v${full.data.app_version ?? "?"}`], ["Device", full.data.device ?? "?"], ["OS", full.data.os_version ?? "?"], ["Shop", full.data.shop_name ?? "—"], ["Install", full.data.installation_id?.slice(0, 8) ?? "—"]].map(([k, v]) => (
                  <div key={k}><dt className="text-text-2">{k}</dt><dd className="truncate">{v}</dd></div>
                ))}
              </dl>
              <pre className="max-h-80 overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-xs">{full.data.stack_trace ?? full.data.message ?? "(no stack trace)"}</pre>
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}

// --- Dofida's sales & expenses ---

interface Sale { id: string; title: string; amount: string; cash_amount: string; upi_amount: string; due_amount: string; shop_id: string | null; shop_name: string | null; customer_name: string | null; customer_phone: string | null; note: string | null; occurred_on: string; deleted_at: string | null }
interface Expense { id: string; reason: string; amount: string; payment_method: string; note: string | null; occurred_on: string; deleted_at: string | null }
interface Summary { total_sales: string; sales_count: number; cash_collected: string; upi_collected: string; outstanding_due: string; outstanding_due_all_time: string; dues_count_all_time: number; total_expenses: string; expenses_count: number; net_collected: string; trend: { day: string; in: string; out: string }[] }

export function AdminLedger() {
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [tab, setTab] = useState<"sales" | "expenses" | "dues" | "trash">("sales");
  const [adding, setAdding] = useState<"sale" | "expense" | null>(null);
  const [collecting, setCollecting] = useState<Sale | null>(null);
  const range = `from=${from}&to=${to}`;
  const sum = useQuery({ queryKey: ["admin", "ledger", "summary", from, to], queryFn: () => api<Summary>(`/admin/ledger/summary?${range}`) });
  const list = useQuery({ queryKey: ["admin", "ledger", "entries", from, to, tab === "trash"], queryFn: () => api<{ sales: Sale[]; expenses: Expense[] }>(`/admin/ledger/entries?${range}&trash=${tab === "trash"}`), enabled: tab !== "dues" });
  const dues = useQuery({ queryKey: ["admin", "ledger", "dues"], queryFn: () => api<Sale[]>("/admin/ledger/dues"), enabled: tab === "dues" });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["admin", "ledger"] });
  async function trash(kind: "sale" | "expense", id: string, restore = false) {
    try {
      await api(`/admin/ledger/${kind}/${id}${restore ? "/restore" : ""}`, { method: restore ? "POST" : "DELETE" });
      refresh(); toast(restore ? "Restored." : "Moved to trash.");
    } catch (e) { toast(err(e, "Couldn't do that.")); }
  }
  const s = sum.data;
  const max = Math.max(1, ...(s?.trend.map((d) => Math.max(Number(d.in), Number(d.out))) ?? [1]));
  const sales = tab === "dues" ? dues.data ?? [] : list.data?.sales ?? [];
  const expenses = tab === "expenses" || tab === "trash" ? list.data?.expenses ?? [] : [];
  const shown = (tab === "expenses" ? 0 : sales.length) + expenses.length;
  return (
    <>
      <PageHeader title="Sales & expenses" description="Dofida's own books: what we sell (Anylo, printers, setup) and what we spend. Not shop data."
        action={<div className="flex gap-2"><Button size="md" onClick={() => setAdding("sale")}>Add sale</Button><Button size="md" variant="secondary" onClick={() => setAdding("expense")}>Add expense</Button></div>} />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From" className="h-10 rounded-lg border border-border-strong bg-surface px-3" />
        <span className="text-text-2">to</span>
        <input type="date" value={to} min={from} max={today()} onChange={(e) => setTo(e.target.value)} aria-label="To" className="h-10 rounded-lg border border-border-strong bg-surface px-3" />
      </div>
      {s && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Sales" value={rupees(s.total_sales)} sub={`${s.sales_count} sales`} />
            <Tile label="Collected" value={rupees(Number(s.cash_collected) + Number(s.upi_collected))} sub={`cash ${rupees(s.cash_collected)} · UPI ${rupees(s.upi_collected)}`} />
            <Tile label="Expenses" value={rupees(s.total_expenses)} sub={`${s.expenses_count} entries`} />
            <Tile label="Net in hand" value={rupees(s.net_collected)} sub="collected − expenses" />
          </div>
          {s.dues_count_all_time > 0 && <button onClick={() => setTab("dues")} className="mt-3 w-full rounded-xl border border-warning/40 bg-warning-soft p-3 text-left text-sm text-warning">
            Still to collect: <b className="tnum">{rupees(s.outstanding_due_all_time)}</b> across {s.dues_count_all_time} sale{s.dues_count_all_time === 1 ? "" : "s"} (all dates)
          </button>}
          <div className="mt-3" />
          <Section title="Money in and out">
            <div className="flex h-24 items-end gap-[2px]" role="img" aria-label="Money collected and spent per day">
              {s.trend.map((d) => (
                <div key={d.day} className="flex h-full flex-1 items-end gap-px" title={`${date(d.day)}: in ${rupees(d.in)}, out ${rupees(d.out)}`}>
                  <div className="flex-1 rounded-t bg-success/80" style={{ height: `${(Number(d.in) / max) * 100}%` }} />
                  <div className="flex-1 rounded-t bg-danger/70" style={{ height: `${(Number(d.out) / max) * 100}%` }} />
                </div>
              ))}
            </div>
            <p className="mt-2 flex gap-4 text-xs text-text-2"><span className="flex items-center gap-1"><span className="h-2 w-3 rounded-sm bg-success/80" />Collected</span><span className="flex items-center gap-1"><span className="h-2 w-3 rounded-sm bg-danger/70" />Spent</span></p>
          </Section>
        </>
      )}
      <nav className="mb-3 mt-6 flex gap-1 overflow-x-auto" aria-label="Ledger">
        {([["sales", "Sales"], ["expenses", "Expenses"], ["dues", "To collect"], ["trash", "Trash"]] as const).map(([v, l]) => (
          <button key={v} onClick={() => setTab(v)} className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium ${tab === v ? "bg-primary text-on-primary" : "bg-surface-2 text-text-2"}`}>{l}</button>
        ))}
      </nav>
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface empty:hidden">
        {(tab === "sales" || tab === "dues" || tab === "trash") && sales.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{x.title} {Number(x.due_amount) > 0 && <Badge tone="warning">{rupees(x.due_amount)} due</Badge>}</p>
              <p className="text-sm text-text-2">{date(x.occurred_on)}{x.shop_name && ` · ${x.shop_name}`}{x.customer_name && ` · ${x.customer_name}`}{x.note && ` · ${x.note}`}</p>
            </div>
            <span className="tnum font-semibold">{rupees(x.amount)}</span>
            {tab === "trash"
              ? <button onClick={() => void trash("sale", x.id, true)} aria-label="Restore" title="Restore" className="grid h-9 w-9 place-items-center rounded-lg text-text-2 hover:bg-surface-2"><RotateCcw className="h-4 w-4" /></button>
              : <>
                  {Number(x.due_amount) > 0 && <Button size="md" variant="secondary" onClick={() => setCollecting(x)}>Collect</Button>}
                  <button onClick={() => void trash("sale", x.id)} aria-label="Delete" title="Delete" className="grid h-9 w-9 place-items-center rounded-lg text-text-2 hover:bg-surface-2 hover:text-danger"><Trash2 className="h-4 w-4" /></button>
                </>}
          </li>
        ))}
        {expenses.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{x.reason} {tab === "trash" && <Badge>Expense</Badge>}</p>
              <p className="text-sm text-text-2">{date(x.occurred_on)} · {x.payment_method.toUpperCase()}{x.note && ` · ${x.note}`}</p>
            </div>
            <span className="tnum font-semibold text-danger">−{rupees(x.amount)}</span>
            <button onClick={() => void trash("expense", x.id, tab === "trash")} aria-label={tab === "trash" ? "Restore" : "Delete"} title={tab === "trash" ? "Restore" : "Delete"} className="grid h-9 w-9 place-items-center rounded-lg text-text-2 hover:bg-surface-2">
              {tab === "trash" ? <RotateCcw className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
            </button>
          </li>
        ))}
      </ul>
      {shown === 0 && (
        <p className="mt-3 text-center text-text-2">{tab === "dues" ? "Nothing to collect." : tab === "trash" ? "Trash is empty." : "Nothing in these dates."}</p>
      )}
      {adding && <LedgerDialog kind={adding} onClose={() => setAdding(null)} onDone={refresh} />}
      {collecting && <CollectDialog sale={collecting} onClose={() => setCollecting(null)} onDone={refresh} />}
    </>
  );
}

function LedgerDialog({ kind, onClose, onDone }: { kind: "sale" | "expense"; onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const blank = (v?: string) => (v?.trim() ? v.trim() : null);
    try {
      if (kind === "sale") {
        await api("/admin/ledger/sales", { method: "POST", json: { title: f.title, amount: f.amount, cash_amount: f.cash || "0", upi_amount: f.upi || "0", customer_name: blank(f.customer_name), customer_phone: blank(f.customer_phone), note: blank(f.note), occurred_on: f.occurred_on } });
      } else {
        await api("/admin/ledger/expenses", { method: "POST", json: { reason: f.reason, amount: f.amount, payment_method: f.payment_method, note: blank(f.note), occurred_on: f.occurred_on } });
      }
      onDone(); onClose();
    } catch (e2) { setError(e2 instanceof ApiError ? e2.message : "Couldn't save."); }
  }
  return (
    <Dialog open onClose={onClose} title={kind === "sale" ? "Add sale" : "Add expense"}>
      <form onSubmit={submit} className="space-y-3">
        <FormError message={error} />
        {kind === "sale" ? (
          <>
            <input name="title" required placeholder="What was sold, e.g. Anylo yearly + printer" aria-label="What was sold" className={field} />
            <input name="amount" required inputMode="decimal" placeholder="Total amount" aria-label="Total amount" className={field} />
            <div className="grid grid-cols-2 gap-3">
              <input name="cash" inputMode="decimal" placeholder="Paid in cash" aria-label="Paid in cash" className={field} />
              <input name="upi" inputMode="decimal" placeholder="Paid by UPI" aria-label="Paid by UPI" className={field} />
            </div>
            <p className="text-xs text-text-2">Whatever isn't paid now is kept as due, to collect later.</p>
            <div className="grid grid-cols-2 gap-3">
              <input name="customer_name" placeholder="Customer (optional)" aria-label="Customer" className={field} />
              <input name="customer_phone" inputMode="numeric" placeholder="Phone (optional)" aria-label="Customer phone" className={field} />
            </div>
          </>
        ) : (
          <>
            <input name="reason" required placeholder="What for, e.g. VPS, ads, printer stock" aria-label="What for" className={field} />
            <div className="grid grid-cols-2 gap-3">
              <input name="amount" required inputMode="decimal" placeholder="Amount" aria-label="Amount" className={field} />
              <select name="payment_method" aria-label="Paid by" className={field}>{["cash", "upi", "bank", "card"].map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}</select>
            </div>
          </>
        )}
        <div className="grid grid-cols-2 gap-3">
          <input name="occurred_on" type="date" required defaultValue={today()} max={today()} aria-label="Date" className={field} />
          <input name="note" placeholder="Note (optional)" aria-label="Note" className={field} />
        </div>
        <Button type="submit" className="w-full">Save</Button>
      </form>
    </Dialog>
  );
}

function CollectDialog({ sale, onClose, onDone }: { sale: Sale; onClose: () => void; onDone: () => void }) {
  const [cash, setCash] = useState("");
  const [upi, setUpi] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(null);
    try { await api(`/admin/ledger/sales/${sale.id}/collect`, { method: "POST", json: { cash: cash || "0", upi: upi || "0" } }); onDone(); onClose(); }
    catch (e2) { setError(e2 instanceof ApiError ? e2.message : "Couldn't save."); }
  }
  return (
    <Dialog open onClose={onClose} title={`Collect for ${sale.title}`}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-text-2">{rupees(sale.due_amount)} is still due.</p>
        <FormError message={error} />
        <div className="grid grid-cols-2 gap-3">
          <input value={cash} onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="Cash" aria-label="Cash" className={field} />
          <input value={upi} onChange={(e) => setUpi(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="UPI" aria-label="UPI" className={field} />
        </div>
        <button type="button" onClick={() => { setCash(sale.due_amount); setUpi(""); }} className="text-sm font-semibold text-primary hover:underline">All of it in cash</button>
        <Button type="submit" className="w-full" disabled={!cash && !upi}>Save</Button>
      </form>
    </Dialog>
  );
}
