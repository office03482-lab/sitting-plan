import React, { useEffect, useRef, useState } from 'react';
import { apiService } from '@services/api';
import { useRefDataStore } from '@store/referenceData';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type { Batch, Student } from '@types';
import { contactNumber } from '@utils/studentContact';
import { Plus, Pencil, Trash2, AlertCircle, Search, X, ArrowUp, ArrowDown, ListOrdered, Layers, School, Users, CheckCircle2 } from 'lucide-react';

const detectStreamFromBatchName = (batchName: string): string => {
  const normalized = batchName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const medicalKeywords = ['med', 'medical', 'neet', 'pcb'];
  const nonMedicalKeywords = ['non medical', 'non med', 'nm', 'jee main', 'jee', 'adv', 'pcm'];
  const matchesKeyword = (keyword: string) => {
    const escapedKeyword = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return new RegExp(`(^|\\s)${escapedKeyword}(\\s|$)`, 'i').test(normalized);
  };

  if (nonMedicalKeywords.some(matchesKeyword)) {
    return 'Non Medical';
  }

  if (medicalKeywords.some(matchesKeyword)) {
    return 'Medical';
  }

  return '';
};

const normalizeBatchText = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const detectCourseFromBatchText = (value: string): string => {
  const normalized = normalizeBatchText(value);

  if (
    normalized.includes('ssb') ||
    normalized.includes('s s b') ||
    normalized.includes('sure selection') ||
    normalized.includes('sureselection')
  ) {
    return 'S.S.B';
  }
  if (normalized.includes('advance') || normalized.includes('adv')) return 'ADVANCE';
  if (normalized.includes('jee')) return 'JEE-MAIN';
  if (normalized.includes('neet')) return 'NEET';
  return 'General';
};

const parseBatchMeta = (batch: Pick<Batch, 'name' | 'syllabus'>) => {
  const syllabusText = (batch.syllabus || '').trim();
  const syllabusParts = syllabusText.split('|').map((part) => part.trim()).filter(Boolean);
  const normalized = normalizeBatchText(`${batch.name} ${syllabusText}`);

  const streamFromSyllabus = syllabusParts.find((part) => /medical|non medical/i.test(part)) || '';
  const courseFromSyllabusPart =
    syllabusParts.find((part) => /neet|jee|advance|adv|ssb|sure selection/i.test(part)) || '';

  const stream = streamFromSyllabus || detectStreamFromBatchName(batch.name);
  const course = courseFromSyllabusPart
    ? detectCourseFromBatchText(courseFromSyllabusPart)
    : detectCourseFromBatchText(normalized);

  let batchType = 'Regular';
  if (normalized.includes('dropper')) batchType = 'Dropper';
  else if (normalized.includes('11th') || normalized.includes('11')) batchType = '11th';
  else if (normalized.includes('12th') || normalized.includes('12')) batchType = '12th';

  return { stream: stream || '-', course, batchType };
};

const getBatchTypeRank = (batch: Pick<Batch, 'name' | 'syllabus'>) => {
  const batchType = parseBatchMeta(batch).batchType;
  if (batchType === '11th') return 0;
  if (batchType === '12th') return 1;
  if (batchType === 'Dropper') return 2;
  return 3;
};

const getEffectiveStream = (batch: Pick<Batch, 'name' | 'syllabus'>): string =>
  parseBatchMeta(batch).stream;

const getCourseFromBatch = (batch: Pick<Batch, 'name' | 'syllabus'>): string => {
  return parseBatchMeta(batch).course;
};

const naturalNameCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

const getClassSortKey = (value: string) => {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, ' ');
  const compact = normalized.replace(/[^a-z0-9]/g, '');
  const aliasMap: Record<string, number> = {
    prenursery: -3,
    preprimary: -3,
    prenur: -3,
    nursery: -2,
    lkg: -1,
    ukg: 0,
    kg: 0,
  };
  const wordNumberMap: Record<string, number> = {
    one: 1,
    first: 1,
    two: 2,
    second: 2,
    three: 3,
    third: 3,
    four: 4,
    fourth: 4,
    five: 5,
    fifth: 5,
    six: 6,
    sixth: 6,
    seven: 7,
    seventh: 7,
    eight: 8,
    eighth: 8,
    nine: 9,
    ninth: 9,
    ten: 10,
    tenth: 10,
    eleven: 11,
    eleventh: 11,
    twelve: 12,
    twelfth: 12,
  };
  const romanMap: Record<string, number> = {
    i: 1,
    ii: 2,
    iii: 3,
    iv: 4,
    v: 5,
    vi: 6,
    vii: 7,
    viii: 8,
    ix: 9,
    x: 10,
    xi: 11,
    xii: 12,
  };

  if (compact in aliasMap) {
    return { rank: aliasMap[compact], section: '', label: normalized };
  }

  for (const [alias, rank] of Object.entries(aliasMap)) {
    if (compact.includes(alias)) {
      return { rank, section: '', label: normalized };
    }
  }

  const numericMatch = normalized.match(/\b(\d{1,2})(st|nd|rd|th)?\b/);
  if (numericMatch) {
    const rank = Number(numericMatch[1]);
    const section = normalized.replace(numericMatch[0], '').trim();
    return { rank, section, label: normalized };
  }

  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  for (const token of tokens) {
    if (token in wordNumberMap) {
      const section = normalized.replace(token, '').trim();
      return { rank: wordNumberMap[token], section, label: normalized };
    }
    if (token in romanMap) {
      const section = normalized.replace(token, '').trim();
      return { rank: romanMap[token], section, label: normalized };
    }
  }

  return { rank: Number.POSITIVE_INFINITY, section: '', label: normalized };
};

