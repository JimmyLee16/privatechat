"use client";

// /family/[childId]/settings — child controls:
// quiet hours (start/end + days), monitoring banner toggle, calls toggle,
// danh bạ được duyệt + yêu cầu chờ duyệt của riêng con này.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useChildControls, useFamily } from "@/lib/hooks/use-family";
import { invalidateContactGateCache } from "@/lib/hooks/use-user-search";
import { QuietHoursPicker } from "@/components/family/QuietHoursPicker";
import { ScreenTimePicker } from "@/components/family/ScreenTimePicker";
import { CallsToggle } from "@/components/family/CallsToggle";
import { GamesToggle } from "@/components/family/GamesToggle";
import { ContentFilterToggle } from "@/components/family/ContentFilterToggle";
import { MonitorBannerToggle } from "@/components/family/MonitorBannerToggle";
import { ContactRequestCard } from "@/components/family/ContactRequestCard";
import { DecidedRequestRow } from "@/components/family/DecidedRequestRow";
import { MemberRow } from "@/components/family/MemberRow";
import {
  Card,
  EmojiAvatar,
  SectionTitle,
} from "@/components/family/_shared";
import { Icon } from "@/components/ui/Icon";
import type { ProfileLite } from "@/lib/stores/family";

type ApprovedRow = {
  child_id: string;
  contact_id: string;
  created_at: string;
  contact: ProfileLite | null;
};

