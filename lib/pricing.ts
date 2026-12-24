import type { SystemSettings } from "@/app/actions/settings";

type PriceSettings = Pick<SystemSettings, "packs" | "extras">;

const FALLBACK_PACK_PRICE = 2000;
const DEFAULT_PACK_PRICES: Record<string, number> = { Mariage: 3000, Fiançailles: 2000, Séminaire: 1500 };
const DEFAULT_EXTRA_PRICES: Record<string, number> = {
  decoration: 500,
  sonorisation: 400,
  climatisation: 250,
  traiteur: 1000,
  autres: 150,
};

/** "Autre" and "Autre: …" have no package price: they are quoted individually. */
export function isCustomEvent(eventType: string) {
  return /^autre\s*(:|$)/i.test(eventType.trim());
}

export function getPackPrice(eventType: string, settings: PriceSettings | null) {
  const exactPack = settings?.packs.find((pack) => pack.title === eventType);
  if (exactPack) return exactPack.basePrice;
  if (isCustomEvent(eventType)) return 0;
  if (!settings) return DEFAULT_PACK_PRICES[eventType] ?? FALLBACK_PACK_PRICE;

  const wanted = eventType.toLowerCase();
  const pack = settings.packs.find(({ title }) => {
    const candidate = title.toLowerCase();
    return candidate.includes(wanted) || wanted.includes(candidate);
  });
  return pack?.basePrice ?? FALLBACK_PACK_PRICE;
}

export function getExtraPrice(key: string, settings: PriceSettings | null) {
  return (settings ? settings.extras[key]?.price : DEFAULT_EXTRA_PRICES[key]) ?? 0;
}

/** Used by the booking form to show the estimate and by the server to store it. */
export function calculateBookingPrice(
  eventType: string,
  extras: Record<string, boolean>,
  settings: PriceSettings | null,
) {
  return Object.entries(extras).reduce(
    (total, [key, selected]) => total + (selected ? getExtraPrice(key, settings) : 0),
    getPackPrice(eventType, settings),
  );
}
