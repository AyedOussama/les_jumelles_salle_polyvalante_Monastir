"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCheck, Loader2, Sparkles, Speaker, Utensils, Wind } from "lucide-react";
import { SessionExpiredError, useBookings } from "@/lib/context/BookingContext";
import { useToast } from "@/lib/context/ToastContext";
import type { Booking } from "@/lib/context/BookingContext";
import { checkAdminSession, logoutAdmin } from "@/app/actions/auth";
import { getAdminSettingsAction, updateSettingsAction } from "@/app/actions/settings";
import type { SystemSettings } from "@/app/actions/settings";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminMobileNav, AdminSidebar, type AdminView } from "@/components/admin/AdminSidebar";
import { DashboardReservations } from "@/components/admin/DashboardReservations";
import type { GroupedPendingBookings, ReservationsTab } from "@/components/admin/DashboardReservations";
import { EditBookingModal } from "@/components/admin/EditBookingModal";
import { ContractModal } from "@/components/admin/ContractModal";
import { SettingsPanel } from "@/components/admin/SettingsPanel";
import { RamadanAdminPanel } from "@/components/ramadan/RamadanAdminPanel";
import { useRamadanAdmin } from "@/components/ramadan/useRamadanAdmin";
import ramadanStyles from "@/components/ramadan/ramadan.module.css";
import { getExtraDisplayLabel } from "@/lib/bookingOptions";

