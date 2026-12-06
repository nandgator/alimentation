/**
 * What a new kitchen can start from. A starter is plain data: the services a kitchen serves, and nothing more. It is
 * applied with the same calls a person would make by hand (rename the first service, add services), so the
 * server and the engine know nothing of any one kitchen's food.
 */

export interface StarterService {
  name: string;
}

export interface Starter {
  id: "home" | "mess" | "full" | "blank";
  title: string;
  about: string;
  services: StarterService[];
}

export const STARTERS: readonly Starter[] = [
  {
    id: "home",
    title: "Only lunch",
    about: "Like a home kitchen or a tiffin service.",
    services: [{ name: "Lunch" }],
  },
  {
    id: "mess",
    title: "Breakfast and dinner",
    about: "Like a hostel or a paying-guest house.",
    services: [{ name: "Breakfast" }, { name: "Dinner" }],
  },
  {
    id: "full",
    title: "Breakfast, lunch and dinner",
    about: "Like a mess or a canteen.",
    services: [{ name: "Breakfast" }, { name: "Lunch" }, { name: "Dinner" }],
  },
  {
    id: "blank",
    title: "I'll set it up later",
    about: "Nothing yet. You name your meal times under Setup.",
    services: [],
  },
];

/** The ordinary calls that set a starter up, as the page makes them. */
export interface StarterApi {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  patch(path: string, body: unknown): Promise<unknown>;
}

interface Kitchen {
  today: string;
  policy: { workingDays: number[] };
  /** The services the kitchen has. A kitchen made through the API starts with none. */
  services: { id: string }[];
}

/**
 * Sets a kitchen up from a starter, through `base` (`/api/w/<slug>`): its services are added; if the kitchen already
 * has one, the first of them renames it instead of adding a second. No items and no menu are made: a menu made at
 * once would be fixed from the first of the month, and what a kitchen serves is the person's to say. A blank
 * starter makes no call at all.
 */
export async function applyStarter(api: StarterApi, base: string, starter: Starter): Promise<void> {
  const [first, ...more] = starter.services;
  if (!first) return;
  const boot = await api.get<Kitchen>(`${base}/bootstrap`);
  const existing = boot.services[0]?.id;
  if (existing) await api.patch(`${base}/services/${existing}`, { name: first.name });
  else await api.post(`${base}/services`, { name: first.name });
  for (const sv of more) await api.post(`${base}/services`, { name: sv.name });
}
