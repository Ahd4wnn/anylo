import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "@/features/auth/store";
import { useShop } from "@/features/shop/api";
import { PageHeader } from "@/ui/primitives";
import { BusinessForm, FeaturesForm, LogoAndUpiForm, TaxForm } from "./forms";
import { PrinterPanel } from "@/features/printer/PrinterPanel";
import { AppearancePicker, VoiceLanguagePicker } from "@/features/pos/inputs";
import { SecurityPanel } from "./SecurityPanel";
import { StaffPanel } from "./StaffPanel";
import { ComingSoon } from "./ComingSoon";

function ShopSettings({ section }: { section: "business" | "tax" }) {
  const { data: shop, isLoading } = useShop();
  if (isLoading || !shop) return <p className="text-text-2">Loading…</p>;
  return section === "business"
    ? <div className="space-y-6"><BusinessForm shop={shop} /><FeaturesForm shop={shop} /><LogoAndUpiForm shop={shop} /></div>
    : <TaxForm shop={shop} />;
}

export function SettingsPage() {
  const can = useAuth((s) => s.can);
  const tabs = [
    ...(can("shop.settings") ? [{ to: "business", label: "Business" }, { to: "tax", label: "GST" }] : []),
    ...(can("staff.salespeople") ? [{ to: "staff", label: "Staff" }] : []),
    { to: "printing", label: "Appearance & printing" },
    { to: "security", label: "Security" },
    ...(can("ai.use") ? [{ to: "ai", label: "AI manager" }] : []),
    ...(can("shop.settings") ? [{ to: "whatsapp", label: "WhatsApp" }] : []),
  ];
  return (
    <>
      <PageHeader title="Settings" />
      {/* Baseline drawn inside the bar (inset shadow) so the active underline never overflows and adds a scrollbar. */}
      <nav className="mb-6 flex gap-1 overflow-x-auto shadow-[inset_0_-1px_0_rgb(var(--border))] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Settings sections">
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to}
            className={({ isActive }) => `whitespace-nowrap border-b-2 px-4 py-2.5 font-medium ${isActive ? "border-primary text-primary" : "border-transparent text-text-2 hover:text-text"}`}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<Navigate to={tabs[0].to} replace />} />
        <Route path="business" element={<ShopSettings section="business" />} />
        <Route path="tax" element={<ShopSettings section="tax" />} />
        <Route path="staff" element={<StaffPanel />} />
        <Route path="printing" element={<div className="space-y-6"><AppearancePicker /><PrinterPanel /><VoiceLanguagePicker /></div>} />
        <Route path="security" element={<SecurityPanel />} />
        <Route path="ai" element={<ComingSoon feature="ai" />} />
        <Route path="whatsapp" element={<ComingSoon feature="whatsapp" />} />
      </Routes>
    </>
  );
}
