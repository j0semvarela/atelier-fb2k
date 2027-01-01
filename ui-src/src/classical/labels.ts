import { formatSampleRate } from '@/utils/format';
import type {
  ClassicalForm,
  ClassicalPerformerRole,
  ClassicalPeriod,
  ClassicalRecordingEntry,
  KnownClassicalPeriod,
} from './types';

export const CLASSICAL_PERIOD_ORDER: readonly KnownClassicalPeriod[] = [
  'medieval',
  'renaissance',
  'baroque',
  'classical',
  'romantic',
  '20th-century',
  'contemporary',
];

export const CLASSICAL_PERIOD_LABELS: Readonly<Record<ClassicalPeriod, string>> = {
  medieval: 'Medieval',
  renaissance: 'Renaissance',
  baroque: 'Baroque',
  classical: 'Classical',
  romantic: 'Romantic',
  '20th-century': '20th Century',
  contemporary: 'Contemporary',
  unknown: 'Other Period',
};

export const CLASSICAL_FORM_ORDER: readonly Exclude<ClassicalForm, 'other'>[] = [
  'symphony',
  'concerto',
  'sonata',
  'quartet',
  'chamber',
  'opera',
  'choral',
  'solo',
  'suite',
];

export const CLASSICAL_FORM_LABELS: Readonly<Record<ClassicalForm, string>> = {
  symphony: 'Symphony',
  concerto: 'Concerto',
  sonata: 'Sonata',
  quartet: 'Quartet',
  chamber: 'Chamber',
  opera: 'Opera',
  choral: 'Choral',
  solo: 'Solo',
  suite: 'Suite',
  other: 'Work',
};

export const CLASSICAL_PERFORMER_ROLE_LABELS: Readonly<Record<ClassicalPerformerRole, string>> = {
  conductor: 'Conductor',
  ensemble: 'Orchestra / Ensemble',
  soloist: 'Soloist',
};

export function formatPeriodLabel(period: ClassicalPeriod): string {
  return period === 'unknown' ? '' : CLASSICAL_PERIOD_LABELS[period];
}

export function formatFormLabel(form: ClassicalForm): string {
  return form === 'other' ? '' : CLASSICAL_FORM_LABELS[form];
}

export function pluralizeClassical(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function formatRecordingCredits(rec: ClassicalRecordingEntry): string {
  const parts: string[] = [];
  if (rec.conductors.length > 0) parts.push(rec.conductors.join(', '));
  if (rec.ensembles.length > 0) parts.push(rec.ensembles.join(', '));
  if (rec.soloists.length > 0) parts.push(rec.soloists.join(', '));
  return parts.join(' · ');
}

export function formatClassicalTechSpec(
  codecSummary: string,
  bitDepth: number | null,
  maxSampleRate: number,
): string {
  const parts: string[] = [];
  if (codecSummary) parts.push(codecSummary);
  const sr = formatSampleRate(maxSampleRate);
  if (bitDepth && sr) {
    parts.push(`${bitDepth}-bit / ${sr}`);
  } else if (sr) {
    parts.push(sr);
  }
  return parts.join(' · ');
}

export function formatClassicalResolution(bitDepth: number | null, maxSampleRate: number): string {
  const sr = formatSampleRate(maxSampleRate);
  if (bitDepth && sr) return `${bitDepth}-bit / ${sr}`;
  return sr;
}
