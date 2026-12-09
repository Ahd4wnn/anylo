import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/api/queryClient";
import { applyTheme } from "@/lib/theme";
import { Loader2 } from "lucide-react";
import { StrictMode, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from "react-router-dom";
import { AppShell } from "@/features/app/AppShell";
import { HomePage } from "@/features/app/HomePage";
import { LoginPage } from "@/features/auth/LoginPage";
import { ForceChangePage, ForgotPage, ResetPage } from "@/features/auth/PasswordPages";
import { SignupPage } from "@/features/auth/SignupPage";
import { isPlatform, useAuth } from "@/features/auth/store";
import { AdminAudit, AdminOverview, AdminOwners, AdminShell, AdminShop, AdminShops } from "@/features/admin/AdminPages";
import { AdminCrashes, AdminCustomers, AdminLedger, AdminNotifications, AdminStaff } from "@/features/admin/AdminMore";
import { OnboardingPage } from "@/features/onboarding/OnboardingPage";
import { ItemsPage } from "@/features/items/ItemsPage";
import { ProductEditor } from "@/features/items/ProductEditor";
import { ImportPage, LabelsPage, StockPage } from "@/features/items/ToolsPages";
import { PosPage } from "@/features/pos/PosPage";
import { InvoiceDetail, PublicInvoicePage, SalesPage } from "@/features/pos/SalesPages";
import { SettingsPage } from "@/features/settings/SettingsPage";
import "@/styles/index.css";
import { CustomerDetail, CustomersPage } from "@/features/money/CustomersPages";
import { MoneyPage } from "@/features/money/MoneyPages";
import { DashboardPage } from "@/features/finance/DashboardPage";
import { ReportsPage } from "@/features/finance/ReportsPage";
import { PurchaseEditor } from "@/features/purchasing/PurchaseEditor";
import { PurchaseDetail, PurchasingPage } from "@/features/purchasing/PurchasingPages";

const Spinner = () => (
  <div className="grid min-h-dvh place-items-center bg-bg"><Loader2 className="h-6 w-6 animate-spin text-brand" aria-label="Loading" /></div>
);

/** One place decides where a user is allowed to be. */
function Gate({ need, children }: { need: "anonymous" | "ready"; children: ReactNode }) {
  const { status, me, can } = useAuth();
  const path = useLocation().pathname;
  if (status === "loading") return <Spinner />;
  if (status !== need) return <Navigate to={need === "ready" ? "/login" : "/app"} replace />;
  if (need === "ready" && me) {
    if (me.user.must_change_password && path !== "/change-password") return <Navigate to="/change-password" replace />;
    // The platform team works in /admin; everyone else (and an admin viewing a shop) in the shop app.
    const inAdmin = path.startsWith("/admin");
    if (isPlatform(me) !== inAdmin && path !== "/change-password") return <Navigate to={isPlatform(me) ? "/admin" : "/app"} replace />;
    const mustOnboard = !me.impersonating && me.active_shop_id && !me.onboarding_completed && can("shop.settings");
    if (mustOnboard && path !== "/welcome" && path !== "/change-password") return <Navigate to="/welcome" replace />;
  }
  return <>{children}</>;
}

/** Owners and managers land on the dashboard; staff (and the shop picker) keep the simple home. */
function Home() {
  const { me, can } = useAuth();
  return me?.active_shop_id && can("report.view") ? <DashboardPage /> : <HomePage />;
}

const router = createBrowserRouter([
  { path: "/login", element: <Gate need="anonymous"><LoginPage /></Gate> },
  { path: "/signup", element: <Gate need="anonymous"><SignupPage /></Gate> },
  { path: "/forgot", element: <Gate need="anonymous"><ForgotPage /></Gate> },
  { path: "/reset/:token", element: <ResetPage /> },
  { path: "/i/:token", element: <PublicInvoicePage /> },
  { path: "/pos", element: <Gate need="ready"><PosPage /></Gate> },
  { path: "/change-password", element: <Gate need="ready"><ForceChangePage /></Gate> },
  { path: "/welcome", element: <Gate need="ready"><OnboardingPage /></Gate> },
  {
    path: "/app",
    element: <Gate need="ready"><AppShell /></Gate>,
    children: [
      { index: true, element: <Home /> },
      { path: "reports/*", element: <ReportsPage /> },
      { path: "items", element: <ItemsPage /> },
      { path: "items/new", element: <ProductEditor /> },
      { path: "items/import", element: <ImportPage /> },
      { path: "items/labels", element: <LabelsPage /> },
      { path: "items/stock", element: <StockPage /> },
      { path: "items/:id", element: <ProductEditor /> },
      { path: "sales", element: <SalesPage /> },
      { path: "sales/:id", element: <InvoiceDetail /> },
      { path: "customers", element: <CustomersPage /> },
      { path: "customers/:id", element: <CustomerDetail /> },
      { path: "money/*", element: <MoneyPage /> },
      { path: "purchases/new", element: <PurchaseEditor /> },
      { path: "purchases/:id", element: <PurchaseDetail /> },
      { path: "purchases/*", element: <PurchasingPage /> },
      { path: "settings/*", element: <SettingsPage /> },
    ],
  },
  {
    path: "/admin",
    element: <Gate need="ready"><AdminShell /></Gate>,
    children: [
      { index: true, element: <AdminOverview /> },
      { path: "shops", element: <AdminShops /> },
      { path: "shops/:id", element: <AdminShop /> },
      { path: "owners", element: <AdminOwners /> },
      { path: "audit", element: <AdminAudit /> },
      { path: "ledger", element: <AdminLedger /> },
      { path: "staff", element: <AdminStaff /> },
      { path: "customers", element: <AdminCustomers /> },
      { path: "notifications", element: <AdminNotifications /> },
      { path: "crashes", element: <AdminCrashes /> },
    ],
  },
  { path: "*", element: <Navigate to="/app" replace /> },
]);

function App() {
  const init = useAuth((s) => s.init);
  useEffect(() => { void init(); }, [init]);
  return <RouterProvider router={router} />;
}

applyTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