type BatchCourse = '' | 'NEET' | 'JEE-MAIN' | 'ADVANCE' | 'S.S.B' | 'General';
type BatchProgram = '' | 'Medical' | 'Non Medical';
type BatchTypeValue = '' | 'Dropper' | '11th' | '12th' | 'Regular';

const buildBatchNameFromMeta = (course: BatchCourse, program: BatchProgram, batchType: BatchTypeValue) => {
  const parts = [batchType, program, course].filter(Boolean);
  return parts.join(' ').trim();
};

const buildBatchSyllabusFromMeta = (course: BatchCourse, program: BatchProgram, batchType: BatchTypeValue) => {
  const parts = [program, course, batchType].filter(Boolean);
  return parts.join(' | ').trim();
};

const toBatchFormState = (batch?: Pick<Batch, 'name' | 'syllabus' | 'is_active'>) => {
  const meta = batch ? parseBatchMeta(batch) : { course: '', stream: '', batchType: '' };
  return {
    name: batch?.name || '',
    syllabus: batch?.syllabus || '',
    course: (meta.course === 'General' ? '' : meta.course) as BatchCourse,
    program: (meta.stream === '-' ? '' : meta.stream) as BatchProgram,
    batchType: (meta.batchType === 'Regular' ? '' : meta.batchType) as BatchTypeValue,
    is_active: batch?.is_active ?? true,
  };
};

type BatchFormState = ReturnType<typeof toBatchFormState>;

const normalizeStudent = (student: any): Student => ({
  ...student,
  id: student?.id ?? '',
  name: String(student?.name ?? '').trim(),
  roll_number: String(student?.roll_number ?? student?.rollNo ?? student?.roll_no ?? '').trim(),
  father_name: String(student?.father_name ?? student?.fatherName ?? '').trim() || undefined,
  batch: String(student?.batch ?? '').trim(),
  class_name: String(student?.class_name ?? student?.className ?? '').trim() || undefined,
  section: String(student?.section ?? '').trim() || undefined,
  phone: String(student?.phone ?? '').trim() || undefined,
  email: String(student?.email ?? '').trim() || undefined,
  is_active: Boolean(student?.is_active ?? student?.isActive ?? true),
});

const sameNormalizedName = (left: string, right: string) =>
  left.trim().toLowerCase() === right.trim().toLowerCase();

const studentMatchesClassRecord = (student: Student, className: string) => {
  const normalizedClassName = String(className || '').trim();
  if (!normalizedClassName) return false;

  const studentClassName = String(student.class_name || '').trim();
  if (studentClassName && sameNormalizedName(studentClassName, normalizedClassName)) {
    return true;
  }

  const studentBatchName = String(student.batch || '').trim();
  return Boolean(studentBatchName) && sameNormalizedName(studentBatchName, normalizedClassName);
};

