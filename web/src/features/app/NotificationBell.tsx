import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/api/client";
import { useAuth } from "@/features/auth/store";
import { Dialog } from "@/ui/primitives";

interface Note { id: string; title: string; body: string; action_url: string | null; created_at: string; read: boolean }

/** Messages from the Anylo team. Checked every few minutes; opening the list marks them read. */
export function NotificationBell() {
  const qc = useQueryClient();
  const shop = useAuth((s) => s.me?.active_shop_id);
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ["notifications", shop],
    queryFn: () => api<{ items: Note[]; unread: number }>("/notifications"),
    enabled: !!shop,
    refetchInterval: 5 * 60_000,
  });
  if (!shop) return null;
  const unread = data?.unread ?? 0;
  async function show() {
    setOpen(true);
    if (unread) {
      qc.setQueryData(["notifications", shop], await api("/notifications/read-all", { method: "POST" }));
    }
  }
  return (
    <>
      <button onClick={() => void show()} aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}
        className="relative grid h-10 w-10 place-items-center rounded-lg text-text-2 hover:bg-surface-2">
        <Bell className="h-5 w-5" />
        {unread > 0 && <span className="absolute right-1.5 top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <Dialog open onClose={() => setOpen(false)} title="From Anylo">
          {data?.items.length ? (
            <ul className="divide-y divide-border">
              {data.items.map((n) => (
                <li key={n.id} className="py-3">
                  <p className="font-semibold">{n.title}</p>
                  {n.body && <p className="mt-1 whitespace-pre-line text-sm text-text-2">{n.body}</p>}
                  <p className="mt-1 flex items-center gap-3 text-xs text-text-3">
                    {new Date(n.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                    {n.action_url && (n.action_url.startsWith("/")
                      ? <Link to={n.action_url} onClick={() => setOpen(false)} className="font-semibold text-primary hover:underline">Open</Link>
                      : <a href={n.action_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary hover:underline">Open</a>)}
                  </p>
                </li>
              ))}
            </ul>
          ) : <p className="text-text-2">No messages yet.</p>}
        </Dialog>
      )}
    </>
  );
}
