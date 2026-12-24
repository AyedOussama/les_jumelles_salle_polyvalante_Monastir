"use client";

import Link from "next/link";
import { ChevronRight, MoonStar } from "lucide-react";
import { isRamadanSeasonOver } from "@/lib/ramadan";
import { useIsClient } from "@/lib/useIsClient";

/** Sits right above the virtual tour button and disappears by itself once Ramadan is over. */
export default function RamadanButton() {
  const isClient = useIsClient();
  if (isClient && isRamadanSeasonOver()) return null;

  return (
    <Link
      href="/ramadan-2027"
      className="virtual-tour-surface group mb-2.5 flex h-[54px] w-full items-center gap-3 overflow-hidden rounded-[18px] border border-[#C5A880]/70 bg-[linear-gradient(135deg,#fffdf9_0%,#f8f0ed_55%,#e9f3f8_100%)] px-3 text-[#174b78] shadow-[0_14px_40px_rgba(15,23,42,0.22)] outline-none transition-[transform,box-shadow,border-color] duration-300 hover:-translate-y-0.5 hover:border-[#C5A880] hover:shadow-[0_18px_46px_rgba(15,23,42,0.28)] focus-visible:ring-2 focus-visible:ring-[#174b78] focus-visible:ring-offset-2 active:scale-[0.99] md:mb-3 md:h-[68px] md:gap-4 md:rounded-[20px] md:px-4"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#174b78] text-[#f3dfc1] md:size-11">
        <MoonStar className="size-5 md:size-6" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span lang="ar" dir="rtl" className="block whitespace-nowrap text-right text-[14px] font-bold leading-tight md:text-[17px] [font-family:Tahoma,Arial,sans-serif]">
          حجز رمضان 2027
        </span>
        <span className="mt-0.5 block whitespace-nowrap text-[13px] font-bold leading-tight text-[#9a5870] md:text-[15px]">
          Réservation Ramadan 2027
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-[#174b78]/60 transition-transform duration-300 group-hover:translate-x-0.5" aria-hidden="true" />
    </Link>
  );
}
