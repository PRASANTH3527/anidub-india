export interface EditableStreamingPartner {
  rowId: string;
  name: string;
  url: string;
  languages: string[];
  label?: string;
  status?: '' | 'Upcoming' | 'Airing' | 'Completed' | 'Partial';
  broadcastDay?: string;
  broadcastTime?: string;
  note?: string;
  seasonLabel?: string;
  airingStartDate?: string;
  startEpisode?: string;
  currentEpisode?: string;
  episodeOffset?: string;
  episodesPerAir?: string;
}

let partnerRowSequence = 0;

export function createStreamingPartnerRowId(): string {
  partnerRowSequence += 1;
  return `partner_row_${partnerRowSequence}_${Date.now().toString(36)}`;
}

export function createEmptyStreamingPartnerRow(
  name = 'Crunchyroll'
): EditableStreamingPartner {
  return {
    rowId: createStreamingPartnerRowId(),
    name,
    url: '',
    languages: [],
    label: '',
    status: '',
    broadcastDay: '',
    broadcastTime: '',
    note: '',
    seasonLabel: '',
    airingStartDate: '',
    startEpisode: '',
    currentEpisode: '',
    episodeOffset: '',
    episodesPerAir: '',
  };
}

/**
 * Appends a new platform entry row with a fresh stable client-side `rowId`.
 * Never merges or drops duplicate platform names while editing.
 * When transitioning from 1 -> 2 platforms, copies global selected languages onto row 0
 * if provided so row 0 keeps its previously configured dub languages.
 */
export function appendStreamingPartnerRow(
  prev: EditableStreamingPartner[],
  globalSelectedLangs: string[] = []
): EditableStreamingPartner[] {
  const updated = prev.map((partner, idx) => {
    if (prev.length === 1 && idx === 0 && globalSelectedLangs.length > 0) {
      return { ...partner, languages: [...globalSelectedLangs] };
    }
    return partner;
  });
  return [...updated, createEmptyStreamingPartnerRow()];
}

/**
 * Toggles a single language on the target streaming partner row without
 * mutating, merging, or reordering any other row (including duplicate platform names).
 */
export function toggleStreamingPartnerLanguage(
  prev: EditableStreamingPartner[],
  partnerIndex: number,
  lang: string
): EditableStreamingPartner[] {
  return prev.map((partner, idx) => {
    if (idx !== partnerIndex) return partner;
    const currentLangs = Array.isArray(partner.languages) ? partner.languages : [];
    const nextLangs = currentLangs.includes(lang)
      ? currentLangs.filter((l) => l !== lang)
      : [...currentLangs, lang];
    return { ...partner, languages: nextLangs };
  });
}

/**
 * Removes the client-only `rowId` before serializing streaming partner payloads for D1.
 */
export function stripPartnerRowIdForSave(
  partner: EditableStreamingPartner
): Omit<EditableStreamingPartner, 'rowId'> {
  const { rowId: _rowId, ...rest } = partner;
  return rest;
}
