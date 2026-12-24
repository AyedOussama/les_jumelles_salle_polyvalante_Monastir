import type { BookingExtras } from "@/app/actions/booking";

type ExtraSettings = Record<string, { label: string }>;

const LEGACY_SELECTED_OPTIONS_MARKER = "Options sélectionnées:";

export function splitBookingSpecialNeeds(value?: string) {
  const rawValue = (value || "").trim();
  const markerIndex = rawValue.lastIndexOf(LEGACY_SELECTED_OPTIONS_MARKER);

  if (markerIndex === -1) {
    return {
      clientNotes: rawValue,
      optionLabels: [] as string[],
    };
  }

  const clientNotes = rawValue
    .slice(0, markerIndex)
    .replace(/\s*\|\s*$/, "")
    .trim();
  const optionLabels = rawValue
    .slice(markerIndex + LEGACY_SELECTED_OPTIONS_MARKER.length)
    .split(",")
    .map((label) => label.trim())
    .filter(Boolean);

  return { clientNotes, optionLabels };
}

export function normalizeOptionLabel(label: string) {
  return label
    .trim()
    .toLocaleLowerCase("fr-FR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

export function getExtraKeysForOptionLabels(
  optionLabels: string[],
  availableExtras?: ExtraSettings,
) {
  const entries = Object.entries(availableExtras || {});
  const keyByLabel = new Map(
    entries.map(([key, extra]) => [normalizeOptionLabel(extra.label), key]),
  );

  return Array.from(
    new Set(
      optionLabels
        .map((label) => keyByLabel.get(normalizeOptionLabel(label)))
        .filter((key): key is string => Boolean(key)),
    ),
  );
}

export function hydrateExtrasFromOptionLabels(
  extras: BookingExtras | undefined,
  availableExtras: ExtraSettings | undefined,
  optionLabels: string[],
) {
  const hydratedExtras: BookingExtras = { ...(extras || {}) };
  const matchedKeys = getExtraKeysForOptionLabels(optionLabels, availableExtras);

  matchedKeys.forEach((key) => {
    hydratedExtras[key] = true;
  });

  if (hydratedExtras.autres && matchedKeys.length > 0 && !matchedKeys.includes("autres")) {
    hydratedExtras.autres = false;
  }

  return hydratedExtras;
}

const DEFAULT_EXTRA_LABELS: Record<string, string> = {
  decoration: "Décoration",
  sonorisation: "Sonorisation",
  climatisation: "Climatisation",
  traiteur: "Traiteur",
  autres: "Demande spécifique",
};

/** Label of an option, including one deleted from the settings after being booked. */
export function getExtraDisplayLabel(key: string, availableExtras?: ExtraSettings | null) {
  return availableExtras?.[key]?.label || DEFAULT_EXTRA_LABELS[key] || "Option retirée du catalogue";
}

const STANDARD_EVENT_TYPES = [
  "Mariage",
  "Fiançailles",
  "Outia",
  "Henna Sghira",
  "Henna Kbira",
  "T'hour",
  "Cocktail / réception",
  "Fête École / Garderie",
  "Spectacle / Gala",
  "Réunion / Séminaire / Conférence",
  "Événement associatif (forum.. )",
  "Autre événement",
];

/** The current value always comes first, so that opening a booking never changes its event. */
export function getEventTypeOptions(currentEventType: string, packTitles: string[] = []) {
  return Array.from(new Set([currentEventType, ...packTitles, ...STANDARD_EVENT_TYPES])).filter(Boolean);
}