export default function ChildSettingsPage() {
  const { childId } = useParams<{ childId: string }>();
  const supabase = useMemo(() => createClient(), []);
  const { children, requests, decidedRequests, members, decideRequest, refresh } =
    useFamily();
  const { controls, update } = useChildControls(childId);

  const child = children.find((c) => c.id === childId);
  const childName = child?.display_name ?? child?.username ?? "Con";
  const childRequests = requests.filter((r) => r.child_id === childId);
  const childDecided = decidedRequests.filter((r) => r.child_id === childId);

  const [contacts, setContacts] = useState<ApprovedRow[]>([]);
  const [busyField, setBusyField] = useState<string | null>(null);
  const [pageErr, setPageErr] = useState<string | null>(null);

  // Pre-approve: parent chủ động thêm contact cho con (không cần chờ con xin).
  const [addOpen, setAddOpen] = useState(false);
  const [addQ, setAddQ] = useState("");
  const [found, setFound] = useState<ProfileLite[]>([]);
  const [addingId, setAddingId] = useState<string | null>(null);

  const loadContacts = useCallback(async () => {
    if (!childId) return;
    const { data } = await supabase
      .from("approved_contacts")
      .select(
        "child_id, contact_id, created_at, contact:profiles!approved_contacts_contact_id_fkey(id, username, display_name, avatar_emoji, avatar_bg, avatar_url)",
      )
      .eq("child_id", childId);
    setContacts(
      ((data ?? []) as unknown as (Omit<ApprovedRow, "contact"> & {
        contact: ProfileLite | ProfileLite[] | null;
      })[]).map((r) => ({
        ...r,
        contact: Array.isArray(r.contact) ? (r.contact[0] ?? null) : r.contact,
      })),
    );
  }, [supabase, childId]);

  useEffect(() => {
    // Defer qua microtask — react-hooks/set-state-in-effect.
    queueMicrotask(() => void loadContacts());
  }, [loadContacts]);

  const patch = async (field: string, p: Parameters<typeof update>[0]) => {
    setBusyField(field);
    setPageErr(null);
    try {
      await update(p);
    } catch (e) {
      setPageErr(e instanceof Error ? e.message : "Không lưu được");
    } finally {
      setBusyField(null);
    }
  };

  const removeContact = async (contactId: string) => {
    const { error } = await supabase
      .from("approved_contacts")
      .delete()
      .eq("child_id", childId)
      .eq("contact_id", contactId);
    if (error) throw new Error(error.message);
    invalidateContactGateCache(childId);
    await loadContacts();
  };

  // Search profiles khi gõ — exclude con mình + contact đã duyệt.
  useEffect(() => {
    if (!addOpen) return;
    const q = addQ.trim();
    const t = setTimeout(async () => {
      if (!q) {
        setFound([]);
        return;
      }
      const { data } = await supabase
        .from("profiles")
        .select("id, username, display_name, avatar_emoji, avatar_bg, avatar_url")
        .neq("id", childId)
        .or(`username.ilike.%${q}%,display_name.ilike.%${q}%`)
        .limit(10);
      const approvedIds = new Set(contacts.map((c) => c.contact_id));
      setFound(((data ?? []) as ProfileLite[]).filter((p) => !approvedIds.has(p.id)));
    }, 250);
    return () => clearTimeout(t);
  }, [addQ, addOpen, childId, contacts, supabase]);

  const preApprove = async (contactId: string) => {
    setAddingId(contactId);
    setPageErr(null);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      // ac_insert: is_parent_of(child) — parent thêm thẳng, con chat được ngay.
      const { error } = await supabase.from("approved_contacts").insert({
        child_id: childId,
        contact_id: contactId,
        approved_by: user?.id,
      });
      if (error) throw error;
      invalidateContactGateCache(childId);
      await loadContacts();
      setFound((f) => f.filter((p) => p.id !== contactId));
    } catch (e) {
      setPageErr(e instanceof Error ? e.message : "Không thêm được");
    } finally {
      setAddingId(null);
    }
  };

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-background/90 backdrop-blur-md flex justify-between items-center px-4 py-2 safe-top">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href={`/family/${childId}`}
            aria-label="Quay lại"
            className="w-10 h-10 rounded-full flex items-center justify-center bg-surface-2 hover:bg-surface-2/60 active:scale-95 transition-all text-foreground shrink-0"
          >
            <Icon name="back" size={22} />
          </Link>
          <div className="flex flex-col min-w-0">
            <h1 className="text-base font-bold tracking-tight text-foreground leading-tight truncate">
              Kiểm soát của {childName}
            </h1>
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block animate-pulse" />
              <span className="text-[11px] text-foreground/55 font-medium">
                Đang hoạt động · Family Safe
              </span>
            </div>
          </div>
        </div>
        <EmojiAvatar emoji={child?.avatar_emoji} bg={child?.avatar_bg} path={child?.avatar_url} size={40} />
      </header>

      <main className="flex-1 px-4 pt-3 pb-12 space-y-5 max-w-md w-full mx-auto">
        {/* Child mini banner */}
        <section className="bg-gradient-to-r from-surface to-surface-2 p-4 rounded-3xl border border-line relative overflow-hidden">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <EmojiAvatar
                emoji={child?.avatar_emoji}
                bg={child?.avatar_bg}
                path={child?.avatar_url}
                size={48}
              />
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-base font-bold text-foreground">
                    {childName}
                  </span>
                </div>
                <p className="text-[11px] text-accent flex items-center gap-1 mt-0.5">
                  <Icon name="shield-check" size={15} />
                  Quyền riêng tư được bảo vệ
                </p>
              </div>
            </div>
            <span className="bg-accent/15 text-accent text-[11px] font-semibold px-3 py-1.5 rounded-full flex items-center gap-1 border border-accent/20">
              <Icon name="shield" size={12} />
              Trẻ em
            </span>
          </div>
        </section>

        {/* GIỜ NGHỈ */}
        <section className="space-y-2">
          <SectionTitle icon="moon">Giờ nghỉ</SectionTitle>
          <QuietHoursPicker
            enabled={controls?.quiet_hours_enabled ?? false}
            from={controls?.quiet_from}
            to={controls?.quiet_to}
            days={controls?.quiet_days}
            timezone={controls?.quiet_timezone}
            disabled={busyField === "quiet"}
            onChange={(p) => void patch("quiet", p)}
          />
        </section>

        {/* GIỜ DÙNG HẰNG NGÀY */}
        <section className="space-y-2">
          <SectionTitle icon="hourglass">Giờ dùng hằng ngày</SectionTitle>
          <ScreenTimePicker
            enabled={controls?.screen_time_enabled ?? false}
            minutes={controls?.screen_time_minutes ?? null}
            disabled={busyField === "screentime"}
            onChange={(p) => void patch("screentime", p)}
          />
        </section>

        {/* GIÁM SÁT TÔN TRỌNG */}
        <section className="space-y-2">
          <SectionTitle icon="eye">Giám sát tôn trọng</SectionTitle>
          <Card className="divide-y divide-line/60 overflow-hidden">
            <CallsToggle
              checked={controls?.calls_enabled ?? true}
              disabled={busyField === "calls"}
              onChange={(v) => void patch("calls", { calls_enabled: v })}
            />
            <GamesToggle
              checked={controls?.games_enabled ?? true}
              disabled={busyField === "games"}
              onChange={(v) => void patch("games", { games_enabled: v })}
            />
            <ContentFilterToggle
              checked={controls?.content_filter_enabled ?? true}
              disabled={busyField === "filter"}
              onChange={(v) => void patch("filter", { content_filter_enabled: v })}
            />
            <MonitorBannerToggle
              checked={controls?.show_monitoring_banner ?? true}
              disabled={busyField === "monitor"}
              onChange={(v) => void patch("monitor", { show_monitoring_banner: v })}
            />
          </Card>
          {pageErr && (
            <p className="text-xs text-rose-500 px-2">{pageErr}</p>
          )}
        </section>

        {/* DANH BẠ AN TOÀN */}
        <section className="space-y-2">
          <SectionTitle
            icon="users"
            trailing={
              <span className="text-[11px] font-semibold text-accent">
                {contacts.length} người
              </span>
            }
          >
            Danh bạ an toàn
          </SectionTitle>
          <button
            type="button"
            onClick={() => setAddOpen((v) => !v)}
            className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-full border border-accent/30 bg-accent/10 text-sm font-bold text-accent active:scale-[0.98] transition-all"
          >
            <Icon name="user-plus" size={17} />
            {addOpen ? "Đóng" : "Thêm liên hệ cho con"}
          </button>
          {addOpen && (
            <Card className="p-3 space-y-2">
              <input
                value={addQ}
                onChange={(e) => setAddQ(e.target.value)}
                placeholder="Tìm username hoặc tên…"
                className="w-full min-h-[44px] rounded-2xl bg-surface-2 border border-line px-4 text-[14px] text-foreground outline-none focus:border-accent/60"
              />
              {found.length > 0 && (
                <div className="divide-y divide-line/60">
                  {found.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-3 py-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <EmojiAvatar emoji={p.avatar_emoji} bg={p.avatar_bg} path={p.avatar_url} size={34} />
                        <div className="min-w-0 leading-tight">
                          <p className="truncate text-[14px] font-bold text-foreground">
                            {p.display_name ?? p.username}
                          </p>
                          <p className="truncate text-[11px] text-foreground/50">
                            @{p.username}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={addingId !== null}
                        onClick={() => void preApprove(p.id)}
                        className="min-h-[36px] shrink-0 rounded-full bg-accent px-4 text-[12px] font-bold text-accent-ink active:scale-95 disabled:opacity-50"
                      >
                        {addingId === p.id ? "Đang thêm…" : "Duyệt luôn"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {addQ.trim() && found.length === 0 && (
                <p className="py-2 text-center text-[12px] text-foreground/45">
                  Không thấy ai khớp — hoặc đã được duyệt hết rồi.
                </p>
              )}
            </Card>
          )}
          <Card className="divide-y divide-line/60 overflow-hidden">
            {contacts.length === 0 && (
              <p className="p-5 text-sm text-foreground/50 text-center">
                Chưa có liên hệ được duyệt — con muốn chat với ai sẽ gửi yêu
                cầu lên đây.
              </p>
            )}
            {contacts.map((c) => (
              <MemberRow
                key={c.contact_id}
                name={
                  c.contact?.display_name ?? c.contact?.username ?? "Liên hệ"
                }
                username={c.contact?.username}
                emoji={c.contact?.avatar_emoji}
                bg={c.contact?.avatar_bg}
                path={c.contact?.avatar_url}
                canRemove
                onRemove={() => removeContact(c.contact_id)}
              />
            ))}
          </Card>
        </section>

        {/* Yêu cầu chờ duyệt của con này */}
        {childRequests.length > 0 && (
          <section className="space-y-2">
            <SectionTitle icon="user-plus">
              Yêu cầu chờ duyệt ({childRequests.length})
            </SectionTitle>
            {childRequests.map((r) => (
              <ContactRequestCard
                key={r.id}
                request={r}
                onApprove={async (id) => {
                  await decideRequest(id, true);
                  await loadContacts();
                  await refresh();
                }}
                onReject={async (id) => {
                  await decideRequest(id, false);
                  await refresh();
                }}
              />
            ))}
          </section>
        )}

        {/* Audit: request của con này đã quyết gần đây */}
        {childDecided.length > 0 && (
          <section className="space-y-2">
            <SectionTitle icon="check-check">
              Đã xử lý gần đây ({childDecided.length})
            </SectionTitle>
            <Card className="divide-y divide-line/60">
              {childDecided.map((r) => (
                <DecidedRequestRow key={r.id} request={r} members={members} />
              ))}
            </Card>
          </section>
        )}

        {/* Footer reassurance */}
        <footer className="pt-2 pb-4">
          <div className="p-4 rounded-3xl bg-surface border border-accent/20 shadow-sm">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-2xl bg-accent/15 text-accent flex items-center justify-center shrink-0 mt-0.5">
                <Icon name="lock" size={20} />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground leading-snug">
                  Kiểm soát của ba mẹ không phá mã hoá — con vẫn riêng tư với
                  bạn bè
                </p>
                <p className="text-[11px] text-foreground/50">
                  Mã hoá đầu-cuối AES-256 · PrivateChat Family Edition
                </p>
              </div>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