const countStudentsForBatchRecords = (students: Student[], batchRecords: Batch[]) => {
  const batchNames = new Set(
    batchRecords
      .map((item) => String(item.name || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (!batchNames.size) return 0;

  return students.filter((student) => batchNames.has(String(student.batch || '').trim().toLowerCase())).length;
};

const countStudentsForClassRecords = (students: Student[], classRecords: Batch[]) => {
  const classNames = classRecords
    .map((item) => String(item.name || '').trim())
    .filter(Boolean);
  if (!classNames.length) return 0;

  return students.filter((student) => classNames.some((className) => studentMatchesClassRecord(student, className))).length;
};

const BatchManagement: React.FC = () => {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [categoryTotals, setCategoryTotals] = useState({
    batch: 0,
    class: 0,
    batchStudents: 0,
    classStudents: 0,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState<Batch | null>(null);
  const [formData, setFormData] = useState(() => toBatchFormState());
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [streamManuallyChanged, setStreamManuallyChanged] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedBatchFilter, setSelectedBatchFilter] = useState<'all' | string>('all');
  const [selectedCourseFilter, setSelectedCourseFilter] = useState<'all' | string>('all');
  const [selectedProgramFilter, setSelectedProgramFilter] = useState<'all' | string>('all');
  const [selectedBatchTypeFilter, setSelectedBatchTypeFilter] = useState<'all' | string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [showStudentsModal, setShowStudentsModal] = useState(false);
  const [studentOverlayBatch, setStudentOverlayBatch] = useState<Batch | null>(null);
  const [batchStudents, setBatchStudents] = useState<Student[]>([]);
  const [studentOverlaySearch, setStudentOverlaySearch] = useState('');
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentsError, setStudentsError] = useState<string | null>(null);
  const [reorderLoading, setReorderLoading] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<'batch' | 'class'>('batch');
  const formDataRef = useRef<BatchFormState>(toBatchFormState());
  const streamManuallyChangedRef = useRef(false);

  const effectiveSchoolId = useEffectiveSchoolId();
  const isClassView = selectedCategory === 'class';
  const itemWord = isClassView ? 'class' : 'batch';
  const itemWordPlural = isClassView ? 'classes' : 'batches';
  const primaryTotal = isClassView ? categoryTotals.class : categoryTotals.batch;
  const primaryStudentTotal = isClassView ? categoryTotals.classStudents : categoryTotals.batchStudents;
  const secondaryTotal = isClassView ? categoryTotals.batch : categoryTotals.class;
  const secondaryLabel = isClassView ? 'Batches' : 'Classes';

  useEffect(() => {
    loadBatches();
  }, [selectedCategory]);

  const showNotice = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((current) => (current === text ? null : current)), 3500);
  };

  /** After a change: drop the cached lists (other pages use them too) and read fresh ones. */
  const refreshAfterChange = async () => {
    useRefDataStore.getState().invalidateBatches(effectiveSchoolId);
    await loadBatches(true);
  };

  const loadBatches = async (force = false) => {
    try {
      setLoading(true);
      const { getBatches, getStudents } = useRefDataStore.getState();
      const [selectedItems, otherItems, rawStudents] = await Promise.all([
        getBatches(effectiveSchoolId, selectedCategory, force),
        getBatches(effectiveSchoolId, selectedCategory === 'batch' ? 'class' : 'batch', force),
        getStudents(effectiveSchoolId),
      ]);
      const students = Array.isArray(rawStudents)
        ? rawStudents
            .map(normalizeStudent)
            .filter((student) => String(student.id || '').trim() && (student.name || student.roll_number))
        : [];
      const batchRecords = selectedCategory === 'batch' ? selectedItems : otherItems;
      const classRecords = selectedCategory === 'class' ? selectedItems : otherItems;
      const matchedBatchStudents = countStudentsForBatchRecords(students, batchRecords);
      const matchedClassStudents = countStudentsForClassRecords(students, classRecords);
      const batchStudentsFromApi = batchRecords.reduce((sum, item) => sum + Number(item.student_count || 0), 0);
      const classStudentsFromApi = classRecords.reduce((sum, item) => sum + Number(item.student_count || 0), 0);
      const batchStudents = Math.max(matchedBatchStudents, batchStudentsFromApi);
      const classStudents = Math.max(matchedClassStudents, classStudentsFromApi);

      setBatches(selectedItems);
      setCategoryTotals(
        selectedCategory === 'batch'
          ? {
              batch: selectedItems.length,
              class: otherItems.length,
              batchStudents,
              classStudents,
            }
          : {
              batch: otherItems.length,
              class: selectedItems.length,
              batchStudents,
              classStudents,
            }
      );
      setError(null);
    } catch (err: any) {
      setError(err.response?.data?.detail || 'Could not load the list. Please refresh.');
    } finally {
      setLoading(false);
    }
  };

  const setFormState = (next: BatchFormState | ((current: BatchFormState) => BatchFormState)) => {
    setFormData((current) => {
      const resolved = typeof next === 'function' ? next(current) : next;
      formDataRef.current = resolved;
      return resolved;
    });
  };

  const setStreamManualState = (value: boolean) => {
    streamManuallyChangedRef.current = value;
    setStreamManuallyChanged(value);
  };

  const buildResolvedBatchPayload = (state: BatchFormState) => {
    const autoName = buildBatchNameFromMeta(
      state.course as BatchCourse,
      state.program as BatchProgram,
      state.batchType as BatchTypeValue
    );
    const autoSyllabus = buildBatchSyllabusFromMeta(
      state.course as BatchCourse,
      state.program as BatchProgram,
      state.batchType as BatchTypeValue
    );

    const name = selectedCategory === 'batch' ? (state.name.trim() || autoName.trim()) : state.name.trim();
    const syllabus = selectedCategory === 'batch'
      ? ((streamManuallyChangedRef.current ? state.syllabus : autoSyllabus || state.syllabus).trim() || undefined)
      : undefined;

    return {
      name,
      category: selectedCategory,
      syllabus,
      is_active: state.is_active,
    };
  };

  const resetForm = () => {
    setFormState(toBatchFormState());
    setStreamManualState(false);
  };

  const handleBatchNameChange = (value: string) => {
    const detectedStream = detectStreamFromBatchName(value);
    setFormState((current) => ({
      ...current,
      name: value,
      syllabus: streamManuallyChangedRef.current ? current.syllabus : detectedStream || current.syllabus,
    }));
  };

  const handleStreamChange = (value: string) => {
    setStreamManualState(true);
    setFormState((current) => ({ ...current, syllabus: value }));
  };

  const handleStructuredMetaChange = (patch: Partial<typeof formData>) => {
    setFormState((current) => {
      const next = { ...current, ...patch };
      const currentAutoName = buildBatchNameFromMeta(
        current.course as BatchCourse,
        current.program as BatchProgram,
        current.batchType as BatchTypeValue
      );
      const autoName = buildBatchNameFromMeta(next.course as BatchCourse, next.program as BatchProgram, next.batchType as BatchTypeValue);
      const autoSyllabus = buildBatchSyllabusFromMeta(next.course as BatchCourse, next.program as BatchProgram, next.batchType as BatchTypeValue);
      const shouldReplaceName = !current.name.trim() || current.name.trim() === currentAutoName.trim();

      return {
        ...next,
        name: shouldReplaceName ? autoName || next.name : next.name,
        syllabus: streamManuallyChangedRef.current ? next.syllabus : autoSyllabus || next.syllabus,
      };
    });
  };

  const handleAddBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = buildResolvedBatchPayload(formDataRef.current);
      if (!payload.name) {
        setError(`Please enter the ${itemWord} name.`);
        return;
      }
      setSaving(true);
      await apiService.createBatch(payload, effectiveSchoolId);
      resetForm();
      setShowAddModal(false);
      setError(null);
      showNotice(`${payload.name} added.`);
      await refreshAfterChange();
    } catch (err: any) {
      setError(err.response?.data?.detail || `The ${itemWord} could not be added.`);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBatch) return;

    try {
      const payload = buildResolvedBatchPayload(formDataRef.current);
      if (!payload.name) {
        setError(`Please enter the ${itemWord} name.`);
        return;
      }
      setSaving(true);
      await apiService.updateBatch(selectedBatch.id, payload, effectiveSchoolId);
      resetForm();
      setShowEditModal(false);
      setSelectedBatch(null);
      setError(null);
      showNotice(`${payload.name} saved.`);
      await refreshAfterChange();
    } catch (err: any) {
      setError(err.response?.data?.detail || `The ${itemWord} could not be saved.`);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBatch = async () => {
    if (!selectedBatch) return;

    try {
      setSaving(true);
      await apiService.deleteBatch(selectedBatch.id, effectiveSchoolId);
      setShowDeleteModal(false);
      setDeleteError(null);
      showNotice(`${selectedBatch.name} deleted.`);
      setSelectedBatch(null);
      await refreshAfterChange();
    } catch (err: any) {
      setDeleteError(err.response?.data?.detail || `The ${itemWord} could not be deleted.`);
    } finally {
      setSaving(false);
    }
  };

  const openEditModal = (batch: Batch) => {
    setSelectedBatch(batch);
    setFormState(toBatchFormState(batch));
    setStreamManualState(false);
    setShowEditModal(true);
  };

  const openDeleteModal = (batch: Batch) => {
    setSelectedBatch(batch);
    setDeleteError(null);
    setShowDeleteModal(true);
  };

  const closeStudentsModal = () => {
    setShowStudentsModal(false);
    setStudentOverlayBatch(null);
    setBatchStudents([]);
    setStudentOverlaySearch('');
    setStudentsError(null);
    setStudentsLoading(false);
  };

  const openStudentsModal = async (batch: Batch) => {
    try {
      setStudentOverlayBatch(batch);
      setShowStudentsModal(true);
      setStudentOverlaySearch('');
      setStudentsLoading(true);
      setStudentsError(null);
      const response = selectedCategory === 'class'
        ? await apiService.listStudents(effectiveSchoolId, 0, 10000)
        : await apiService.listStudents(effectiveSchoolId, 0, 10000, batch.name);
      const students = (Array.isArray(response.data)
        ? response.data
            .map(normalizeStudent)
            .filter((student) => String(student.id || '').trim() && (student.name || student.roll_number))
        : [])
        .filter((student) => selectedCategory !== 'class' || studentMatchesClassRecord(student, batch.name));
      setBatchStudents(students);
    } catch (err: any) {
      setBatchStudents([]);
      setStudentsError(err.response?.data?.detail || 'Could not load the students.');
    } finally {
      setStudentsLoading(false);
    }
  };

  const normalizedStudentOverlaySearch = studentOverlaySearch.trim().toLowerCase();
  const filteredBatchStudents = batchStudents.filter((student) => {
    if (!normalizedStudentOverlaySearch) return true;
    return [
      student.roll_number,
      student.name,
      student.father_name,
      student.class_name,
      student.section,
      student.phone,
      student.email,
    ]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(normalizedStudentOverlaySearch));
  });

  const handleDeleteAllBatches = async () => {
    const confirmed = window.confirm(
      `Delete all ${batches.length} ${itemWordPlural}? This works only when no ${itemWord} has students. It cannot be undone.`
    );
    if (!confirmed) return;

    try {
      setSaving(true);
      await apiService.deleteAllBatches(effectiveSchoolId, selectedCategory);
      setDeleteError(null);
      setSelectedBatch(null);
      setError(null);
      showNotice(`All ${itemWordPlural} deleted.`);
      await refreshAfterChange();
    } catch (err: any) {
      setError(err.response?.data?.detail || `The ${itemWordPlural} could not be deleted.`);
    } finally {
      setSaving(false);
    }
  };

  const batchFilterOptions = Array.from(new Set(batches.map((batch) => batch.name))).sort((a, b) =>
    a.localeCompare(b)
  );
  const courseFilterOptions = Array.from(new Set(batches.map((batch) => getCourseFromBatch(batch)))).sort((a, b) => a.localeCompare(b));
  const programFilterOptions = Array.from(new Set(batches.map((batch) => getEffectiveStream(batch)).filter(Boolean).filter((value) => value !== '-'))).sort((a, b) => a.localeCompare(b));
  const batchTypeFilterOptions = Array.from(new Set(batches.map((batch) => parseBatchMeta(batch).batchType))).sort((a, b) => a.localeCompare(b));

  const filteredBatches = batches.filter((batch) => {
    const normalizedSearch = searchTerm.trim().toLowerCase();
    const batchMeta = parseBatchMeta(batch);
    const matchesSearch =
      !normalizedSearch ||
      batch.name.toLowerCase().includes(normalizedSearch) ||
      (selectedCategory === 'class' && (batch.syllabus || '').toLowerCase().includes(normalizedSearch)) ||
      batchMeta.stream.toLowerCase().includes(normalizedSearch) ||
      batchMeta.course.toLowerCase().includes(normalizedSearch) ||
      batchMeta.batchType.toLowerCase().includes(normalizedSearch) ||
      (batch.syllabus || '').toLowerCase().includes(normalizedSearch);
    const matchesBatch = selectedBatchFilter === 'all' || batch.name === selectedBatchFilter;
    const matchesCourse = selectedCategory === 'class' || selectedCourseFilter === 'all' || batchMeta.course === selectedCourseFilter;
    const matchesProgram = selectedCategory === 'class' || selectedProgramFilter === 'all' || batchMeta.stream === selectedProgramFilter;
    const matchesBatchType = selectedCategory === 'class' || selectedBatchTypeFilter === 'all' || batchMeta.batchType === selectedBatchTypeFilter;
    const matchesStatus =
      statusFilter === 'all' ||
      (statusFilter === 'active' && batch.is_active) ||
      (statusFilter === 'inactive' && !batch.is_active);

    return matchesSearch && matchesBatch && matchesCourse && matchesProgram && matchesBatchType && matchesStatus;
  });

  const persistBatchOrder = async (nextBatches: Batch[]) => {
    try {
      setReorderLoading(true);
      const payload = nextBatches.map((batch, index) => ({
        batch_id: batch.id,
        display_order: index + 1,
      }));
      await apiService.reorderBatches(payload, effectiveSchoolId, selectedCategory);
      // The server answers with every batch and class; show this tab's list in the new order.
      setBatches(nextBatches.map((batch, index) => ({ ...batch, display_order: index + 1 })));
      useRefDataStore.getState().invalidateBatches(effectiveSchoolId);
      setError(null);
    } catch (err: any) {
      setError(err.response?.data?.detail || 'The new order could not be saved.');
      await loadBatches(true);
    } finally {
      setReorderLoading(false);
    }
  };

  /** Move a row past its visible neighbour (rows hidden by filters are not jumped over). */
  const handleMoveBatch = async (batchId: string | number, direction: 'up' | 'down') => {
    const visibleIndex = filteredBatches.findIndex((batch) => batch.id === batchId);
    const neighbour = filteredBatches[direction === 'up' ? visibleIndex - 1 : visibleIndex + 1];
    if (visibleIndex === -1 || !neighbour) return;
    const currentIndex = batches.findIndex((batch) => batch.id === batchId);
    const targetIndex = batches.findIndex((batch) => batch.id === neighbour.id);
    const nextBatches = [...batches];
    [nextBatches[currentIndex], nextBatches[targetIndex]] = [nextBatches[targetIndex], nextBatches[currentIndex]];
    await persistBatchOrder(nextBatches);
  };

  const handleAutoSequence = async () => {
    const nextBatches = [...batches].sort((a, b) => {
      if (selectedCategory === 'class') {
        const classA = getClassSortKey(a.name);
        const classB = getClassSortKey(b.name);
        if (classA.rank !== classB.rank) return classA.rank - classB.rank;
        if (classA.section !== classB.section) {
          return naturalNameCollator.compare(classA.section, classB.section);
        }
        return naturalNameCollator.compare(a.name, b.name);
      }

      const typeRankDiff = getBatchTypeRank(a) - getBatchTypeRank(b);
      if (typeRankDiff !== 0) return typeRankDiff;
      const courseDiff = getCourseFromBatch(a).localeCompare(getCourseFromBatch(b));
      if (courseDiff !== 0) return courseDiff;
      return naturalNameCollator.compare(a.name, b.name);
    });
    await persistBatchOrder(nextBatches);
  };

  const filtersOn =
    Boolean(searchTerm.trim()) ||
    selectedBatchFilter !== 'all' ||
    selectedCourseFilter !== 'all' ||
    selectedProgramFilter !== 'all' ||
    selectedBatchTypeFilter !== 'all' ||
    statusFilter !== 'all';
  const resetFilters = () => {
    setSearchTerm('');
    setSelectedBatchFilter('all');
    setSelectedCourseFilter('all');
    setSelectedProgramFilter('all');
    setSelectedBatchTypeFilter('all');
    setStatusFilter('all');
  };
  const activeCount = batches.filter((batch) => batch.is_active).length;
  const theme = isClassView
    ? { hero: 'from-emerald-600 via-teal-600 to-cyan-600', accent: 'emerald', button: 'bg-emerald-600 hover:bg-emerald-500', ring: 'focus:border-emerald-400 focus:ring-emerald-100' }
    : { hero: 'from-indigo-700 via-blue-700 to-sky-600', accent: 'indigo', button: 'bg-indigo-600 hover:bg-indigo-500', ring: 'focus:border-indigo-400 focus:ring-indigo-100' };
  const inputClass = `w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:ring-4 ${theme.ring}`;
  const labelClass = 'mb-1.5 block text-xs font-semibold text-slate-600';

  const renderForm = (mode: 'add' | 'edit') => (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4">
      <div className="w-full max-w-2xl overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className={`bg-gradient-to-r ${theme.hero} px-6 py-5 text-white`}>
          <h2 className="text-xl font-bold">
            {mode === 'add' ? `Add ${isClassView ? 'Class' : 'Batch'}` : `Edit ${isClassView ? 'Class' : 'Batch'}`}
          </h2>
          <p className="mt-0.5 text-sm text-white/85">
            {isClassView
              ? 'Classes are school classes like 6th, 7th, 8th.'
              : 'Pick course, program and type; the batch name and details fill in by themselves. You can still edit them.'}
          </p>
        </div>
        <form onSubmit={mode === 'add' ? handleAddBatch : handleUpdateBatch} className="space-y-4 p-6">
          {error ? (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              {error}
            </div>
          ) : null}
          {!isClassView ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className={labelClass}>Course</label>
                <select value={formData.course} onChange={(e) => handleStructuredMetaChange({ course: e.target.value as BatchCourse })} className={inputClass}>
                  <option value="">Select course</option>
                  <option value="NEET">NEET</option>
                  <option value="JEE-MAIN">JEE-MAIN</option>
                  <option value="ADVANCE">ADVANCE</option>
                  <option value="S.S.B">S.S.B</option>
                  <option value="General">General</option>
                </select>
              </div>
              <div>
                <label className={labelClass}>Program</label>
                <select value={formData.program} onChange={(e) => handleStructuredMetaChange({ program: e.target.value as BatchProgram })} className={inputClass}>
                  <option value="">Select program</option>
                  <option value="Medical">Medical</option>
                  <option value="Non Medical">Non Medical</option>
                </select>
              </div>
              <div>
                <label className={labelClass}>Batch type</label>
                <select value={formData.batchType} onChange={(e) => handleStructuredMetaChange({ batchType: e.target.value as BatchTypeValue })} className={inputClass}>
                  <option value="">Select type</option>
                  <option value="Dropper">Dropper</option>
                  <option value="11th">11th</option>
                  <option value="12th">12th</option>
                  <option value="Regular">Regular</option>
                </select>
              </div>
            </div>
          ) : null}
          <div>
            <label className={labelClass}>
              {isClassView ? 'Class name' : 'Batch name'} <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) => handleBatchNameChange(e.target.value)}
              placeholder={isClassView ? 'e.g. 6th, 7th, 8th, 9th, 10th' : 'e.g. Dropper Medical NEET, 11th Non Medical ADVANCE'}
              className={inputClass}
              autoFocus
            />
            {!isClassView && !streamManuallyChanged && detectStreamFromBatchName(formData.name) ? (
              <p className="mt-1.5 text-xs font-medium text-emerald-700">Stream found from the name: {detectStreamFromBatchName(formData.name)}</p>
            ) : null}
          </div>
          {!isClassView ? (
            <div>
              <label className={labelClass}>Program / course details</label>
              <input
                type="text"
                value={formData.syllabus}
                onChange={(e) => handleStreamChange(e.target.value)}
                placeholder="e.g. Medical | NEET | Dropper"
                className={inputClass}
              />
            </div>
          ) : null}
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={formData.is_active}
              onChange={(e) => setFormState((current) => ({ ...current, is_active: e.target.checked }))}
              className="h-4 w-4 rounded border-slate-300"
            />
            Active (shown in student forms and filters)
          </label>
          <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => {
                if (mode === 'add') setShowAddModal(false);
                else {
                  setShowEditModal(false);
                  setSelectedBatch(null);
                }
                setError(null);
                resetForm();
              }}
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className={`rounded-xl px-5 py-2.5 text-sm font-bold text-white disabled:opacity-60 ${theme.button}`}>
              {saving ? 'Saving…' : mode === 'add' ? `Add ${isClassView ? 'Class' : 'Batch'}` : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return (
    <div className={`min-h-full bg-gradient-to-b ${isClassView ? 'from-emerald-50/70' : 'from-indigo-50/70'} via-slate-50 to-sky-50/40 p-4 md:p-6`}>
      <div className="mx-auto max-w-7xl space-y-5">
        <section className={`overflow-hidden rounded-[1.75rem] bg-gradient-to-r ${theme.hero} p-6 text-white shadow-lg md:p-8`}>
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.28em] text-white/80">Student Management</p>
              <h1 className="mt-2 text-3xl font-bold">{isClassView ? 'Class Management' : 'Batch Management'}</h1>
              <p className="mt-2 max-w-2xl text-sm text-white/85">
                {isClassView
                  ? 'School classes (6th, 7th, 8th …). Click a class to see its students.'
                  : 'Coaching batches students are admitted to. Click a batch to see its students.'}
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="inline-flex rounded-xl bg-white/15 p-1 ring-1 ring-white/25">
                <button
                  type="button"
                  onClick={() => setSelectedCategory('batch')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition ${!isClassView ? 'bg-white text-indigo-700 shadow-sm' : 'text-white hover:bg-white/10'}`}
                >
                  <Layers size={16} />
                  Batches
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCategory('class')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition ${isClassView ? 'bg-white text-emerald-700 shadow-sm' : 'text-white hover:bg-white/10'}`}
                >
                  <School size={16} />
                  Classes
                </button>
              </div>
              <button
                onClick={() => {
                  resetForm();
                  setError(null);
                  setShowAddModal(true);
                }}
                className={`inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold shadow-sm hover:bg-white/90 ${isClassView ? 'text-emerald-700' : 'text-indigo-700'}`}
              >
                <Plus size={18} />
                {isClassView ? 'Add Class' : 'Add Batch'}
              </button>
            </div>
          </div>
        </section>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: isClassView ? 'Classes' : 'Batches', value: primaryTotal, hint: `${activeCount} active`, icon: isClassView ? School : Layers, tone: isClassView ? 'from-emerald-500 to-teal-600' : 'from-indigo-500 to-indigo-700' },
            { label: 'Students in them', value: primaryStudentTotal, hint: isClassView ? 'by class name' : 'by batch', icon: Users, tone: 'from-sky-500 to-cyan-600' },
            { label: 'Inactive', value: batches.length - activeCount, hint: 'hidden from forms', icon: AlertCircle, tone: 'from-amber-500 to-orange-600' },
            { label: secondaryLabel, value: secondaryTotal, hint: `in ${isClassView ? 'Batch' : 'Class'} Management`, icon: isClassView ? Layers : School, tone: 'from-violet-500 to-purple-600' },
          ].map((card) => (
            <div key={card.label} className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${card.tone} p-5 text-white shadow-md`}>
              <card.icon className="absolute -right-3 -top-3 h-20 w-20 opacity-15" />
              <p className="text-sm font-medium text-white/85">{card.label}</p>
              <p className="mt-2 text-3xl font-bold">{card.value}</p>
              <p className="mt-1 text-xs text-white/75">{card.hint}</p>
            </div>
          ))}
        </div>

        {notice ? (
          <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <CheckCircle2 size={18} />
            {notice}
          </div>
        ) : null}
        {error && !showAddModal && !showEditModal ? (
          <div className="flex items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            <span className="flex items-start gap-2">
              <AlertCircle size={18} className="mt-0.5 shrink-0" />
              {error}
            </span>
            <button type="button" onClick={() => setError(null)} className="text-rose-500 hover:text-rose-700" aria-label="Dismiss">
              <X size={16} />
            </button>
          </div>
        ) : null}

        <section className="rounded-[1.75rem] border border-slate-200/70 bg-white p-4 shadow-sm md:p-5">
          <div className={`grid gap-3 ${isClassView ? 'md:grid-cols-[1.6fr_1fr_1fr]' : 'md:grid-cols-3 xl:grid-cols-[1.6fr_1fr_1fr_1fr_1fr]'}`}>
            <label className="relative block">
              <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={isClassView ? 'Search class name' : 'Search batch, course, program, type'}
                className={`${inputClass} pl-10`}
              />
            </label>
            {!isClassView ? (
              <>
                <select value={selectedCourseFilter} onChange={(e) => setSelectedCourseFilter(e.target.value)} className={inputClass} aria-label="Course">
                  <option value="all">All courses</option>
                  {courseFilterOptions.map((course) => (
                    <option key={course} value={course}>{course}</option>
                  ))}
                </select>
                <select value={selectedProgramFilter} onChange={(e) => setSelectedProgramFilter(e.target.value)} className={inputClass} aria-label="Program">
                  <option value="all">All programs</option>
                  {programFilterOptions.map((program) => (
                    <option key={program} value={program}>{program}</option>
                  ))}
                </select>
                <select value={selectedBatchTypeFilter} onChange={(e) => setSelectedBatchTypeFilter(e.target.value)} className={inputClass} aria-label="Batch type">
                  <option value="all">All batch types</option>
                  {batchTypeFilterOptions.map((batchType) => (
                    <option key={batchType} value={batchType}>{batchType}</option>
                  ))}
                </select>
              </>
            ) : (
              <select value={selectedBatchFilter} onChange={(e) => setSelectedBatchFilter(e.target.value)} className={inputClass} aria-label="Class">
                <option value="all">All classes</option>
                {batchFilterOptions.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            )}
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')} className={inputClass} aria-label="Status">
              <option value="all">Active and inactive</option>
              <option value="active">Active only</option>
              <option value="inactive">Inactive only</option>
            </select>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
            <div className="flex items-center gap-3">
              <span>{loading ? 'Loading…' : `Showing ${filteredBatches.length} of ${batches.length}`}</span>
              {filtersOn ? (
                <button type="button" onClick={resetFilters} className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:text-indigo-900">
                  <X size={15} />
                  Clear filters
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleAutoSequence}
                disabled={reorderLoading || batches.length <= 1}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                title={isClassView ? 'Sort classes by class number and section' : 'Sort batches by type, course and name'}
              >
                <ListOrdered size={16} />
                {reorderLoading ? 'Saving order…' : 'Auto sort'}
              </button>
              <button
                type="button"
                onClick={handleDeleteAllBatches}
                disabled={loading || saving || batches.length === 0}
                className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                <Trash2 size={16} />
                Delete all
              </button>
            </div>
          </div>

          <div className="mt-4">
            {loading && !batches.length ? (
              <div className="space-y-2" aria-label="Loading">
                {Array.from({ length: 5 }).map((_, index) => (
                  <div key={index} className="h-14 animate-pulse rounded-xl bg-slate-100" />
                ))}
              </div>
            ) : filteredBatches.length === 0 ? (
              <div className={`rounded-3xl border border-dashed px-6 py-12 text-center ${isClassView ? 'border-emerald-200 bg-emerald-50/40' : 'border-indigo-200 bg-indigo-50/40'}`}>
                {isClassView ? <School className="mx-auto h-10 w-10 text-emerald-300" /> : <Layers className="mx-auto h-10 w-10 text-indigo-300" />}
                <p className="mt-3 font-semibold text-slate-800">
                  {batches.length === 0 ? `No ${itemWordPlural} yet.` : `No ${itemWord} matches these filters.`}
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  {batches.length === 0 ? `Use "Add ${isClassView ? 'Class' : 'Batch'}" to create the first one.` : 'Change the search or clear the filters.'}
                </p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-slate-200">
                <div className="max-h-[68vh] overflow-auto">
                  <table className="w-full min-w-[900px] text-left text-sm">
                    <thead className={`sticky top-0 z-10 bg-gradient-to-r ${isClassView ? 'from-emerald-50 to-teal-50 text-emerald-900/70' : 'from-indigo-50 to-sky-50 text-indigo-900/70'} text-xs font-bold uppercase tracking-wider`}>
                      <tr>
                        <th className="px-4 py-3">#</th>
                        <th className="px-4 py-3">{isClassView ? 'Class' : 'Batch'}</th>
                        {!isClassView ? (
                          <>
                            <th className="px-4 py-3">Course</th>
                            <th className="px-4 py-3">Program</th>
                            <th className="px-4 py-3">Type</th>
                          </>
                        ) : null}
                        <th className="px-4 py-3">Students</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Created</th>
                        <th className="px-4 py-3">Order</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {filteredBatches.map((batch, visibleIndex) => {
                        const meta = parseBatchMeta(batch);
                        const count = Number(batch.student_count || 0);
                        return (
                          <tr key={batch.id} className={visibleIndex % 2 ? 'bg-slate-50/50 hover:bg-indigo-50/40' : 'hover:bg-indigo-50/40'}>
                            <td className="px-4 py-3 text-slate-400">{visibleIndex + 1}</td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => openStudentsModal(batch)}
                                className={`text-left font-semibold hover:underline ${isClassView ? 'text-emerald-800' : 'text-indigo-800'}`}
                                title={`See the students in ${batch.name}`}
                              >
                                {batch.name}
                              </button>
                              {!isClassView && batch.syllabus ? <div className="mt-0.5 text-xs text-slate-500">{batch.syllabus}</div> : null}
                            </td>
                            {!isClassView ? (
                              <>
                                <td className="px-4 py-3">
                                  {meta.course && meta.course !== 'General' ? (
                                    <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-100">{meta.course}</span>
                                  ) : (
                                    <span className="text-slate-400">{meta.course || '-'}</span>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  {meta.stream && meta.stream !== '-' ? (
                                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${meta.stream === 'Medical' ? 'bg-rose-50 text-rose-700 ring-rose-100' : 'bg-sky-50 text-sky-700 ring-sky-100'}`}>{meta.stream}</span>
                                  ) : (
                                    <span className="text-slate-400">-</span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-slate-700">{meta.batchType || '-'}</td>
                              </>
                            ) : null}
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => openStudentsModal(batch)}
                                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${count ? 'bg-sky-100 text-sky-800 hover:bg-sky-200' : 'bg-slate-100 text-slate-500'}`}
                              >
                                <Users size={13} />
                                {count}
                              </button>
                            </td>
                            <td className="px-4 py-3">
                              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${batch.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>
                                {batch.is_active ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-slate-500">
                              {batch.created_at ? new Date(batch.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleMoveBatch(batch.id, 'up')}
                                  disabled={reorderLoading || visibleIndex === 0}
                                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
                                  title="Move up"
                                >
                                  <ArrowUp size={16} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMoveBatch(batch.id, 'down')}
                                  disabled={reorderLoading || visibleIndex >= filteredBatches.length - 1}
                                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
                                  title="Move down"
                                >
                                  <ArrowDown size={16} />
                                </button>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex justify-end gap-2">
                                <button
                                  onClick={() => {
                                    setError(null);
                                    openEditModal(batch);
                                  }}
                                  className="rounded-lg border border-indigo-200 bg-indigo-50 p-2 text-indigo-700 hover:bg-indigo-100"
                                  title={`Edit ${itemWord}`}
                                >
                                  <Pencil size={15} />
                                </button>
                                <button
                                  onClick={() => openDeleteModal(batch)}
                                  className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-600 hover:bg-rose-100"
                                  title={`Delete ${itemWord}`}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {showAddModal ? renderForm('add') : null}
      {showEditModal && selectedBatch ? renderForm('edit') : null}

      {showDeleteModal && selectedBatch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-100 text-rose-600">
                <Trash2 size={20} />
              </span>
              <h2 className="text-xl font-bold text-slate-900">Delete {selectedBatch.name}?</h2>
            </div>
            {deleteError ? (
              <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{deleteError}</div>
            ) : Number(selectedBatch.student_count || 0) > 0 ? (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                This {itemWord} has {selectedBatch.student_count} student(s). Move them to another {itemWord} first (Student Management → transfer), then delete.
              </div>
            ) : (
              <p className="mt-4 text-sm text-slate-600">It has no students. This cannot be undone.</p>
            )}
            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={() => {
                  setShowDeleteModal(false);
                  setSelectedBatch(null);
                  resetForm();
                }}
                className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteBatch}
                disabled={saving || Number(selectedBatch.student_count || 0) > 0}
                className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-rose-200"
              >
                {saving ? 'Deleting…' : Number(selectedBatch.student_count || 0) > 0 ? 'Cannot delete' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showStudentsModal && studentOverlayBatch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4" onClick={closeStudentsModal}>
          <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className={`flex items-start justify-between gap-4 bg-gradient-to-r ${theme.hero} px-6 py-5 text-white`}>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.24em] text-white/80">{isClassView ? 'Class' : 'Batch'} students</p>
                <h2 className="mt-1 text-2xl font-bold">{studentOverlayBatch.name}</h2>
                <p className="mt-1 text-sm text-white/85">
                  {studentsLoading ? 'Loading…' : `${filteredBatchStudents.length} of ${batchStudents.length} students shown`}
                </p>
              </div>
              <button type="button" onClick={closeStudentsModal} className="rounded-full p-2 text-white/80 hover:bg-white/15" title="Close">
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 overflow-auto p-5">
              {studentsLoading ? (
                <div className="space-y-2">
                  {Array.from({ length: 6 }).map((_, index) => (
                    <div key={index} className="h-10 animate-pulse rounded-lg bg-slate-100" />
                  ))}
                </div>
              ) : studentsError ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{studentsError}</div>
              ) : batchStudents.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 px-4 py-10 text-center text-slate-500">No students in this {itemWord} yet.</div>
              ) : (
                <div className="space-y-4">
                  <label className="relative block max-w-md">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                    <input
                      type="text"
                      value={studentOverlaySearch}
                      onChange={(event) => setStudentOverlaySearch(event.target.value)}
                      placeholder="Search name, roll no, father, phone…"
                      className={`${inputClass} pl-10`}
                    />
                  </label>
                  {filteredBatchStudents.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-200 px-4 py-10 text-center text-slate-500">No student matches the search.</div>
                  ) : (
                    <div className="overflow-hidden rounded-2xl border border-slate-200">
                      <table className="w-full min-w-[760px] text-left text-sm">
                        <thead className="sticky top-0 bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500">
                          <tr>
                            <th className="px-4 py-2.5">Roll No</th>
                            <th className="px-4 py-2.5">Student</th>
                            <th className="px-4 py-2.5">Father</th>
                            <th className="px-4 py-2.5">Class / Section</th>
                            <th className="px-4 py-2.5">Phone</th>
                            <th className="px-4 py-2.5">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredBatchStudents.map((student) => (
                            <tr key={student.id} className="hover:bg-slate-50">
                              <td className="px-4 py-2.5 font-medium text-indigo-700">{student.roll_number || '-'}</td>
                              <td className="px-4 py-2.5 font-semibold text-slate-900">{student.name || '-'}</td>
                              <td className="px-4 py-2.5 text-slate-700">{student.father_name || '-'}</td>
                              <td className="px-4 py-2.5 text-slate-700">{[student.class_name, student.section].filter(Boolean).join(' | ') || '-'}</td>
                              <td className="px-4 py-2.5 text-slate-700">
                                {contactNumber(student) ? (
                                  <>
                                    {contactNumber(student)?.number}
                                    <span className="ml-1 text-xs text-slate-400">({contactNumber(student)?.whose})</span>
                                  </>
                                ) : (
                                  '-'
                                )}
                              </td>
                              <td className="px-4 py-2.5">
                                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${student.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>
                                  {student.is_active ? 'Active' : 'Inactive'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BatchManagement;
