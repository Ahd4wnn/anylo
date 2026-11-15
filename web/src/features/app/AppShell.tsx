import { BarChart3, ChevronDown, Home, LogOut, MessageCircle, Package, ReceiptText, Settings, ShoppingCart, Sparkles, Store, Truck, Users, Wallet } from "lucide-react";
import { useState, type ReactNode } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "@/features/auth/store";
import { Logo } from "@/ui/Logo";
import { Toaster } from "@/ui/primitives";
import { NotificationBell } from "./NotificationBell";

const NAV = [
  { to: "/app", label: "Home", icon: Home, end: true },
  { to: "/pos", label: "Sell", icon: ShoppingCart },
  { to: "/app/sales", label: "Sales", icon: ReceiptText },
  { to: "/app/items", label: "Items", icon: Package },
  { to: "/app/purchases", label: "Purchases", icon: Truck, perm: "purchase.manage" },
  { to: "/app/customers", label: "Customers", icon: Users },
  { to: "/app/money", label: "Money", icon: Wallet },
  { to: "/app/reports", label: "Reports", icon: BarChart3 },
  { to: "/app/settings", label: "Settings", icon: Settings },
];

const SOON = [
  { to: "/app/settings/ai", label: "AI manager", icon: Sparkles, perm: "ai.use" },
  { to: "/app/settings/whatsapp", label: "WhatsApp", icon: MessageCircle, perm: "shop.settings" },
];

function ShopSwitcher() {
  const { me, switchShop } = useAuth();
  const [open, setOpen] = useState(false);
  if (!me || me.shops.length < 2) return <p className="truncate text-sm font-semibold text-text">{me?.shops[0]?.name}</p>;
  const active = me.shops.find((s) => s.id === me.active_shop_id);
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex h-10 max-w-[220px] items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-semibold hover:bg-surface-2">
        <Store className="h-4 w-4 text-brand" aria-hidden /><span className="truncate">{active?.name ?? "Choose shop"}</span>
        <ChevronDown className="h-4 w-4 text-text-2" aria-hidden />
      </button>
      {open && (
        <ul className="absolute left-0 z-30 mt-2 w-64 rounded-lg border border-border bg-surface p-1 shadow-e2">
          {me.shops.map((s) => (
            <li key={s.id}>
              <button onClick={() => { setOpen(false); void switchShop(s.id); }}
                className={`w-full rounded-md px-3 py-2.5 text-left text-sm hover:bg-surface-2 ${s.id === me.active_shop_id ? "bg-tint font-semibold" : ""}`}>
                {s.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NavItem({ to, label, icon: Icon, end, compact }: (typeof NAV)[number] & { compact?: boolean }) {
  return (
    <NavLink to={to} end={end}
      className={({ isActive }) => compact
        ? `flex flex-1 flex-col items-center gap-1 py-2 text-xs font-medium ${isActive ? "text-primary" : "text-text-2"}`
        : `flex h-10 items-center gap-3 rounded-lg px-3 font-medium transition-colors ${isActive ? "bg-primary-soft text-on-primary-soft" : "text-text-2 hover:bg-surface-2 hover:text-text"}`}>
      <Icon className="h-5 w-5" aria-hidden />{label}
    </NavLink>
  );
}

export function AppShell({ children }: { children?: ReactNode }) {
  const { me, logout, can, exitViewAs } = useAuth();
  const nav = useNavigate();
  const sub = me?.subscription;
  const suspended = me && !me.shop_active && !me.impersonating;
  return (
    <div className="min-h-dvh bg-bg lg:grid lg:grid-cols-[256px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-border bg-surface p-4 lg:flex">
        <div className="px-2 pb-4 pt-1"><Logo size={32} /></div>
        {/* Menu scrolls on its own so the account row always stays on screen, even on short laptop screens. */}
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          <nav className="space-y-0.5" aria-label="Main">{NAV.filter((n) => !("perm" in n) || can(n.perm ?? "")).map((n) => <NavItem key={n.to} {...n} />)}</nav>
          <div className="mt-2 space-y-0.5 border-t border-border pt-2">
            {SOON.filter((n) => can(n.perm)).map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} className="flex h-9 items-center gap-3 rounded-lg px-3 text-sm font-medium text-text-3 hover:bg-surface-2">
                <Icon className="h-4 w-4" aria-hidden />{label}
                <span className="ml-auto rounded-full bg-surface-2 px-2 py-0.5 text-xs font-semibold text-text-2">Soon</span>
              </NavLink>
            ))}
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3 border-t border-border px-1 pt-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary-soft text-sm font-bold text-on-primary-soft" aria-hidden>
            {me?.user.full_name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold leading-tight">{me?.user.full_name}</p>
            <p className="truncate text-xs capitalize text-text-2">{me?.user.role}</p>
          </div>
          <button onClick={logout} title="Log out" aria-label="Log out"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-text-2 hover:bg-surface-2 hover:text-danger">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col pb-20 lg:pb-0">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border bg-surface/90 px-4 backdrop-blur sm:px-6">
          <span className="lg:hidden"><Logo size={28} /></span>
          <ShopSwitcher />
          <span className="ml-auto"><NotificationBell /></span>
          <NavLink to="/app/reports" className="grid h-10 w-10 place-items-center rounded-lg text-text-2 hover:bg-surface-2 lg:hidden" aria-label="Reports">
            <BarChart3 className="h-5 w-5" />
          </NavLink>
          <NavLink to="/app/settings" className="grid h-10 w-10 place-items-center rounded-lg text-text-2 hover:bg-surface-2 lg:hidden" aria-label="Settings">
            <Settings className="h-5 w-5" />
          </NavLink>
          <button onClick={logout} className="grid h-10 w-10 place-items-center rounded-lg text-text-2 hover:bg-surface-2 lg:hidden" aria-label="Log out">
            <LogOut className="h-5 w-5" />
          </button>
        </header>
        {me?.impersonating && (
          <div className="flex flex-wrap items-center justify-center gap-3 border-b border-border bg-primary px-4 py-2 text-sm text-on-primary sm:px-6">
            <span>Viewing <b>{me.shops.find((s) => s.id === me.active_shop_id)?.name ?? "this shop"}</b> as the owner · read-only</span>
            <button onClick={() => void exitViewAs().then(() => nav(`/admin/shops/${me.active_shop_id}`))} className="rounded-md bg-on-primary/15 px-3 py-1 font-semibold hover:bg-on-primary/25">Back to admin</button>
          </div>
        )}
        {sub?.status === "trialing" && !me?.impersonating && (
          <div className="border-b border-border bg-warning-soft px-4 py-2 text-center text-sm text-warning sm:px-6">
            Free trial: <span className="font-semibold">{sub.days_left} days left</span>. Then ₹599/month, GST included.
          </div>
        )}
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
          {suspended ? (
            <div className="mx-auto max-w-md rounded-xl border border-border bg-surface p-6 text-center">
              <h1 className="text-xl font-bold">This shop is switched off</h1>
              <p className="mt-2 text-text-2">Your data is safe. Please contact Anylo support to switch it back on.</p>
            </div>
          ) : children ?? <Outlet />}
        </main>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-border bg-surface lg:hidden" aria-label="Main">
        {NAV.filter((n) => !["Reports", "Settings", "Purchases"].includes(n.label)).map((n) => <NavItem key={n.to} {...n} compact />)}
      </nav>
      <Toaster />
    </div>
  );
}
