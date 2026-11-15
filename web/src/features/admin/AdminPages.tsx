import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Bug, ChevronLeft, ChevronRight, Contact, Eye, Gauge, Gift, KeyRound, LogOut, Pencil, Plus, Power, ScrollText, Search, Store, TimerReset, Trash2, UserCog, UserMinus, UserPlus, Users, Wallet } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, NavLink, Outlet, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError } from "@/api/client";
import { FormError } from "@/features/auth/AuthShell";
import { useAuth } from "@/features/auth/store";
import { formatINR } from "@/lib/money";
import { Button } from "@/ui/Button";
import { Logo } from "@/ui/Logo";
import { Badge, Dialog, PageHeader, Section, Toaster, useToast } from "@/ui/primitives";

// --- types (mirror app/services/admin.py) ---
type Reason = "payment_failed" | "trial_ending_no_bills" | "trial_ending" | "never_billed" | "gone_quiet";
interface Attention { id: string; name: string; status: string; trial_ends_at: string; last_bill: string | null; bills: number; reason: Reason }
interface Overview {
  shops: number; switched_off: number; trialing: number; paying: number; expired: number; comped: number;
  signups_7d: number; signups_30d: number; mrr: string; bills_today: number; bills_30d: number;
  trial_conversion_pct: number | null; attention: Attention[];
  staff: number; owners: number; active_7d: number; no_owner: number; trend: { day: string; bills: number; new_shops: number }[];
}
interface ShopRow {
  id: string; name: string; business_type: string; city: string | null; state: string; is_active: boolean; created_at: string;
  gst_scheme: string | null; gstin: string | null; subscription: string | null; trial_ends_at: string | null; comped_until: string | null;
  owner_id: string | null; owner_name: string | null; owner_phone: string | null; owner_email: string | null; last_login_at: string | null;
  last_bill_at: string | null; bills_30d: number; staff: number;
}
interface Person { id: string; full_name: string; email: string; phone: string | null; role: string; is_active: boolean; last_login_at: string | null }
interface AuditRow { id: number; at: string; shop_id: string | null; shop_name: string | null; actor_email: string | null; actor_role: string | null; entity: string; entity_id: string | null; action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }
interface ShopDetail extends ShopRow {
  profile: { phone: string | null; email: string | null; address_line1: string | null; address_line2: string | null; pincode: string | null; onboarding_completed_at: string | null };
  people: Person[];
  subscription_detail: { status: string; trial_ends_at: string; current_period_end: string | null; comped_until: string | null; plan: string; price: string; razorpay_subscription_id: string | null } | null;
  bills_by_day: { day: string; bills: number }[];
  usage: { items: number; customers: number; bills_total: number };
  devices: { platform: string | null; device_label: string | null; last_used_at: string }[];
  audit: AuditRow[];
}
interface Page<T> { items: T[]; total?: number; page: number; page_size: number }
interface OwnerRow { id: string; full_name: string; email: string; phone: string | null; is_active: boolean; last_login_at: string | null; created_at: string; shops: { id: string; name: string }[] }

const err = (e: unknown, f: string) => (e instanceof ApiError ? e.message : f);
const rupees = (v: string | number) => formatINR(String(v), { always: true });
const date = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
const ago = (v: string | null | undefined) => {
  if (!v) return "never";
  const d = Math.floor((Date.now() - new Date(v).getTime()) / 86_400_000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
};
const daysLeft = (v: string | null) => (v ? Math.ceil((new Date(v).getTime() - Date.now()) / 86_400_000) : null);

const SUB: Record<string, { label: string; tone: "success" | "warning" | "brand" | "neutral" }> = {
  trialing: { label: "Trial", tone: "brand" }, active: { label: "Paying", tone: "success" }, past_due: { label: "Payment due", tone: "warning" },
  grace: { label: "Grace", tone: "warning" }, expired: { label: "Expired", tone: "neutral" }, cancelled: { label: "Cancelled", tone: "neutral" }, comped: { label: "Free", tone: "success" },
};
const REASON: Record<Reason, string> = {
  payment_failed: "Payment failed", trial_ending_no_bills: "Trial ending, no bills yet", trial_ending: "Trial ending soon",
  never_billed: "Signed up, never billed", gone_quiet: "No bills in 14 days",
};

function SubBadge({ status, trialEnds, compedUntil }: { status: string | null; trialEnds?: string | null; compedUntil?: string | null }) {
  if (!status) return <Badge>None</Badge>;
  if (status === "comped") return <Badge tone="success">Free · {compedUntil ? `till ${date(compedUntil)}` : "lifetime"}</Badge>;
  const s = SUB[status] ?? { label: status, tone: "neutral" as const };
  const left = status === "trialing" ? daysLeft(trialEnds ?? null) : null;
  return <Badge tone={s.tone}>{s.label}{left !== null && ` · ${Math.max(left, 0)}d left`}</Badge>;
}

// --- shell ---

const NAV = [
  { to: "/admin", label: "Overview", icon: Gauge, end: true },
  { to: "/admin/shops", label: "Shops", icon: Store },
  { to: "/admin/ledger", label: "Sales & expenses", icon: Wallet, perm: "platform.ledger" },
  { to: "/admin/owners", label: "Owners", icon: Users },
  { to: "/admin/staff", label: "Staff", icon: UserCog },
  { to: "/admin/customers", label: "Customers", icon: Contact, perm: "platform.customers" },
  { to: "/admin/notifications", label: "Notifications", icon: Bell },
  { to: "/admin/crashes", label: "Crashes", icon: Bug },
  { to: "/admin/audit", label: "Audit log", icon: ScrollText, perm: "platform.audit" },
];

export function AdminShell() {
  const { me, logout, can } = useAuth();
  const nav = NAV.filter((n) => !n.perm || can(n.perm));
  return (
    <div className="min-h-dvh bg-bg lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-border bg-surface p-4 lg:flex">
        <div className="flex items-center gap-2 px-2 pb-4 pt-1"><Logo size={30} /><Badge tone="brand">Admin</Badge></div>
        <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto" aria-label="Admin">
          {nav.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end}
              className={({ isActive }) => `flex h-10 items-center gap-3 rounded-lg px-3 font-medium ${isActive ? "bg-primary-soft text-on-primary-soft" : "text-text-2 hover:bg-surface-2 hover:text-text"}`}>
              <Icon className="h-5 w-5" aria-hidden />{label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-3 flex items-center gap-3 border-t border-border px-1 pt-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{me?.user.full_name}</p>
            <p className="truncate text-xs capitalize text-text-2">{me?.user.role}</p>
          </div>
          <button onClick={() => void logout()} title="Log out" aria-label="Log out" className="grid h-9 w-9 place-items-center rounded-lg text-text-2 hover:bg-surface-2 hover:text-danger"><LogOut className="h-4 w-4" /></button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col pb-16 lg:pb-0">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border bg-surface/90 px-4 backdrop-blur lg:hidden">
          <Logo size={26} /><Badge tone="brand">Admin</Badge>
          <button onClick={() => void logout()} aria-label="Log out" className="ml-auto grid h-10 w-10 place-items-center rounded-lg text-text-2"><LogOut className="h-5 w-5" /></button>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8"><Outlet /></main>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-border bg-surface lg:hidden" aria-label="Admin">
        {nav.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => `flex flex-1 flex-col items-center gap-1 py-2 text-xs font-medium ${isActive ? "text-primary" : "text-text-2"}`}>
            <Icon className="h-5 w-5" aria-hidden />{label}
          </NavLink>
        ))}
      </nav>
      <Toaster />
    </div>
  );
}