export function AdminDashboardClient() {
  const { bookings, availability, rejectBooking, cancelBooking, deleteBooking, updateBooking, loadAdminBookings, refreshAvailability } = useBookings();
  const toast = useToast();
  const [isAuth, setIsAuth] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState("");
  const [sessionExpired, setSessionExpired] = useState(false);
  const ramadan = useRamadanAdmin(isAuth === true);
  const [activeTab, setActiveTab] = useState<ReservationsTab>("pending");
  const [activeView, setActiveView] = useState<AdminView>("dashboard");
  const [activeSettingsSection, setActiveSettingsSection] = useState<"packs" | "extras" | "about" | "photos">("packs");
  const [activePackId, setActivePackId] = useState<string | null>(null);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [savedSettingsSignature, setSavedSettingsSignature] = useState<string | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [generatingPdfId, setGeneratingPdfId] = useState<number | null>(null);
  const [pendingLeaveAction, setPendingLeaveAction] = useState<null | (() => void | Promise<void>)>(null);
  const router = useRouter();

  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [contractBooking, setContractBooking] = useState<Booking | null>(null);
  const [editTargetStatus, setEditTargetStatus] = useState<Booking["status"] | undefined>();

  const openEditModal = (booking: Booking, targetStatus?: Booking["status"]) => {
    setEditingBooking(booking);
    setEditTargetStatus(targetStatus);
  };

  const settingsSignature = useMemo(() => {
    return settings ? JSON.stringify(settings) : null;
  }, [settings]);

  const hasUnsavedSettings =
    activeView === "settings" &&
    Boolean(settingsSignature && savedSettingsSignature && settingsSignature !== savedSettingsSignature);

  const reportActionError = (error: unknown, fallback: string) => {
    if (error instanceof SessionExpiredError) setSessionExpired(true);
    toast.error(error instanceof Error ? error.message : fallback);
  };

  const handleReject = async (id: number) => {
    try {
      await rejectBooking(id);
      toast.success("Demande refusée. Elle reste disponible dans l'onglet Refusées.");
    } catch (error) {
      reportActionError(error, "Impossible de refuser cette demande.");
    }
  };

  const handleRestore = async (id: number) => {
    try {
      await cancelBooking(id);
      toast.success("La demande est de nouveau en attente.");
    } catch (error) {
      reportActionError(error, "Impossible de remettre cette demande en attente.");
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await deleteBooking(id);
      toast.success("Demande supprimée.");
    } catch (error) {
      reportActionError(error, "Impossible de supprimer cette demande.");
    }
  };

  const handleSaveEdit = async (id: number, data: Partial<Omit<Booking, "id" | "dossierNum">>) => {
    try {
      await updateBooking(id, data);
      setEditingBooking(null);
      setEditTargetStatus(undefined);
      toast.success("Modifications enregistrées avec succès !");
    } catch (err) {
      reportActionError(err, "Erreur lors de l'enregistrement des modifications.");
    }
  };

  const downloadPdfInvoice = async (booking: Booking) => {
    setGeneratingPdfId(booking.id);
    try {
      const response = await fetch(`/api/admin/bookings/${booking.id}/devis`, {
        method: "GET",
        credentials: "same-origin",
      });

      if (!response.ok) {
        let errorMessage = "Une erreur est survenue lors de la génération du PDF.";
        try {
          const payload = await response.json() as { error?: string };
          if (payload.error) errorMessage = payload.error;
        } catch {
          // Keep the generic message when the server did not return JSON.
        }
        throw new Error(errorMessage);
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Devis_${booking.dossierNum}_${booking.name.replace(/\s+/g, "_")}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error("[PDF generation error]:", error);
      toast.error(error instanceof Error ? error.message : "Une erreur est survenue lors de la génération du PDF.");
    } finally {
      setGeneratingPdfId(null);
    }
  };

  // Validate httpOnly session cookie on mount
  useEffect(() => {
    let isMounted = true;
    let refreshInterval: ReturnType<typeof setInterval> | undefined;

    const loadSettings = async () => {
      try {
        const result = await getAdminSettingsAction();
        if (!isMounted || !result.success) return;
        setSettings(result.settings);
        setSavedSettingsSignature(JSON.stringify(result.settings));
      } catch (err) {
        console.error("Failed to load settings:", err);
      } finally {
        if (isMounted) setSettingsLoading(false);
      }
    };

    // A failed refresh keeps the screen and the text being typed: only a message is shown.
    const refreshBookings = async () => {
      try {
        await loadAdminBookings();
        if (isMounted) setSessionExpired(false);
      } catch (error) {
        if (isMounted && error instanceof SessionExpiredError) setSessionExpired(true);
      }
    };

    const verifySession = async () => {
      try {
        if (!(await checkAdminSession())) {
          router.push("/admin");
          return;
        }
        await loadAdminBookings();
        if (!isMounted) return;
        setIsAuth(true);
        refreshInterval = setInterval(() => void refreshBookings(), 30000);
        await loadSettings();
      } catch (error) {
        console.error("Failed to open the dashboard:", error);
        if (isMounted) setLoadError(error instanceof Error ? error.message : "Impossible de charger les réservations.");
      }
    };
    void verifySession();

    return () => {
      isMounted = false;
      if (refreshInterval) {
        clearInterval(refreshInterval);
      }
    };
  }, [router, loadAdminBookings]);

  // The main calendar follows what has just been decided in the Ramadan section.
  useEffect(() => {
    if (!ramadan.data) return;
    refreshAvailability().catch((error) => console.error("Failed to refresh availability:", error));
  }, [ramadan.data, refreshAvailability]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedSettings) return;
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedSettings]);

  const handleSaveSettings = async () => {
    if (!settings) return false;
    setSavingSettings(true);
    try {
      const res = await updateSettingsAction(settings);
      if (res.success) {
        const persistedSettings = res.settings || settings;
        setSettings(persistedSettings);
        setSavedSettingsSignature(JSON.stringify(persistedSettings));
        toast.success("Paramètres de la salle sauvegardés avec succès !");
        return true;
      } else {
        toast.error("Erreur lors de la sauvegarde : " + res.error);
        return false;
      }
    } catch (err) {
      console.error(err);
      toast.error("Une erreur inattendue est survenue lors de la sauvegarde.");
      return false;
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSettingsPersisted = (persistedSettings: SystemSettings) => {
    setSavedSettingsSignature(JSON.stringify(persistedSettings));
  };

  const requestProtectedLeave = (action: () => void | Promise<void>) => {
    if (hasUnsavedSettings) {
      setPendingLeaveAction(() => action);
      return;
    }
    void action();
  };

  const handleSaveThenLeave = async () => {
    const action = pendingLeaveAction;
    const saved = await handleSaveSettings();
    if (!saved) return;
    setPendingLeaveAction(null);
    await action?.();
  };

  const handleLogout = async () => {
    await logoutAdmin();
    router.push("/admin");
    router.refresh();
  };

  const getExtraLabel = (key: string) => getExtraDisplayLabel(key, settings?.extras);

  const getExtraIcon = (key: string) => {
    switch (key) {
      case "decoration": return <Sparkles size={12} />;
      case "sonorisation": return <Speaker size={12} />;
      case "climatisation": return <Wind size={12} />;
      case "traiteur": return <Utensils size={12} />;
      default: return <ClipboardCheck size={12} />;
    }
  };

  if (isAuth === null && loadError) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex flex-col items-center justify-center gap-4 p-6 text-center text-slate-600">
        <h2 className="text-xl font-serif text-slate-800 font-bold tracking-wide">Chargement impossible</h2>
        <p role="alert" className="max-w-md text-sm">{loadError}</p>
        <button onClick={() => window.location.reload()} className="rounded-xl bg-[#1A242B] px-6 py-3 text-xs font-bold text-white hover:bg-slate-800">
          Réessayer
        </button>
      </div>
    );
  }

  // Loading Screen while verifying session
  if (isAuth === null) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex flex-col items-center justify-center text-slate-500">
        <Loader2 size={40} className="animate-spin text-[#C5A880] mb-4" />
        <h2 className="text-xl font-serif text-slate-800 font-bold tracking-wide">Connexion en cours</h2>
        <p className="text-sm font-light tracking-wide mt-2">Veuillez patienter...</p>
      </div>
    );
  }

  // Helpers for queue and duplicate checks
  const hasConfirmedBooking = (booking: Booking) => {
    return bookings.some((b) => 
      b.status === "confirmed" && 
      b.date === booking.date && 
      (b.month === undefined ? 4 : b.month) === (booking.month === undefined ? 4 : booking.month) && 
      (b.year === undefined ? 2026 : b.year) === (booking.year === undefined ? 2026 : booking.year) && 
      b.slot === booking.slot
    );
  };

  const isTakenByRamadan = (date: number, month: number, year: number, slot: Booking["slot"]) =>
    availability.some((item) =>
      item.takenByRamadan && item.date === date && item.month === month && item.year === year && item.slot === slot
    );

  const getConfirmedBookingForSlot = (
    date: number,
    month: number,
    year: number,
    slot: Booking["slot"]
  ) => {
    return bookings.find((booking) =>
      booking.status === "confirmed" &&
      booking.date === date &&
      (booking.month === undefined ? 4 : booking.month) === month &&
      (booking.year === undefined ? 2026 : booking.year) === year &&
      booking.slot === slot
    );
  };

  const getWaitingListForBooking = (confirmedBooking: Booking) => {
    return bookings
      .filter((booking) =>
        booking.status === "pending" &&
        booking.date === confirmedBooking.date &&
        (booking.month === undefined ? 4 : booking.month) === (confirmedBooking.month === undefined ? 4 : confirmedBooking.month) &&
        (booking.year === undefined ? 2026 : booking.year) === (confirmedBooking.year === undefined ? 2026 : confirmedBooking.year) &&
        booking.slot === confirmedBooking.slot
      )
      .sort((a, b) => a.id - b.id);
  };

  const pendingBookings = bookings
    .filter((b) => b.status === "pending")
    .sort((a, b) => {
      const yearA = a.year !== undefined ? a.year : 2026;
      const yearB = b.year !== undefined ? b.year : 2026;
      const monthA = a.month !== undefined ? a.month : 4;
      const monthB = b.month !== undefined ? b.month : 4;
      
      if (yearA !== yearB) return yearA - yearB;
      if (monthA !== monthB) return monthA - monthB;
      if (a.date !== b.date) return a.date - b.date;
      if (a.slot !== b.slot) return a.slot === "matinee" ? -1 : 1;
      return a.id - b.id; // oldest booking first
    });

  const confirmedBookings = bookings
    .filter((b) => b.status === "confirmed")
    .sort((a, b) => {
      const yearA = a.year !== undefined ? a.year : 2026;
      const yearB = b.year !== undefined ? b.year : 2026;
      const monthA = a.month !== undefined ? a.month : 4;
      const monthB = b.month !== undefined ? b.month : 4;
      
      if (yearA !== yearB) return yearA - yearB;
      if (monthA !== monthB) return monthA - monthB;
      if (a.date !== b.date) return a.date - b.date;
      return a.slot === "matinee" ? -1 : 1;
    });

  const rejectedBookings = bookings.filter((b) => b.status === "rejected" || b.status === "cancelled");

  const groupedPendingBookings: GroupedPendingBookings[] = [];

  pendingBookings.forEach((booking) => {
    const bookingMonth = booking.month !== undefined ? booking.month : 4;
    const bookingYear = booking.year !== undefined ? booking.year : 2026;
    
    let group = groupedPendingBookings.find(
      (g) =>
        g.date === booking.date &&
        g.month === bookingMonth &&
        g.year === bookingYear &&
        g.slot === booking.slot
    );

    if (!group) {
      group = {
        date: booking.date,
        month: bookingMonth,
        year: bookingYear,
        slot: booking.slot,
        bookings: [],
      };
      groupedPendingBookings.push(group);
    }
    
    group.bookings.push(booking);
  });

  groupedPendingBookings.sort((a, b) => {
    if (a.year !== b.year) return a.year - b.year;
    if (a.month !== b.month) return a.month - b.month;
    if (a.date !== b.date) return a.date - b.date;
    return a.slot === "matinee" ? -1 : 1;
  });

  const pendingCount = bookings.filter((b) => b.status === "pending").length;
  const confirmedCount = bookings.filter((b) => b.status === "confirmed").length;

  const ramadanPendingCount = ramadan.data?.requests.filter((request) => request.status === "pending").length ?? 0;

  const changeView = (view: AdminView) => {
    if (view === activeView) return;
    requestProtectedLeave(() => setActiveView(view));
  };
  const goPublic = () => requestProtectedLeave(() => router.push("/"));

  const today = new Date();
  const options: Intl.DateTimeFormatOptions = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
  const formattedDate = today.toLocaleDateString('fr-FR', options);
  return (
    <div className="flex h-dvh overflow-hidden bg-[#F4F5F7] font-sans text-slate-800">
      <AdminSidebar
        activeView={activeView}
        ramadanPendingCount={ramadanPendingCount}
        onViewChange={changeView}
        onGoPublic={goPublic}
        onLogout={() => requestProtectedLeave(handleLogout)}
      />

      {/* MAIN CONTENT AREA */}
      <div className="flex min-w-0 flex-1 flex-col h-dvh overflow-hidden relative">
        
        <AdminHeader
          activeView={activeView}
          formattedDate={formattedDate}
          pendingCount={pendingCount + ramadanPendingCount}
          onOpenPending={() => {
            changeView(pendingCount === 0 && ramadanPendingCount > 0 ? "ramadan" : "dashboard");
            setActiveTab("pending");
          }}
          onLogout={() => requestProtectedLeave(handleLogout)}
          hasUnsavedSettings={hasUnsavedSettings}
        />

        {sessionExpired && (
          <div role="alert" className="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
            <span>Votre session a expiré. Reconnectez-vous dans un nouvel onglet : votre saisie en cours est conservée ici.</span>
            <a href="/admin" target="_blank" className="rounded-lg bg-amber-900 px-4 py-2 text-xs font-bold text-white">Se reconnecter</a>
          </div>
        )}

        {/* SCROLLABLE CONTENT */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-10 space-y-8 custom-scrollbar relative z-0">
          
          {activeView === "dashboard" && (
            <DashboardReservations
              activeTab={activeTab}
              onTabChange={setActiveTab}
              pendingCount={pendingCount}
              confirmedCount={confirmedCount}
              groupedPendingBookings={groupedPendingBookings}
              confirmedBookings={confirmedBookings}
              rejectedBookings={rejectedBookings}
              hasConfirmedBooking={hasConfirmedBooking}
              isTakenByRamadan={isTakenByRamadan}
              getConfirmedBookingForSlot={getConfirmedBookingForSlot}
              getWaitingListForBooking={getWaitingListForBooking}
              getExtraLabel={getExtraLabel}
              getExtraIcon={getExtraIcon}
              onOpenEdit={openEditModal}
              onReject={handleReject}
              onRestore={handleRestore}
              onDelete={handleDelete}
              onDownloadPdf={downloadPdfInvoice}
              onOpenContract={setContractBooking}
              generatingPdfId={generatingPdfId}
            />
          )}

          {activeView === "ramadan" && (
            <div className={ramadanStyles.root}>
              <RamadanAdminPanel
                admin={ramadan}
                actions={<a className={ramadanStyles.tab} href="/ramadan-2027" target="_blank">Voir le formulaire public</a>}
              />
            </div>
          )}

      {activeView === "settings" && (
        <SettingsPanel
          settings={settings}
          setSettings={setSettings}
          settingsLoading={settingsLoading}
          savingSettings={savingSettings}
          activeSettingsSection={activeSettingsSection}
          setActiveSettingsSection={setActiveSettingsSection}
          activePackId={activePackId}
          setActivePackId={setActivePackId}
          onSave={handleSaveSettings}
          onSettingsPersisted={handleSettingsPersisted}
        />
      )}

          <div className="h-8"></div> {/* Bottom padding */}
        </main>

        <AdminMobileNav
          activeView={activeView}
          ramadanPendingCount={ramadanPendingCount}
          onViewChange={changeView}
          onGoPublic={goPublic}
        />
      </div>

      {editingBooking && (
        <EditBookingModal
          key={`${editingBooking.id}-${editTargetStatus || editingBooking.status}`}
          booking={editingBooking}
          targetStatus={editTargetStatus}
          onClose={() => {
            setEditingBooking(null);
            setEditTargetStatus(undefined);
          }}
          onSave={handleSaveEdit}
          getExtraLabel={getExtraLabel}
          availableExtras={settings?.extras}
          packTitles={settings?.packs.map((pack) => pack.title)}
        />
      )}

      {contractBooking && (
        <ContractModal
          key={contractBooking.id}
          booking={contractBooking}
          ownerPhone={settings?.about.phone}
          onClose={() => setContractBooking(null)}
        />
      )}

      <UnsavedSettingsDialog
        open={Boolean(pendingLeaveAction)}
        saving={savingSettings}
        onClose={() => setPendingLeaveAction(null)}
        onSaveThenLeave={handleSaveThenLeave}
      />

    </div>
  );
}

