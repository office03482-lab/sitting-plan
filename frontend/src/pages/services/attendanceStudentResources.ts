import { apiService } from '@services/api';
import type { Batch, AttendanceStudent, AttendanceSubject } from '@types';
import {
  attendanceStudentListPageSize,
  buildAttendanceBatches,
  buildAttendanceBatchOptionNames,
  buildAttendanceClassOptionNames,
  toArray,
} from '../../modules/attendance/utils/commonUtils';
import { getManagedAttendanceCategory } from '../../modules/attendance/utils/batchUtils';
import { collectAllPages } from '../../modules/attendance/utils/paging';

export type AttendanceStudentResources = {
  managedBatches: Batch[];
  students: AttendanceStudent[];
  subjects: AttendanceSubject[];
};

export type AttendanceStudentResourceOptions = {
  managedBatchOptions: string[];
  managedClassOptions: string[];
};

function normalizeManagedBatches(
  batches: Batch[],
  students: AttendanceStudent[],
  schoolId: string | number,
): Batch[] {
  const normalizedBatches = toArray<Batch>(batches)
    .filter((item) => String(item.name || '').trim())
    .sort((left, right) =>
      String(left.name || '').localeCompare(String(right.name || ''), undefined, {
        sensitivity: 'base',
      }),
    );

  if (normalizedBatches.length) {
    return normalizedBatches;
  }

  return buildAttendanceBatches(students, schoolId);
}

export function buildAttendanceStudentResourceOptions(
  managedBatches: Batch[],
  students: AttendanceStudent[],
): AttendanceStudentResourceOptions {
  const managedBatchOptions = managedBatches
    .filter((item) => getManagedAttendanceCategory(item) === 'batch')
    .map((item) => String(item.name || '').trim())
    .filter(Boolean);

  return {
    managedBatchOptions: managedBatchOptions.length
      ? managedBatchOptions
      : buildAttendanceBatchOptionNames(students),
    managedClassOptions: buildAttendanceClassOptionNames(managedBatches, students),
  };
}

export async function fetchAttendanceStudentResources(
  schoolId: string | number,
  overviewSubjectOptions: AttendanceSubject[] = [],
): Promise<AttendanceStudentResources> {
  // The server returns at most 500 students per call; a school can have more (ASPIRE has ~1250).
  const studentRows = await collectAllPages<AttendanceStudent>(
    async (skip, limit) =>
      toArray<AttendanceStudent>(
        (await apiService.listIntegratedStudents({ school_id: schoolId, skip, limit })).data,
      ),
    attendanceStudentListPageSize,
  );
  const batchesRes = await apiService
    .listBatches(schoolId, true)
    .catch(() => ({ data: [] as Batch[] }));
  const subjectsRes =
    overviewSubjectOptions.length
      ? ({ data: overviewSubjectOptions } as { data: AttendanceSubject[] })
      : await apiService.listAttendanceSubjects(schoolId).catch(() => ({ data: [] as AttendanceSubject[] }));

  const students = studentRows;
  const managedBatches = normalizeManagedBatches(
    toArray<Batch>(batchesRes.data),
    students,
    schoolId,
  );

  return {
    students,
    managedBatches,
    subjects: toArray<AttendanceSubject>(subjectsRes.data),
  };
}

export async function fetchManagedAttendanceBatches(
  schoolId: string | number,
  students: AttendanceStudent[],
): Promise<Batch[]> {
  const response = await apiService.listBatches(schoolId, true);
  return normalizeManagedBatches(toArray<Batch>(response.data), students, schoolId);
}