// --- overview ---

function Tile({ label, value, sub, to }: { label: string; value: ReactNode; sub?: ReactNode; to?: string }) {
  const body = (
    <div className="h-full rounded-xl border border-border bg-surface p-4 transition-colors hover:border-border-strong">
      <p className="text-sm text-text-2">{label}</p>
      <p className="tnum mt-1 text-2xl font-bold">{value}</p>
      {sub && <p className="mt-1 text-xs text-text-2">{sub}</p>}
    </div>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}

export function AdminOverview() {
  const { data: o } = useQuery({ queryKey: ["admin", "overview"], queryFn: () => api<Overview>("/admin/overview"), refetchInterval: 60_000 });
  return (
    <>
      <PageHeader title="Overview" description="How Anylo is doing today, and which shops need a hand." />
      {!o ? <p className="text-text-2">Loading…</p> : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Shops" value={o.shops} sub={`${o.switched_off} switched off`} to="/admin/shops" />
            <Tile label="On trial" value={o.trialing} to="/admin/shops?status=trialing" />
            <Tile label="Paying" value={o.paying} sub={o.comped ? `+ ${o.comped} free` : undefined} to="/admin/shops?status=paying" />
            <Tile label="Monthly revenue" value={rupees(o.mrr)} sub="from paying shops" />
            <Tile label="New shops" value={o.signups_7d} sub={`this week · ${o.signups_30d} in 30 days`} />
            <Tile label="Trial → paid" value={o.trial_conversion_pct === null ? "—" : `${o.trial_conversion_pct}%`} sub="of trials that ended" />
            <Tile label="Bills today" value={o.bills_today.toLocaleString("en-IN")} sub={`${o.bills_30d.toLocaleString("en-IN")} in 30 days`} />
            <Tile label="Expired" value={o.expired} to="/admin/shops?status=expired" />
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Billed this week" value={`${o.active_7d}/${o.shops}`} sub="shops using Anylo" />
            <Tile label="Free access" value={o.comped} to="/admin/shops?status=free" />
            <Tile label="Team" value={o.staff} sub={`${o.owners} owners`} to="/admin/staff" />
            <Tile label="Without owner" value={o.no_owner} sub={o.no_owner ? "fix these" : "all good"} />
          </div>
          <Section title="Daily activity" description="Bills made across Anylo, and new shops, over 30 days.">
            <TrendChart days={o.trend} />
          </Section>
          <Section title="Needs attention" description="Shops to call or check on, most urgent first.">
            {o.attention.length === 0 ? <p className="text-text-2">Nothing needs attention right now.</p> : (
              <ul className="divide-y divide-border">
                {o.attention.map((a) => (
                  <li key={a.id}>
                    <Link to={`/admin/shops/${a.id}`} className="flex flex-wrap items-center gap-3 py-3 hover:text-primary">
                      <span className="min-w-0 flex-1 font-semibold">{a.name}</span>
                      <Badge tone={a.reason === "payment_failed" || a.reason === "trial_ending_no_bills" ? "warning" : "neutral"}>{REASON[a.reason]}</Badge>
                      <span className="text-sm text-text-2">{a.bills} bills · last {ago(a.last_bill)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      )}
    </>
  );
}

function TrendChart({ days }: { days: { day: string; bills: number; new_shops: number }[] }) {
  const max = Math.max(1, ...days.map((d) => d.bills));
  return (
    <div>
      <div className="flex h-32 items-end gap-[3px]" role="img" aria-label={`Bills per day across Anylo for 30 days, most ${max}`}>
        {days.map((d) => (
          <div key={d.day} className="relative flex h-full flex-1 flex-col justify-end" title={`${date(d.day)}: ${d.bills} bills, ${d.new_shops} new shops`}>
            {d.new_shops > 0 && <span className="absolute -top-1 left-1/2 h-2 w-2 -translate-x-1/2 rounded-full bg-success" aria-hidden />}
            <div className="rounded-t bg-primary/80" style={{ height: `${Math.max(d.bills ? 4 : 1, (d.bills / max) * 100)}%`, opacity: d.bills ? 1 : 0.25 }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-text-2">
        <span>{date(days[0]?.day)}</span>
        <span className="flex items-center gap-3"><span className="flex items-center gap-1"><span className="h-2 w-3 rounded-sm bg-primary/80" />Bills</span><span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-success" />New shop</span></span>
        <span>Today</span>
      </div>
    </div>
  );
}

// --- shops ---

function useDebounced(value: string, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="relative block w-full sm:max-w-md">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-3" aria-hidden />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} autoFocus
        className="h-11 w-full rounded-lg border border-border-strong bg-surface pl-9 pr-3" />
    </label>
  );
}

function Pager({ page, total, size, onPage }: { page: number; total: number; size: number; onPage: (p: number) => void }) {
  const last = Math.max(1, Math.ceil(total / size));
  if (last === 1) return null;
  return (
    <div className="flex items-center justify-end gap-2 text-sm">
      <span className="text-text-2">Page {page} of {last}</span>
      <button disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page" className="grid h-9 w-9 place-items-center rounded-lg border border-border disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
      <button disabled={page >= last} onClick={() => onPage(page + 1)} aria-label="Next page" className="grid h-9 w-9 place-items-center rounded-lg border border-border disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
    </div>
  );
}

const FILTERS = [["", "All"], ["trialing", "On trial"], ["paying", "Paying"], ["free", "Free access"], ["expired", "Expired"], ["switched_off", "Switched off"]] as const;

export function AdminShops() {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  const [q, setQ] = useState(params.get("q") ?? "");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const dq = useDebounced(q);
  useEffect(() => setPage(1), [dq, status]);
  const { data } = useQuery({
    queryKey: ["admin", "shops", dq, status, page],
    queryFn: () => api<Page<ShopRow>>(`/admin/shops?${new URLSearchParams({ q: dq, status, page: String(page) })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader title="Shops" description={data ? `${data.total} shops` : undefined}
        action={<Button size="md" onClick={() => setCreating(true)}><Plus className="h-4 w-4" aria-hidden />New shop</Button>} />
      {creating && <CreateShopDialog onClose={() => setCreating(false)} />}
      <div className="mb-4 space-y-3">
        <SearchBox value={q} onChange={setQ} placeholder="Shop, owner, phone, email, GSTIN or city" />
        <div className="flex flex-wrap gap-2">
          {FILTERS.map(([v, l]) => (
            <button key={v} onClick={() => setParams(v ? { status: v } : {})}
              className={`h-9 rounded-full px-4 text-sm font-medium ${status === v ? "bg-primary text-on-primary" : "bg-surface-2 text-text-2 hover:text-text"}`}>{l}</button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full text-sm">
          <thead className="text-left text-text-2"><tr className="border-b border-border">
            <th className="px-4 py-2.5 font-medium">Shop</th><th className="px-4 py-2.5 font-medium">Owner</th><th className="px-4 py-2.5 font-medium">Plan</th>
            <th className="px-4 py-2.5 text-right font-medium">Bills (30d)</th><th className="px-4 py-2.5 font-medium">Last bill</th><th className="px-4 py-2.5 font-medium">Joined</th>
          </tr></thead>
          <tbody className="divide-y divide-border">
            {data?.items.map((s) => (
              <tr key={s.id} className="hover:bg-surface-2">
                <td className="px-4 py-3">
                  <Link to={`/admin/shops/${s.id}`} className="font-semibold hover:text-primary">{s.name}</Link>
                  <p className="text-xs text-text-2">{[s.city, s.state].filter(Boolean).join(", ")} · {s.business_type}{!s.is_active && <span className="text-danger"> · switched off</span>}</p>
                </td>
                <td className="px-4 py-3"><p>{s.owner_name ?? "—"}</p><p className="text-xs text-text-2">{s.owner_phone ?? s.owner_email}</p></td>
                <td className="px-4 py-3"><SubBadge status={s.subscription} trialEnds={s.trial_ends_at} compedUntil={s.comped_until} /></td>
                <td className="tnum px-4 py-3 text-right">{s.bills_30d}</td>
                <td className="px-4 py-3 text-text-2">{ago(s.last_bill_at)}</td>
                <td className="px-4 py-3 text-text-2">{date(s.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data?.items.length === 0 && <p className="p-8 text-center text-text-2">No shops match.</p>}
      </div>
      {data && <div className="mt-3"><Pager page={page} total={data.total ?? 0} size={data.page_size} onPage={setPage} /></div>}
    </>
  );
}

// --- actions with a reason ---

function ReasonDialog({ title, note, children, confirm, danger, onSubmit, onClose }: {
  title: string; note?: string; children?: ReactNode; confirm: string; danger?: boolean;
  onSubmit: (reason: string) => Promise<void>; onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(null); setBusy(true);
    try { await onSubmit(reason.trim()); onClose(); } catch (e2) { setError(err(e2, "Couldn't do that.")); } finally { setBusy(false); }
  }
  return (
    <Dialog open onClose={onClose} title={title}>
      <form onSubmit={submit} className="space-y-4">
        {note && <p className="text-sm text-text-2">{note}</p>}
        <FormError message={error} />
        {children}
        <label className="block text-sm font-semibold">Reason (saved in the audit log)
          <input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} autoFocus
            className="mt-1 h-12 w-full rounded-lg border border-border-strong bg-surface px-3 font-normal" />
        </label>
        <Button type="submit" className={`w-full ${danger ? "!bg-danger" : ""}`} loading={busy} disabled={reason.trim().length < 3}>{confirm}</Button>
      </form>
    </Dialog>
  );
}

function PersonActions({ p, onDone }: { p: Person; onDone: () => void }) {
  const [open, setOpen] = useState<"reset" | "login" | null>(null);
  const [temp, setTemp] = useState<string | null>(null);
  return (
    <div className="flex gap-1">
      <button onClick={() => setOpen("reset")} title="One-time password" aria-label={`Reset password for ${p.full_name}`} className="grid h-9 w-9 place-items-center rounded-lg text-text-2 hover:bg-surface-2 hover:text-text"><KeyRound className="h-4 w-4" /></button>
      <button onClick={() => setOpen("login")} title={p.is_active ? "Switch login off" : "Switch login on"} aria-label={`${p.is_active ? "Switch off" : "Switch on"} login for ${p.full_name}`}
        className={`grid h-9 w-9 place-items-center rounded-lg hover:bg-surface-2 ${p.is_active ? "text-text-2 hover:text-danger" : "text-danger"}`}><Power className="h-4 w-4" /></button>
      {open === "reset" && (
        <ReasonDialog title={`One-time password for ${p.full_name}`} confirm="Create password" onClose={() => setOpen(null)}
          note="They'll be logged out everywhere and must set a new password after logging in with this one."
          onSubmit={async (reason) => { setTemp((await api<{ temporary_password: string }>(`/admin/users/${p.id}/reset-password`, { method: "POST", json: { reason } })).temporary_password); onDone(); }} />
      )}
      {open === "login" && (
        <ReasonDialog title={`${p.is_active ? "Switch off" : "Switch on"} ${p.full_name}'s login`} confirm={p.is_active ? "Switch off" : "Switch on"} danger={p.is_active} onClose={() => setOpen(null)}
          note={p.is_active ? "They'll be logged out at once and can't log in until switched back on." : undefined}
          onSubmit={async (reason) => { await api(`/admin/users/${p.id}/active`, { method: "PUT", json: { is_active: !p.is_active, reason } }); onDone(); }} />
      )}
      {temp && (
        <Dialog open onClose={() => setTemp(null)} title="One-time password">
          <p className="text-sm text-text-2">Read this out to {p.full_name}. It's shown only once.</p>
          <p className="tnum my-4 select-all rounded-lg bg-surface-2 py-4 text-center text-2xl font-bold tracking-widest">{temp}</p>
          <Button className="w-full" onClick={() => setTemp(null)}>Done</Button>
        </Dialog>
      )}
    </div>
  );
}

// --- shop detail ---

function BillsChart({ days }: { days: { day: string; bills: number }[] }) {
  const max = Math.max(1, ...days.map((d) => d.bills));
  return (
    <div>
      <div className="flex h-24 items-end gap-[3px]" role="img" aria-label={`Bills per day for 30 days, most ${max}`}>
        {days.map((d) => <div key={d.day} title={`${date(d.day)}: ${d.bills} bills`} className="flex-1 rounded-t bg-primary/80" style={{ height: `${Math.max(d.bills ? 6 : 2, (d.bills / max) * 100)}%`, opacity: d.bills ? 1 : 0.25 }} />)}
      </div>
      <div className="mt-1 flex justify-between text-xs text-text-3"><span>{date(days[0]?.day)}</span><span>Today</span></div>
    </div>
  );
}

function reasonOf(r: AuditRow) {
  const v = r.after?.reason;
  return typeof v === "string" ? v : null;
}

export function AdminShop() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast((s) => s.show);
  const viewAs = useAuth((s) => s.viewAs);
  const { data: s, isError } = useQuery({ queryKey: ["admin", "shop", id], queryFn: () => api<ShopDetail>(`/admin/shops/${id}`) });
  const [open, setOpen] = useState<"power" | "trial" | "view" | "free" | "unfree" | "edit" | "delete" | "owner" | null>(null);
  const [days, setDays] = useState("7");
  const [months, setMonths] = useState<string>("lifetime");
  const [ownerLogin, setOwnerLogin] = useState("");
  const [removing, setRemoving] = useState<Person | null>(null);
  const can = useAuth((st) => st.can);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["admin"] }); };
  if (isError) return <p className="text-text-2">This shop was not found. <Link className="text-primary" to="/admin/shops">Back to shops</Link></p>;
  if (!s) return <p className="text-text-2">Loading…</p>;
  const trial = s.subscription === "trialing" || s.subscription === "expired";
  return (
    <>
      <Link to="/admin/shops" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-text-2 hover:text-text"><ChevronLeft className="h-4 w-4" />Shops</Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{s.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-text-2">
            <SubBadge status={s.subscription} trialEnds={s.trial_ends_at} compedUntil={s.comped_until} />
            {!s.is_active && <Badge tone="warning">Switched off</Badge>}
            <span>{[s.city, s.state].filter(Boolean).join(", ")} · {s.business_type} · joined {date(s.created_at)}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="md" variant="secondary" onClick={() => setOpen("view")}><Eye className="h-4 w-4" aria-hidden />View as shop</Button>
          {trial && <Button size="md" variant="secondary" onClick={() => setOpen("trial")}><TimerReset className="h-4 w-4" aria-hidden />Extend trial</Button>}
          {can("platform.config") && (s.subscription === "comped"
            ? <Button size="md" variant="secondary" onClick={() => setOpen("unfree")}><Gift className="h-4 w-4" aria-hidden />End free access</Button>
            : <Button size="md" variant="secondary" onClick={() => setOpen("free")}><Gift className="h-4 w-4" aria-hidden />Give free access</Button>)}
          <Button size="md" variant="secondary" onClick={() => setOpen("edit")}><Pencil className="h-4 w-4" aria-hidden />Edit</Button>
          <Button size="md" variant="secondary" onClick={() => setOpen("power")}><Power className="h-4 w-4" aria-hidden />{s.is_active ? "Switch off" : "Switch on"}</Button>
          {can("platform.config") && <Button size="md" variant="secondary" onClick={() => setOpen("delete")} aria-label="Delete shop"><Trash2 className="h-4 w-4 text-danger" aria-hidden /></Button>}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Bills (30 days)" value={s.bills_30d} sub={`last ${ago(s.last_bill_at)}`} />
        <Tile label="Bills in total" value={s.usage.bills_total.toLocaleString("en-IN")} />
        <Tile label="Items" value={s.usage.items} sub={`${s.usage.customers} customers`} />
        <Tile label="Team" value={s.people.length} sub={`owner last seen ${ago(s.last_login_at)}`} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-6">
          <Section title="Bills per day" description="Last 30 days."><BillsChart days={s.bills_by_day} /></Section>
          <Section title="People" description="Owners and staff. A shop's sales stay private to the shop; you see usage only.">
            <Button size="md" variant="secondary" className="mb-2" onClick={() => setOpen("owner")}><UserPlus className="h-4 w-4" aria-hidden />Add an owner</Button>
            <ul className="divide-y divide-border">
              {s.people.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{p.full_name} <span className="text-sm font-normal capitalize text-text-2">· {p.role}</span>{!p.is_active && <Badge tone="warning">Login off</Badge>}</p>
                    <p className="text-sm text-text-2">{[p.phone, p.email].filter(Boolean).join(" · ")} · last login {ago(p.last_login_at)}</p>
                  </div>
                  {p.role === "owner" && s.people.filter((x) => x.role === "owner").length > 1 && (
                    <button onClick={() => setRemoving(p)} title="Remove from this shop" aria-label={`Remove ${p.full_name} from this shop`} className="grid h-9 w-9 place-items-center rounded-lg text-text-2 hover:bg-surface-2 hover:text-danger"><UserMinus className="h-4 w-4" /></button>
                  )}
                  <PersonActions p={p} onDone={refresh} />
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Recent activity" description="What changed in this shop, including admin actions.">
            <AuditList rows={s.audit} showShop={false} />
          </Section>
        </div>
        <div className="space-y-6">
          <Section title="Details">
            <dl className="space-y-2 text-sm">
              {[
                ["GST", s.gst_scheme ? `${s.gst_scheme}${s.gstin ? ` · ${s.gstin}` : ""}` : "—"],
                ["Phone", s.profile.phone ?? "—"], ["Email", s.profile.email ?? "—"],
                ["Address", [s.profile.address_line1, s.profile.address_line2, s.profile.pincode].filter(Boolean).join(", ") || "—"],
                ["Set up", s.profile.onboarding_completed_at ? date(s.profile.onboarding_completed_at) : "Not finished"],
              ].map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-text-2">{k}</dt><dd className="text-right">{v}</dd></div>)}
            </dl>
          </Section>
          <Section title="Subscription">
            {s.subscription_detail ? (
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between"><dt className="text-text-2">Plan</dt><dd>{s.subscription_detail.plan} · {rupees(s.subscription_detail.price)}</dd></div>
                <div className="flex justify-between"><dt className="text-text-2">Trial ends</dt><dd>{date(s.subscription_detail.trial_ends_at)}</dd></div>
                <div className="flex justify-between"><dt className="text-text-2">Paid until</dt><dd>{date(s.subscription_detail.current_period_end)}</dd></div>
                {s.subscription_detail.status === "comped" && <div className="flex justify-between"><dt className="text-text-2">Free access</dt><dd>{s.subscription_detail.comped_until ? `till ${date(s.subscription_detail.comped_until)}` : "Lifetime"}</dd></div>}
              </dl>
            ) : <p className="text-text-2">No subscription.</p>}
          </Section>
          <Section title="Devices">
            {s.devices.length ? (
              <ul className="space-y-2 text-sm">{s.devices.map((d, i) => <li key={i} className="flex justify-between gap-3"><span className="capitalize">{d.device_label ?? d.platform ?? "Unknown"}</span><span className="text-text-2">{ago(d.last_used_at)}</span></li>)}</ul>
            ) : <p className="text-text-2">No logins yet.</p>}
          </Section>
        </div>
      </div>

      {open === "power" && (
        <ReasonDialog title={s.is_active ? `Switch off ${s.name}?` : `Switch on ${s.name}?`} confirm={s.is_active ? "Switch off" : "Switch on"} danger={s.is_active} onClose={() => setOpen(null)}
          note={s.is_active ? "Everyone in this shop will be stopped at once, on the app and the website. Their data stays." : "The shop can use Anylo again straight away."}
          onSubmit={async (reason) => { await api(`/admin/shops/${id}/active`, { method: "PUT", json: { is_active: !s.is_active, reason } }); refresh(); toast(s.is_active ? "Shop switched off." : "Shop switched on."); }} />
      )}
      {open === "trial" && (
        <ReasonDialog title="Extend trial" confirm={`Add ${days || 0} days`} onClose={() => setOpen(null)}
          note="Counted from today if the trial has already run out. Support can add up to 30 days."
          onSubmit={async (reason) => { await api(`/admin/shops/${id}/extend-trial`, { method: "POST", json: { days: Number(days), reason } }); refresh(); toast("Trial extended."); }}>
          <div className="flex gap-2">
            {["7", "14", "30"].map((d) => <button type="button" key={d} onClick={() => setDays(d)} className={`h-10 flex-1 rounded-lg text-sm font-semibold ${days === d ? "bg-primary text-on-primary" : "bg-surface-2"}`}>{d} days</button>)}
            <input value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, "").slice(0, 3))} inputMode="numeric" aria-label="Days" className="h-10 w-20 rounded-lg border border-border-strong bg-surface px-3" />
          </div>
        </ReasonDialog>
      )}
      {open === "free" && (
        <ReasonDialog title={`Give ${s.name} free access`} confirm={months === "lifetime" ? "Give lifetime access" : `Give ${months} months free`} onClose={() => setOpen(null)}
          note="They use Anylo without paying. You can end it any time; they go back to their trial or expired state."
          onSubmit={async (reason) => { await api(`/admin/shops/${id}/access`, { method: "POST", json: { months: months === "lifetime" ? null : Number(months), reason } }); refresh(); toast("Free access given."); }}>
          <div className="grid grid-cols-4 gap-2">
            {[["1", "1 month"], ["3", "3 months"], ["12", "1 year"], ["lifetime", "Lifetime"]].map(([v, l]) => (
              <button type="button" key={v} onClick={() => setMonths(v)} className={`h-10 rounded-lg text-sm font-semibold ${months === v ? "bg-primary text-on-primary" : "bg-surface-2"}`}>{l}</button>
            ))}
          </div>
        </ReasonDialog>
      )}
      {open === "unfree" && (
        <ReasonDialog title="End free access?" confirm="End free access" danger onClose={() => setOpen(null)}
          note="They go back to their trial if it's still running, otherwise to expired."
          onSubmit={async (reason) => { await api(`/admin/shops/${id}/access/revoke`, { method: "POST", json: { reason } }); refresh(); toast("Free access ended."); }} />
      )}
      {open === "edit" && <EditShopDialog s={s} onClose={() => setOpen(null)} onDone={refresh} />}
      {open === "delete" && (
        <ReasonDialog title={`Delete ${s.name}?`} confirm="Delete shop" danger onClose={() => setOpen(null)}
          note="The shop disappears from Anylo and everyone in it is stopped. Records are kept for the legal retention period, not erased."
          onSubmit={async (reason) => { await api(`/admin/shops/${id}?reason=${encodeURIComponent(reason)}`, { method: "DELETE" }); refresh(); nav("/admin/shops"); toast("Shop deleted."); }} />
      )}
      {open === "owner" && (
        <ReasonDialog title="Add an owner" confirm="Add owner" onClose={() => setOpen(null)}
          note="The person must already have an owner login. To make a new one, use Owners → New owner."
          onSubmit={async (reason) => { await api(`/admin/shops/${id}/owners`, { method: "POST", json: { login: ownerLogin, reason } }); setOwnerLogin(""); refresh(); toast("Owner added."); }}>
          <input value={ownerLogin} onChange={(e) => setOwnerLogin(e.target.value)} placeholder="Owner's email or mobile" aria-label="Owner's email or mobile" required className="h-12 w-full rounded-lg border border-border-strong bg-surface px-3" />
        </ReasonDialog>
      )}
      {removing && (
        <ReasonDialog title={`Remove ${removing.full_name} from ${s.name}?`} confirm="Remove owner" danger onClose={() => setRemoving(null)}
          note="Their login stays; they just lose access to this shop."
          onSubmit={async (reason) => { await api(`/admin/shops/${id}/owners/${removing.id}?reason=${encodeURIComponent(reason)}`, { method: "DELETE" }); refresh(); toast("Owner removed."); }} />
      )}
      {open === "view" && (
        <ReasonDialog title={`View ${s.name} as the owner`} confirm="Open read-only view" onClose={() => setOpen(null)}
          note="You'll see exactly what the owner sees for 30 minutes. Nothing can be changed."
          onSubmit={async (reason) => {
            const t = await api<{ access_token: string; minutes: number }>(`/admin/shops/${id}/impersonate`, { method: "POST", json: { reason } });
            await viewAs(t.access_token, t.minutes);
            nav("/app");
          }} />
      )}
    </>
  );
}

// --- owners ---

export function AdminOwners() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  useEffect(() => setPage(1), [dq]);
  const { data } = useQuery({
    queryKey: ["admin", "owners", dq, page],
    queryFn: () => api<Page<OwnerRow>>(`/admin/owners?${new URLSearchParams({ q: dq, page: String(page) })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader title="Owners" description={data ? `${data.total} owners` : undefined}
        action={<Button size="md" onClick={() => setCreating(true)}><Plus className="h-4 w-4" aria-hidden />New owner</Button>} />
      {creating && <CreateOwnerDialog onClose={() => setCreating(false)} />}
      <div className="mb-4"><SearchBox value={q} onChange={setQ} placeholder="Name, phone or email" /></div>
      <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
        {data?.items.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{o.full_name} {!o.is_active && <Badge tone="warning">Login off</Badge>}</p>
              <p className="text-sm text-text-2">{[o.phone, o.email].filter(Boolean).join(" · ")} · last login {ago(o.last_login_at)} · joined {date(o.created_at)}</p>
              <p className="mt-1 flex flex-wrap gap-2 text-sm">{o.shops.map((s) => <Link key={s.id} to={`/admin/shops/${s.id}`} className="font-medium text-primary hover:underline">{s.name}</Link>)}</p>
            </div>
            <PersonActions p={{ ...o, role: "owner" }} onDone={() => void qc.invalidateQueries({ queryKey: ["admin"] })} />
          </li>
        ))}
        {data?.items.length === 0 && <li className="p-8 text-center text-text-2">No owners match.</li>}
      </ul>
      {data && <div className="mt-3"><Pager page={page} total={data.total ?? 0} size={data.page_size} onPage={setPage} /></div>}
    </>
  );
}

// --- audit ---

const ACTION_LABEL: Record<string, string> = {
  switch_off: "Switched shop off", switch_on: "Switched shop on", extend_trial: "Extended trial", view_as: "Viewed as shop",
  reset_password: "One-time password", login_off: "Login switched off", login_on: "Login switched on",
};

function AuditList({ rows, showShop }: { rows: AuditRow[]; showShop: boolean }) {
  if (!rows.length) return <p className="text-text-2">Nothing yet.</p>;
  return (
    <ul className="divide-y divide-border text-sm">
      {rows.map((r) => (
        <li key={r.id} className="py-2.5">
          <p><span className="font-semibold">{ACTION_LABEL[r.action] ?? `${r.entity} · ${r.action}`}</span>
            {showShop && r.shop_id && <> · <Link to={`/admin/shops/${r.shop_id}`} className="text-primary hover:underline">{r.shop_name}</Link></>}</p>
          <p className="text-text-2">{new Date(r.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · {r.actor_email ?? "system"}{r.actor_role && ` (${r.actor_role})`}{reasonOf(r) && <> · “{reasonOf(r)}”</>}</p>
        </li>
      ))}
    </ul>
  );
}

export function AdminAudit() {
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [page, setPage] = useState(1);
  const da = useDebounced(actor);
  useEffect(() => setPage(1), [da, action]);
  const { data } = useQuery({
    queryKey: ["admin", "audit", da, action, page],
    queryFn: () => api<Page<AuditRow>>(`/admin/audit?${new URLSearchParams({ actor: da, action, page: String(page) })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader title="Audit log" description="Every change across Anylo: who, what, when and why." />
      <div className="mb-4 flex flex-wrap gap-3">
        <SearchBox value={actor} onChange={setActor} placeholder="Who (email)" />
        <select value={action} onChange={(e) => setAction(e.target.value)} aria-label="Action" className="h-11 rounded-lg border border-border-strong bg-surface px-3">
          <option value="">All actions</option>
          {Object.entries(ACTION_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      <Section title={`Page ${page}`}><AuditList rows={data?.items ?? []} showShop /></Section>
      <div className="mt-3 flex justify-end gap-2">
        <Button size="md" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button>
        <Button size="md" variant="secondary" disabled={(data?.items.length ?? 0) < (data?.page_size ?? 50)} onClick={() => setPage(page + 1)}>Older</Button>
      </div>
    </>
  );
}

// --- create shop / owner, edit shop ---

type Option = { value: string; label: string };
const useReference = () =>
  useQuery({ queryKey: ["reference"], queryFn: () => api<{ states: Option[]; business_types: Option[] }>("/meta/reference"), staleTime: Infinity });
const field = "h-12 w-full rounded-lg border border-border-strong bg-surface px-3";

/** Login details shown once, to read out or send to the owner. */
export function LoginCard({ title, login, password, onClose, children }: { title: string; login: string; password: string; onClose: () => void; children?: ReactNode }) {
  const toast = useToast((s) => s.show);
  const copy = () => navigator.clipboard?.writeText(`Anylo login\n${location.origin}\nLogin: ${login}\nPassword: ${password}`).then(() => toast("Copied."), () => toast("Couldn't copy."));
  return (
    <Dialog open onClose={onClose} title={title}>
      <p className="text-sm text-text-2">Share these with the owner. The password is shown only once and must be changed at first login.</p>
      <dl className="my-4 space-y-2 rounded-lg bg-surface-2 p-4">
        <div className="flex justify-between gap-3"><dt className="text-text-2">Login</dt><dd className="select-all font-semibold">{login}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-text-2">Password</dt><dd className="tnum select-all text-lg font-bold tracking-widest">{password}</dd></div>
      </dl>
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={() => void copy()}>Copy</Button>
        {children}
        <Button className="flex-1" onClick={onClose}>Done</Button>
      </div>
    </Dialog>
  );
}

function CreateShopDialog({ onClose }: { onClose: () => void }) {
  const ref = useReference();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ shop_id: string; login: string; temporary_password: string } | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null); setBusy(true);
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    try {
      setMade(await api("/admin/shops", { method: "POST", json: f }));
      void qc.invalidateQueries({ queryKey: ["admin"] });
    } catch (e2) { setError(err(e2, "Couldn't create the shop.")); } finally { setBusy(false); }
  }
  if (made) return (
    <LoginCard title="Shop created" login={made.login} password={made.temporary_password} onClose={onClose}>
      <Button variant="secondary" className="flex-1" onClick={() => { onClose(); nav(`/admin/shops/${made.shop_id}`); }}>Open shop</Button>
    </LoginCard>
  );
  return (
    <Dialog open onClose={onClose} title="New shop">
      <form onSubmit={submit} className="space-y-3">
        <FormError message={error} />
        <input name="shop_name" required minLength={2} placeholder="Shop name" aria-label="Shop name" className={field} />
        <input name="owner_name" required minLength={2} placeholder="Owner's name" aria-label="Owner's name" className={field} />
        <div className="grid grid-cols-2 gap-3">
          <input name="phone" required inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} placeholder="Owner's mobile" aria-label="Owner's mobile" className={field} />
          <input name="email" type="email" required placeholder="Owner's email (login)" aria-label="Owner's email" className={field} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <select name="business_type" defaultValue="general" aria-label="Type of shop" className={field}>{ref.data?.business_types.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          <select name="state_code" required defaultValue="" aria-label="State" className={field}><option value="" disabled>State</option>{ref.data?.states.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        </div>
        <input name="reason" required minLength={3} placeholder="Reason (e.g. set up on call)" aria-label="Reason" className={field} />
        <Button type="submit" className="w-full" loading={busy}>Create shop and owner login</Button>
      </form>
    </Dialog>
  );
}

function CreateOwnerDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ login: string; temporary_password: string } | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    try {
      setMade(await api("/admin/owners", { method: "POST", json: { ...f, phone: f.phone || null } }));
      void qc.invalidateQueries({ queryKey: ["admin"] });
    } catch (e2) { setError(err(e2, "Couldn't create the owner.")); }
  }
  if (made) return <LoginCard title="Owner login created" login={made.login} password={made.temporary_password} onClose={onClose} />;
  return (
    <Dialog open onClose={onClose} title="New owner">
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-text-2">For someone who owns or co-owns shops. Add them to a shop from the shop's page.</p>
        <FormError message={error} />
        <input name="full_name" required minLength={2} placeholder="Full name" aria-label="Full name" className={field} />
        <input name="email" type="email" required placeholder="Email (login)" aria-label="Email" className={field} />
        <input name="phone" inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} placeholder="Mobile (optional)" aria-label="Mobile" className={field} />
        <input name="reason" required minLength={3} placeholder="Reason" aria-label="Reason" className={field} />
        <Button type="submit" className="w-full">Create owner login</Button>
      </form>
    </Dialog>
  );
}

function EditShopDialog({ s, onClose, onDone }: { s: ShopDetail; onClose: () => void; onDone: () => void }) {
  const ref = useReference();
  const toast = useToast((t) => t.show);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    // Send only what changed, and blanks as nothing, so the audit shows exactly what was edited.
    const was: Record<string, string | null> = {
      name: s.name, business_type: s.business_type, phone: s.profile.phone, email: s.profile.email,
      address_line1: s.profile.address_line1, address_line2: s.profile.address_line2, city: s.city, pincode: s.profile.pincode,
    };
    const changes = Object.fromEntries(Object.entries(f).filter(([k, v]) => k !== "reason" && v.trim() && v !== (was[k] ?? "")));
    try {
      await api(`/admin/shops/${s.id}`, { method: "PATCH", json: { ...changes, reason: f.reason } });
      onDone(); onClose(); toast("Shop updated.");
    } catch (e2) { setError(err(e2, "Couldn't save.")); }
  }
  return (
    <Dialog open onClose={onClose} title={`Edit ${s.name}`}>
      <form onSubmit={submit} className="space-y-3">
        <FormError message={error} />
        <input name="name" defaultValue={s.name} required minLength={2} aria-label="Shop name" className={field} />
        <select name="business_type" defaultValue={s.business_type} aria-label="Type of shop" className={field}>{ref.data?.business_types.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        <div className="grid grid-cols-2 gap-3">
          <input name="phone" defaultValue={s.profile.phone ?? ""} inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} placeholder="Shop phone" aria-label="Shop phone" className={field} />
          <input name="email" type="email" defaultValue={s.profile.email ?? ""} placeholder="Shop email" aria-label="Shop email" className={field} />
        </div>
        <input name="address_line1" defaultValue={s.profile.address_line1 ?? ""} placeholder="Address line 1" aria-label="Address line 1" className={field} />
        <input name="address_line2" defaultValue={s.profile.address_line2 ?? ""} placeholder="Address line 2" aria-label="Address line 2" className={field} />
        <div className="grid grid-cols-2 gap-3">
          <input name="city" defaultValue={s.city ?? ""} placeholder="City" aria-label="City" className={field} />
          <input name="pincode" defaultValue={s.profile.pincode ?? ""} inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} placeholder="Pincode" aria-label="Pincode" className={field} />
        </div>
        <p className="text-xs text-text-2">State and GST details belong to the owner (Settings → GST), since they change the bills.</p>
        <input name="reason" required minLength={3} placeholder="Reason" aria-label="Reason" className={field} />
        <Button type="submit" className="w-full">Save</Button>
      </form>
    </Dialog>
  );
}

export { ago, date, err, PersonActions, Pager, ReasonDialog, rupees, SearchBox, SubBadge, Tile, useDebounced };
export type { Page };