function UnsavedSettingsDialog({
  open,
  saving,
  onClose,
  onSaveThenLeave,
}: {
  open: boolean;
  saving: boolean;
  onClose: () => void;
  onSaveThenLeave: () => void | Promise<void>;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/60 px-4 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-lg rounded-3xl border border-amber-100 bg-white shadow-2xl animate-in zoom-in-95 duration-200">
        <div className="border-b border-slate-100 p-6">
          <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-amber-600">Modifications non sauvegardées</p>
          <h3 className="mt-2 text-xl font-serif font-bold text-slate-950">Sauvegarder avant de continuer</h3>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            Vous avez modifié les paramètres de la salle. Sauvegardez d&apos;abord pour passer à une autre partie.
          </p>
        </div>

        <div className="mx-6 mt-5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-800">
          Cette protection apparaît uniquement lorsqu’il y a des changements non enregistrés.
        </div>

        <div className="flex flex-col-reverse gap-3 p-6 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-xl border border-slate-200 bg-white px-5 py-3 text-xs font-bold uppercase tracking-wider text-slate-600 shadow-sm transition-colors hover:bg-slate-50 disabled:opacity-60"
          >
            Rester ici
          </button>
          <button
            type="button"
            onClick={onSaveThenLeave}
            disabled={saving}
            className="rounded-xl border border-[#b2936a] bg-[#C5A880] px-5 py-3 text-xs font-bold uppercase tracking-wider text-white shadow-md transition-colors hover:bg-[#b2936a] disabled:opacity-60"
          >
            {saving ? "Sauvegarde..." : "Sauvegarder et quitter"}
          </button>
        </div>
      </div>
    </div>
  );
}
