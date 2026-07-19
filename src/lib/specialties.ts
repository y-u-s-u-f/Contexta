// Single source of truth for clinical specialties. `value` is the exact canonical
// string the server expects; `label` is the friendlier display name used in the UI.
// "General" is the default (no specialty scoping on the server).
export interface Specialty {
  value: string
  label: string
}

export const SPECIALTIES: Specialty[] = [
  { value: 'General', label: 'General practice' },
  { value: 'Cardiology', label: 'Cardiology' },
  { value: 'Pulmonology', label: 'Pulmonology' },
  { value: 'Gastroenterology', label: 'Gastroenterology' },
  { value: 'Endocrinology', label: 'Endocrinology' },
  { value: 'Neurology', label: 'Neurology' },
  { value: 'Psychiatry', label: 'Psychiatry' },
  { value: 'Nephrology', label: 'Nephrology' },
  { value: 'Musculoskeletal', label: 'Rheumatology / Orthopedics' },
  { value: 'Dermatology', label: 'Dermatology' },
  { value: 'Infectious disease', label: 'Infectious disease' },
  { value: 'Oncology', label: 'Oncology' },
  { value: 'Obstetrics & gynecology', label: 'Obstetrics & gynecology' },
  { value: 'Hematology', label: 'Hematology' },
]

export const DEFAULT_SPECIALTY = 'General'

export const labelForSpecialty = (value: string): string =>
  SPECIALTIES.find((s) => s.value === value)?.label ?? value
