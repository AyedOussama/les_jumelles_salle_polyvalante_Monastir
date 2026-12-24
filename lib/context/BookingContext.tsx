"use client";

import React, { createContext, useCallback, useContext, useState, useEffect } from "react";
import { 
  getPublicAvailabilityAction,
  getBookingsAction, 
  createBookingAction, 
  rejectBookingAction, 
  cancelBookingAction,
  deleteBookingAction,
  updateBookingAction,
  type BookingData,
  type BookingExtras,
  type PublicBookingAvailability
} from "@/app/actions/booking";

export interface Booking {
  id: number;
  dossierNum: string;
  date: number; // Day number
  month?: number; // 0-indexed month (0 = Jan, 11 = Dec)
  year?: number; // Full year (e.g., 2026)
  slot: "matinee" | "soiree";
  status: "pending" | "confirmed" | "rejected" | "cancelled";
  name: string;
  phone: string;
  eventType: string;
  specialNeeds?: string;
  extras: BookingExtras;
  totalPrice?: number;
  advancePayment?: number;
  remainingAmount?: number;
  adminNotes?: string;
  createdAt?: string;
}

type BookingUpdateData = Partial<Omit<Booking, "id" | "dossierNum">>;

interface BookingContextType {
  bookings: Booking[];
  availability: PublicBookingAvailability[];
  isInitialized: boolean;
  isAdminInitialized: boolean;
  refreshAvailability: () => Promise<void>;
  loadAdminBookings: () => Promise<void>;
  addBooking: (bookingData: BookingData) => Promise<string>;
  rejectBooking: (id: number) => Promise<void>;
  cancelBooking: (id: number) => Promise<void>;
  deleteBooking: (id: number) => Promise<void>;
  updateBooking: (id: number, data: BookingUpdateData) => Promise<void>;
}

/** The administrator has to sign in again; nothing is wrong with the request itself. */
export class SessionExpiredError extends Error {}

function assertActionSucceeded<T extends { success: true }>(
  result: T | { success: false; error: string; sessionExpired: boolean },
): asserts result is T {
  if (result.success) return;
  throw result.sessionExpired ? new SessionExpiredError(result.error) : new Error(result.error);
}

const BookingContext = createContext<BookingContextType | undefined>(undefined);
const SERVER_ACTION_RELOAD_KEY = "les-jumelles:server-action-reload-at";
const SERVER_ACTION_RELOAD_COOLDOWN_MS = 30_000;

function getErrorText(error: unknown) {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "";
}

function isMissingServerActionError(error: unknown) {
  const message = getErrorText(error);
  return [
    "Failed to find Server Action",
    "UnrecognizedActionError",
    "was not found on the server",
    "failed-to-find-server-action",
  ].some((pattern) => message.includes(pattern));
}

function reloadForFreshDeployment(error: unknown) {
  if (!isMissingServerActionError(error) || typeof window === "undefined") {
    return false;
  }

  const lastReloadAt = Number(window.sessionStorage.getItem(SERVER_ACTION_RELOAD_KEY) || 0);
  const shouldReload = Date.now() - lastReloadAt > SERVER_ACTION_RELOAD_COOLDOWN_MS;

  if (shouldReload) {
    window.sessionStorage.setItem(SERVER_ACTION_RELOAD_KEY, String(Date.now()));
    window.alert("Le site vient d'être mis à jour. La page va se recharger, puis vous pourrez refaire l'action.");
    window.location.reload();
    return true;
  }

  return false;
}

function waitForReload() {
  return new Promise<never>(() => {});
}

export function BookingProvider({ children }: { children: React.ReactNode }) {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [availability, setAvailability] = useState<PublicBookingAvailability[]>([]);
  const [isInitialized, setIsInitialized] = useState(false);
  const [isAdminInitialized, setIsAdminInitialized] = useState(false);

  const refreshAvailability = useCallback(async () => {
    try {
      const publicAvailability = await getPublicAvailabilityAction();
      setAvailability(publicAvailability);
    } catch (error) {
      if (reloadForFreshDeployment(error)) {
        await waitForReload();
      }
      throw error;
    }
  }, []);

  const loadAdminBookings = useCallback(async () => {
    try {
      const result = await getBookingsAction();
      assertActionSucceeded(result);
      setBookings(result.bookings);
      setIsAdminInitialized(true);
    } catch (error) {
      if (reloadForFreshDeployment(error)) {
        await waitForReload();
      }
      throw error;
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    async function loadAvailability() {
      try {
        const publicAvailability = await getPublicAvailabilityAction();
        if (isMounted) {
          setAvailability(publicAvailability);
        }
      } catch (error) {
        if (reloadForFreshDeployment(error)) {
          await waitForReload();
        }
        console.error("Failed to load public availability:", error);
      } finally {
        if (isMounted) {
          setIsInitialized(true);
        }
      }
    }

    loadAvailability();

    const pollInterval = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void loadAvailability();
    }, 60000);

    return () => {
      isMounted = false;
      clearInterval(pollInterval);
    };
  }, []);

  const addBooking = async (bookingData: BookingData) => {
    try {
      const result = await createBookingAction(bookingData);
      assertActionSucceeded(result);
      return result.dossierNum;
    } catch (error) {
      if (reloadForFreshDeployment(error)) {
        await waitForReload();
      }
      console.error("Error adding booking:", error);
      throw error;
    } finally {
      // Also after a refusal: the slot may have been taken in the meantime.
      await refreshAvailability().catch((error) => {
        console.error("Failed to refresh availability after a booking:", error);
      });
    }
  };

  // The booking is already saved when the calendar is refreshed: a failure there is not an error of the action.
  const applyAdminChange = async (
    id: number,
    change: () => Promise<{ success: true; booking: Booking | null } | { success: false; error: string; sessionExpired: boolean }>,
  ) => {
    try {
      const result = await change();
      assertActionSucceeded(result);
      const { booking } = result;
      setBookings((prev) => (booking ? prev.map((b) => (b.id === id ? booking : b)) : prev.filter((b) => b.id !== id)));
    } catch (error) {
      if (reloadForFreshDeployment(error)) {
        await waitForReload();
      }
      console.error("Error updating booking:", error);
      throw error;
    }

    await refreshAvailability().catch((error) => {
      console.error("Failed to refresh availability after an update:", error);
    });
  };

  const rejectBooking = (id: number) => applyAdminChange(id, () => rejectBookingAction(id));
  const cancelBooking = (id: number) => applyAdminChange(id, () => cancelBookingAction(id));
  const deleteBooking = (id: number) => applyAdminChange(id, () => deleteBookingAction(id));
  const updateBooking = (id: number, data: BookingUpdateData) =>
    applyAdminChange(id, () => updateBookingAction(id, data));

  return (
    <BookingContext.Provider
      value={{
        bookings,
        availability,
        isInitialized,
        isAdminInitialized,
        refreshAvailability,
        loadAdminBookings,
        addBooking,
        rejectBooking,
        cancelBooking,
        deleteBooking,
        updateBooking,
      }}
    >
      {children}
    </BookingContext.Provider>
  );
}

export function useBookings() {
  const context = useContext(BookingContext);
  if (!context) {
    throw new Error("useBookings must be used within a BookingProvider");
  }
  return context;
}
