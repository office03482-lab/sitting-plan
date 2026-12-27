import type { Student } from '@types';

const text = (value: unknown) => (value == null ? '' : String(value).trim());

/** A real phone number has at least 7 digits (imports sometimes hold "0"). */
export const realPhone = (value: unknown) => {
  const raw = text(value);
  return raw.replace(/\D/g, '').replace(/^0+/, '').length >= 7 ? raw : '';
};

/** Best number to reach a student: their own, else father's, mother's or guardian's. */
export const contactNumber = (student: Pick<Student, 'phone' | 'details'>): { number: string; whose: string } | null => {
  const candidates: Array<[unknown, string]> = [
    [student.phone, 'Student'],
    [student.details?.father_mobile, 'Father'],
    [student.details?.mother_mobile, 'Mother'],
    [student.details?.guardian_phone, 'Guardian'],
  ];
  for (const [value, whose] of candidates) {
    const number = realPhone(value);
    if (number) return { number, whose };
  }
  return null;
};
