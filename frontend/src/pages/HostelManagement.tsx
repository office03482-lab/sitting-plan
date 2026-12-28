import { useEffect, useState } from 'react';
import type { Hostel, HostelRoom, StudentHostelRequest } from '@types';
import { apiService } from '@services/api';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';

const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-200';

type HostelFormState = {
  name: string;
  hostel_head: string;
  warden_name: string;
  gender_category: string;
  address: string;
  total_rooms: number;
};

type RoomFormState = {
  room_number: string;
  total_beds: number;
};

const initialHostelForm: HostelFormState = {
  name: '',
  hostel_head: '',
  warden_name: '',
  gender_category: '',
  address: '',
  total_rooms: 0,
};

const createInitialRoomForm = (): RoomFormState => ({
  room_number: '',
  total_beds: 2,
});

const stringifyErrorValue = (value: unknown, fallback: string): string => {
  if (typeof value === 'string' && value.trim()) return value;
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const record = item as Record<string, unknown>;
          const loc = Array.isArray(record.loc) ? record.loc.join(' > ') : '';
          const msg = typeof record.msg === 'string' ? record.msg : JSON.stringify(item);
          return loc ? `${loc}: ${msg}` : msg;
        }
        return String(item ?? '');
      })
      .filter(Boolean);
    return parts.join(' | ') || fallback;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.msg === 'string') return record.msg;
    try {
      return JSON.stringify(value);
    } catch {
      return fallback;
    }
  }
  if (value != null) return String(value);
  return fallback;
};

const readApiError = (error: any, fallback: string) =>
  stringifyErrorValue(
    error?.response?.data?.detail ??
      error?.response?.data?.error ??
      error?.message,
    fallback,
  );

const toArray = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

const normalizeRoom = (room: any): HostelRoom => ({
  id: room?.id ?? '',
  hostel_id: room?.hostel_id ?? '',
  room_number: String(room?.room_number || ''),
  total_beds: Number(room?.total_beds || 0),
  occupied_beds: Number(room?.occupied_beds || 0),
  available_beds: Number(room?.available_beds || 0),
  is_active: Boolean(room?.is_active),
});

// "Room 2" before "Room 10" (the server sends rooms in no set order).
const compareRoomNumbers = (left: HostelRoom, right: HostelRoom) =>
  left.room_number.localeCompare(right.room_number, undefined, { numeric: true, sensitivity: 'base' });

const formatDateTime = (value?: string) => {
  if (!value) return '-';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const normalizeHostel = (hostel: any): Hostel => {
  const rooms = toArray<unknown>(hostel?.rooms).map(normalizeRoom).sort(compareRoomNumbers);
  return {
    id: hostel?.id ?? '',
    name: String(hostel?.name || 'Unnamed Hostel'),
    hostel_head: hostel?.hostel_head ? String(hostel.hostel_head) : undefined,
    warden_name: hostel?.warden_name ? String(hostel.warden_name) : undefined,
    gender_category: hostel?.gender_category ? String(hostel.gender_category) : undefined,
    address: hostel?.address ? String(hostel.address) : undefined,
    is_active: hostel?.is_active !== false,
    total_rooms: Number(hostel?.total_rooms || rooms.length || 0),
    total_capacity: Number(hostel?.total_capacity || 0),
    occupied_beds: Number(hostel?.occupied_beds || 0),
    available_beds: Number(hostel?.available_beds || 0),
    rooms,
  };
};

const normalizeRequest = (request: any): StudentHostelRequest => ({
  id: request?.id ?? '',
  student_id: request?.student_id ?? '',
  student_name: String(request?.student_name || ''),
  roll_number: String(request?.roll_number || ''),
  batch: String(request?.batch || ''),
  class_name: request?.class_name ? String(request.class_name) : undefined,
  section: request?.section ? String(request.section) : undefined,
  reference_name: request?.reference_name ? String(request.reference_name) : undefined,
  reference_number: request?.reference_number ? String(request.reference_number) : undefined,
  reference_remark: request?.reference_remark ? String(request.reference_remark) : undefined,
  hostel_id: request?.hostel_id ?? '',
  hostel_name: String(request?.hostel_name || ''),
  room_id: request?.room_id ?? undefined,
  room_number: request?.room_number ? String(request.room_number) : undefined,
  current_room: request?.current_room ? String(request.current_room) : undefined,
  requested_notes: request?.requested_notes ? String(request.requested_notes) : undefined,
  status: String(request?.status || ''),
  request_status: String(request?.request_status || request?.status || ''),
  allocation_active: Boolean(request?.allocation_active),
  allocation_status: request?.allocation_status ? String(request.allocation_status) : undefined,
  assigned_bed_label: request?.assigned_bed_label ? String(request.assigned_bed_label) : undefined,
  reviewed_by: request?.reviewed_by ? String(request.reviewed_by) : undefined,
  review_notes: request?.review_notes ? String(request.review_notes) : undefined,
  requested_at: String(request?.requested_at || ''),
  reviewed_at: request?.reviewed_at ? String(request.reviewed_at) : undefined,
  vacated_at: request?.vacated_at ? String(request.vacated_at) : undefined,
  vacated_by: request?.vacated_by ? String(request.vacated_by) : undefined,
});

const getHistoryStatusLabel = (request: StudentHostelRequest) => {
  if (request.request_status === 'vacated') return 'vacated';
  if (request.request_status === 'rejected') return 'rejected';
  if ((request.review_notes || '').toLowerCase().includes('move')) return 'moved';
  if (request.request_status === 'approved' && request.allocation_active) return 'approved';
  return request.request_status || request.status || 'unknown';
};

export default function HostelManagement() {
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const effectiveSchoolId = useEffectiveSchoolId();
  const [hostels, setHostels] = useState<Hostel[]>([]);
  const [requests, setRequests] = useState<StudentHostelRequest[]>([]);
  // One notice, fixed at the top: most actions are far down the page, where a note at the top of
  // the page could not be seen. Errors stay until closed; other notes go after a few seconds.
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const setMessage = (text: string, tone: 'success' | 'error' = 'success') => setNotice(text ? { text, tone } : null);
  useEffect(() => {
    if (!notice || notice.tone === 'error') return undefined;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const [editingRoom, setEditingRoom] = useState<{ hostelId: string; roomId: string; room_number: string; total_beds: number } | null>(null);
  const [savingRoom, setSavingRoom] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editingHostelId, setEditingHostelId] = useState<string | number | null>(null);
  const [deletingHostelId, setDeletingHostelId] = useState<string | number | null>(null);
  const [approvingRequestId, setApprovingRequestId] = useState<string | number | null>(null);
  const [expandedHostelId, setExpandedHostelId] = useState<string | number | null>(null);
  const [moveSelections, setMoveSelections] = useState<Record<string, { hostelId: string; roomId: string }>>({});
  const [hostelForm, setHostelForm] = useState<HostelFormState>(initialHostelForm);
  const [roomForms, setRoomForms] = useState<Record<string, RoomFormState>>({});

  const upsertHostel = (nextHostel: Hostel) => {
    setHostels((current) => {
      const remaining = current.filter((item) => String(item.id) !== String(nextHostel.id));
      return [...remaining, nextHostel].sort((left, right) => left.name.localeCompare(right.name));
    });
  };

  const upsertRequest = (nextRequest: StudentHostelRequest) => {
    setRequests((current) => {
      const remaining = current.filter((item) => String(item.id) !== String(nextRequest.id));
      return [nextRequest, ...remaining].sort((left, right) => String(right.requested_at || '').localeCompare(String(left.requested_at || '')));
    });
  };

  const loadHostels = async () => {
    const response = await apiService.listHostels();
    setHostels(toArray(response.data).map(normalizeHostel));
  };

  const loadRequests = async () => {
    try {
      const response = await apiService.listStudentHostelRequests(effectiveSchoolId);
      setRequests(toArray(response.data).map(normalizeRequest));
      return [] as string[];
    } catch (error: any) {
      setRequests([]);
      return [readApiError(error, 'Failed to load hostel requests')];
    }
  };

  const loadAll = async () => {
    if (!canRunRequests) return;
    setLoading(true);
    const [hostelsRes, requestsErrors] = await Promise.allSettled([
      loadHostels(),
      loadRequests(),
    ]);

    const errors: string[] = [];

    if (hostelsRes.status === 'fulfilled') {
      // Hostels loaded successfully
    } else {
      setHostels([]);
      errors.push(readApiError(hostelsRes.reason, 'Failed to load hostels'));
    }

    if (requestsErrors.status === 'fulfilled') {
      errors.push(...requestsErrors.value);
    } else {
      setRequests([]);
      errors.push(readApiError(requestsErrors.reason, 'Failed to load hostel requests'));
    }

    setMessage(errors[0] || '', 'error');
    setLoading(false);
  };

  useEffect(() => {
    if (!canRunRequests) return;
    void loadAll();
  }, [canRunRequests]);

  const pendingRequests = requests.filter((request) => request.request_status === 'pending');
  const activeAllocations = requests.filter((request) => request.request_status === 'approved' && request.allocation_active);
  const allocationHistory = requests.filter((request) => request.request_status !== 'pending');
  const isEditing = editingHostelId !== null;
  const getMoveSelection = (request: StudentHostelRequest) => moveSelections[request.id] || {
    hostelId: String(request.hostel_id || ''),
    roomId: request.room_id ? String(request.room_id) : '',
  };
  const updateMoveSelection = (requestId: string | number, field: 'hostelId' | 'roomId', value: string) => {
    setMoveSelections((current) => ({
      ...current,
      [requestId]: {
        hostelId: current[requestId]?.hostelId || '',
        roomId: current[requestId]?.roomId || '',
        [field]: value,
        // A room belongs to one hostel: a new hostel starts again from "Auto room".
        ...(field === 'hostelId' ? { roomId: '' } : {}),
      },
    }));
  };
  const getHostelRooms = (hostelId: string | number, includeRoomId?: string | number) =>
    (hostels.find((hostel) => String(hostel.id) === String(hostelId))?.rooms || []).filter(
      (room) => room.available_beds > 0 || String(room.id) === String(includeRoomId),
    );
  const toggleHostelRooms = (hostelId: string | number) => {
    setExpandedHostelId((current) => (String(current) === String(hostelId) ? null : hostelId));
  };
  const isRoomFull = (room: HostelRoom) => room.available_beds <= 0 || room.occupied_beds >= room.total_beds;

  const handleCreateHostel = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!hostelForm.name.trim()) {
      setMessage('Hostel name required hai.', 'error');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: hostelForm.name.trim(),
        hostel_head: hostelForm.hostel_head.trim() || undefined,
        warden_name: hostelForm.warden_name.trim() || undefined,
        gender_category: hostelForm.gender_category.trim() || undefined,
        address: hostelForm.address.trim() || undefined,
      };

      if (isEditing && editingHostelId) {
        const response = await apiService.updateHostel(editingHostelId, payload);
        upsertHostel(normalizeHostel(response.data));
        setMessage('Hostel updated successfully');
      } else {
        const response = await apiService.createHostel({
          ...payload,
          total_rooms: Number(hostelForm.total_rooms) || 0,
        });
        upsertHostel(normalizeHostel(response.data));
        setMessage('Hostel created successfully');
      }

      setHostelForm(initialHostelForm);
      setEditingHostelId(null);
    } catch (error: any) {
      setMessage(readApiError(error, isEditing ? 'Failed to update hostel' : 'Failed to create hostel'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEditHostel = (hostel: Hostel) => {
    setEditingHostelId(hostel.id);
    setHostelForm({
      name: hostel.name || '',
      hostel_head: hostel.hostel_head || '',
      warden_name: hostel.warden_name || '',
      gender_category: hostel.gender_category || '',
      address: hostel.address || '',
      total_rooms: hostel.total_rooms || hostel.rooms.length || 0,
    });
    setMessage(`Editing ${hostel.name}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEdit = () => {
    setEditingHostelId(null);
    setHostelForm(initialHostelForm);
    setMessage('');
  };

  const handleDeleteHostel = async (hostel: Hostel) => {
    const confirmed = confirm(`Delete hostel "${hostel.name}"?`);
    if (!confirmed) return;

    setDeletingHostelId(hostel.id);
    try {
      const response = await apiService.deleteHostel(hostel.id);
      setHostels((current) => current.filter((item) => String(item.id) !== String(hostel.id)));
      setRequests((current) => current.filter((item) => String(item.hostel_id) !== String(hostel.id)));
      if (editingHostelId === hostel.id) {
        setEditingHostelId(null);
        setHostelForm(initialHostelForm);
      }
      setMessage(response.data.message || 'Hostel deleted successfully');
    } catch (error: any) {
      setMessage(readApiError(error, 'Failed to delete hostel'), 'error');
    } finally {
      setDeletingHostelId(null);
    }
  };

  const handleAddHostelRoom = async (hostelId: string | number) => {
    const roomForm = roomForms[String(hostelId)] || createInitialRoomForm();
    const roomNumber = roomForm.room_number.trim();
    const totalBeds = Number(roomForm.total_beds) || 0;
    if (!roomNumber) {
      setMessage('Room number required hai.', 'error');
      return;
    }
    if (totalBeds <= 0) {
      setMessage('Total beds 1 ya usse zyada hone chahiye.', 'error');
      return;
    }

    try {
      await apiService.addHostelRoom(hostelId, {
        room_number: roomNumber,
        total_beds: totalBeds,
      });
      setRoomForms((current) => ({ ...current, [String(hostelId)]: createInitialRoomForm() }));
      await loadHostels();
      setMessage('Hostel room added successfully');
    } catch (error: any) {
      setMessage(readApiError(error, 'Failed to add hostel room'), 'error');
    }
  };

  // Room number and beds are edited in the room's own card (it used to be two prompt() boxes).
  const handleEditHostelRoom = (hostelId: string | number, room: HostelRoom) => {
    setEditingRoom({ hostelId: String(hostelId), roomId: String(room.id), room_number: room.room_number, total_beds: room.total_beds });
  };

  const handleSaveHostelRoom = async (room: HostelRoom) => {
    if (!editingRoom || savingRoom) return;
    const nextRoomNumber = editingRoom.room_number.trim();
    const nextBeds = Number(editingRoom.total_beds);
    if (!nextRoomNumber) {
      setMessage('Room number required hai.', 'error');
      return;
    }
    if (!Number.isFinite(nextBeds) || nextBeds <= 0) {
      setMessage('Total beds 1 ya usse zyada hone chahiye.', 'error');
      return;
    }
    if (nextBeds < room.occupied_beds) {
      setMessage(`Room ${room.room_number} mein ${room.occupied_beds} students hain: beds ${room.occupied_beds} se kam nahi ho sakte.`, 'error');
      return;
    }
    setSavingRoom(true);
    try {
      await apiService.updateHostelRoom(editingRoom.hostelId, room.id, {
        room_number: nextRoomNumber,
        total_beds: nextBeds,
      });
      setEditingRoom(null);
      await loadHostels();
      setMessage('Hostel room updated successfully');
    } catch (error: any) {
      setMessage(readApiError(error, 'Failed to update hostel room'), 'error');
    } finally {
      setSavingRoom(false);
    }
  };

  const handleDeleteHostelRoom = async (hostelId: string | number, room: HostelRoom) => {
    const confirmed = confirm(`Delete room "${room.room_number}"?`);
    if (!confirmed) return;

    try {
      await apiService.deleteHostelRoom(hostelId, room.id);
      await loadHostels();
      setMessage('Hostel room deleted successfully');
    } catch (error: any) {
      setMessage(readApiError(error, 'Failed to delete hostel room'), 'error');
    }
  };

  const handleApproveRequest = async (request: StudentHostelRequest, roomId?: string | number) => {
    const selection = getMoveSelection(request);
    const selectedHostelId = selection.hostelId || String(request.hostel_id || '');
    const selectedRoomId = selection.roomId || (roomId ? String(roomId) : '');
    setApprovingRequestId(request.id);
    try {
      const response = await apiService.approveStudentHostelRequest(request.id, {
        hostel_id: selectedHostelId,
        room_id: selectedRoomId || undefined,
        reviewed_by: 'Hostel Head',
        review_notes: 'Approved hostel allocation',
      });
      upsertRequest(normalizeRequest(response.data));
      setMessage(`Hostel approved for ${request.student_name}`);
      await loadHostels();
    } catch (error: any) {
      setMessage(readApiError(error, 'Failed to approve hostel request'), 'error');
    } finally {
      setApprovingRequestId(null);
    }
  };

  const handleMoveAllocation = async (request: StudentHostelRequest) => {
    const selection = getMoveSelection(request);
    const selectedHostelId = selection.hostelId || String(request.hostel_id || '');
    if (!selectedHostelId) {
      setMessage('Move ke liye hostel select karo.', 'error');
      return;
    }

    setApprovingRequestId(request.id);
    try {
      const response = await apiService.moveStudentHostelAllocation(request.id, {
        hostel_id: selectedHostelId,
        room_id: selection.roomId || undefined,
        reviewed_by: 'Hostel Head',
        review_notes: 'Moved hostel allocation',
      });
      upsertRequest(normalizeRequest(response.data));
      setMessage(`Hostel moved for ${request.student_name}`);
      await loadHostels();
    } catch (error: any) {
      setMessage(readApiError(error, 'Failed to move hostel allocation'), 'error');
    } finally {
      setApprovingRequestId(null);
    }
  };

  const handleRejectRequest = async (requestId: string | number) => {
    setApprovingRequestId(requestId);
    try {
      const response = await apiService.rejectStudentHostelRequest(requestId, {
        reviewed_by: 'Hostel Head',
        review_notes: 'Rejected hostel request',
      });
      upsertRequest(normalizeRequest(response.data));
      setMessage('Hostel request rejected');
      await loadHostels();
    } catch (error: any) {
      setMessage(readApiError(error, 'Failed to reject hostel request'), 'error');
    } finally {
      setApprovingRequestId(null);
    }
  };

  const handleVacateAllocation = async (requestId: string | number) => {
    const confirmed = confirm('Is student ko hostel se vacate karna confirm hai?');
    if (!confirmed) return;
    setApprovingRequestId(requestId);
    try {
      const response = await apiService.vacateStudentHostelAllocation(requestId);
      upsertRequest(normalizeRequest(response.data));
      setMessage('Hostel allocation vacated successfully');
      await loadHostels();
    } catch (error: any) {
      setMessage(readApiError(error, 'Failed to vacate hostel allocation'), 'error');
    } finally {
      setApprovingRequestId(null);
    }
  };

  const [reportType, setReportType] = useState<'occupancy' | 'allocation' | 'vacancy'>('occupancy');
  const [reportData, setReportData] = useState<Record<string, unknown>[] | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState('');

  const handleLoadReport = async () => {
    setReportLoading(true);
    setReportError('');
    setReportData(null);
    try {
      const res = await apiService.getHostelReport({ report_type: reportType, school_id: effectiveSchoolId });
      setReportData(res.data.rows.map((r: { values: Record<string, unknown> }) => r.values));
    } catch (err: unknown) {
      setReportError(readApiError(err, 'Failed to load report'));
    } finally {
      setReportLoading(false);
    }
  };

  const handleExportReport = async (format: 'pdf' | 'excel' | 'csv') => {
    try {
      const res = await apiService.exportHostelReport({ report_type: reportType, export_format: format, school_id: effectiveSchoolId });
      const blob = new Blob([res.data], { type: res.headers['content-type'] || 'application/octet-stream' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hostel-${reportType}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setReportError(readApiError(err, 'Failed to export report'));
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="rounded-3xl bg-white p-6 shadow-sm">
          <h1 className="text-3xl font-bold text-slate-900">Hostel Management</h1>
          <p className="mt-2 text-sm text-slate-500">Hostel create karo, total rooms do, aur request approval yahin se manage karo.</p>
        </div>

        {notice ? (
          <div
            role={notice.tone === 'error' ? 'alert' : 'status'}
            className={`fixed left-1/2 top-5 z-50 flex max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-xl px-5 py-3 text-sm font-semibold text-white shadow-lg ${
              notice.tone === 'error' ? 'bg-rose-600' : 'bg-emerald-600'
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label="Close message" className="text-lg leading-none opacity-80 hover:opacity-100">
              ×
            </button>
          </div>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-3">
          <div className="rounded-3xl bg-white p-5 shadow-sm">
            <p className="text-sm font-medium text-slate-500">Hostels</p>
            <p className="mt-2 text-3xl font-bold text-slate-900">{loading ? '…' : hostels.length}</p>
          </div>
          <div className="rounded-3xl bg-white p-5 shadow-sm">
            <p className="text-sm font-medium text-slate-500">Pending Requests</p>
            <p className="mt-2 text-3xl font-bold text-amber-700">{loading ? '…' : pendingRequests.length}</p>
          </div>
          <div className="rounded-3xl bg-white p-5 shadow-sm">
            <p className="text-sm font-medium text-slate-500">Active Allocations</p>
            <p className="mt-2 text-3xl font-bold text-emerald-700">{loading ? '…' : activeAllocations.length}</p>
          </div>
        </div>

        <div className="grid gap-6 xl:grid-cols-[0.95fr,1.05fr]">
          <section className="rounded-3xl bg-white p-6 shadow-sm">
            <h2 className="text-xl font-semibold text-slate-900">{isEditing ? 'Edit Hostel' : 'Create Hostel'}</h2>
            <form onSubmit={handleCreateHostel} className="mt-4 grid gap-3">
              <div className="grid gap-3 md:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-600">
                  Hostel name *
                  <input value={hostelForm.name} onChange={(e) => setHostelForm((current) => ({ ...current, name: e.target.value }))} placeholder="e.g. Boys Hostel A" className={`${inputClass} mt-1`} />
                </label>
                <label className="block text-xs font-semibold text-slate-600">
                  For
                  <input list="hostel-gender-options" value={hostelForm.gender_category} onChange={(e) => setHostelForm((current) => ({ ...current, gender_category: e.target.value }))} placeholder="Boys / Girls / Mixed" className={`${inputClass} mt-1`} />
                  <datalist id="hostel-gender-options">
                    <option value="Boys" />
                    <option value="Girls" />
                    <option value="Mixed" />
                  </datalist>
                </label>
                <label className="block text-xs font-semibold text-slate-600">
                  Hostel head
                  <input value={hostelForm.hostel_head} onChange={(e) => setHostelForm((current) => ({ ...current, hostel_head: e.target.value }))} placeholder="Name" className={`${inputClass} mt-1`} />
                </label>
                <label className="block text-xs font-semibold text-slate-600">
                  Warden
                  <input value={hostelForm.warden_name} onChange={(e) => setHostelForm((current) => ({ ...current, warden_name: e.target.value }))} placeholder="Name" className={`${inputClass} mt-1`} />
                </label>
                <label className="block text-xs font-semibold text-slate-600">
                  Number of rooms
                  <input
                    type="number"
                    min="0"
                    value={hostelForm.total_rooms}
                    onChange={(e) => setHostelForm((current) => ({ ...current, total_rooms: Number(e.target.value) || 0 }))}
                    placeholder="Total rooms"
                    className={`${inputClass} mt-1 disabled:bg-slate-100 disabled:text-slate-400`}
                    disabled={isEditing}
                  />
                </label>
                <div className="self-end rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
                  {isEditing
                    ? 'Rooms are added or changed under View Rooms.'
                    : (Number(hostelForm.total_rooms) || 0) > 0
                      ? `Makes "Room 1" to "Room ${Number(hostelForm.total_rooms)}", 2 beds each: ${Number(hostelForm.total_rooms) * 2} students.`
                      : 'No rooms yet: add them later under View Rooms.'}
                </div>
              </div>
              <label className="block text-xs font-semibold text-slate-600">
                Address / note
                <textarea value={hostelForm.address} onChange={(e) => setHostelForm((current) => ({ ...current, address: e.target.value }))} placeholder="Address or any note" className={`${inputClass} mt-1 min-h-[72px]`} />
              </label>
              <div className="flex flex-wrap gap-3">
                <button type="submit" disabled={saving} className="rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-black disabled:opacity-50">
                  {saving ? 'Saving...' : isEditing ? 'Update Hostel' : 'Create Hostel'}
                </button>
                {isEditing ? (
                  <button type="button" onClick={handleCancelEdit} className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                    Cancel Edit
                  </button>
                ) : null}
              </div>
            </form>
          </section>

          <section className="rounded-3xl bg-white p-6 shadow-sm">
            <h2 className="text-xl font-semibold text-slate-900">Hostel Directory</h2>
            {loading && hostels.length === 0 ? <p className="mt-4 text-sm text-slate-500">Loading hostels...</p> : null}
            <div className="mt-4 space-y-4">
              {hostels.map((hostel) => (
                <div key={hostel.id || hostel.name} className="rounded-2xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900">{hostel.name}</p>
                      <p className="text-sm text-slate-500">Head: {hostel.hostel_head || 'N/A'}</p>
                      <p className="text-sm text-slate-500">Warden: {hostel.warden_name || 'N/A'}</p>
                      <div className="mt-3 grid gap-2 text-sm text-slate-600 sm:grid-cols-2 xl:grid-cols-4">
                        <div className="rounded-xl bg-slate-50 px-3 py-2">
                          <span className="block text-xs uppercase tracking-wide text-slate-400">Rooms</span>
                          <span className="font-semibold text-slate-900">{hostel.total_rooms}</span>
                        </div>
                        <div className="rounded-xl bg-slate-50 px-3 py-2">
                          <span className="block text-xs uppercase tracking-wide text-slate-400">Capacity</span>
                          <span className="font-semibold text-slate-900">{hostel.total_capacity}</span>
                        </div>
                        <div className="rounded-xl bg-amber-50 px-3 py-2">
                          <span className="block text-xs uppercase tracking-wide text-amber-500">Occupied</span>
                          <span className="font-semibold text-amber-800">{hostel.occupied_beds}</span>
                        </div>
                        <div className="rounded-xl bg-emerald-50 px-3 py-2">
                          <span className="block text-xs uppercase tracking-wide text-emerald-500">Available</span>
                          <span className="font-semibold text-emerald-800">{hostel.available_beds}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => toggleHostelRooms(hostel.id)}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {String(expandedHostelId) === String(hostel.id) ? 'Hide Rooms' : 'View Rooms'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditHostel(hostel)}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={deletingHostelId === hostel.id}
                        onClick={() => handleDeleteHostel(hostel)}
                        className="rounded-lg bg-rose-100 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-200 disabled:opacity-50"
                      >
                        {deletingHostelId === hostel.id ? 'Deleting...' : 'Delete'}
                      </button>
                    </div>
                  </div>
                  {String(expandedHostelId) === String(hostel.id) ? (
                    <div className="mt-4 rounded-2xl border border-slate-100 bg-slate-50/70 p-4">
                      <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(9.5rem,1fr))]">
                        {hostel.rooms.map((room) => (
                          <div
                            key={room.id || room.room_number}
                            className={`rounded-xl border px-3 py-2 text-sm ${
                              isRoomFull(room)
                                ? 'border-rose-200 bg-rose-50 text-rose-700'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {editingRoom && editingRoom.roomId === String(room.id) ? (
                              <div className="space-y-2">
                                <input
                                  autoFocus
                                  value={editingRoom.room_number}
                                  onChange={(e) => setEditingRoom((current) => (current ? { ...current, room_number: e.target.value } : current))}
                                  onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveHostelRoom(room); if (e.key === 'Escape') setEditingRoom(null); }}
                                  aria-label="Room number"
                                  className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm text-slate-900"
                                />
                                <label className="flex items-center gap-2 text-xs text-slate-600">
                                  Beds
                                  <input
                                    type="number"
                                    min={Math.max(room.occupied_beds, 1)}
                                    value={editingRoom.total_beds}
                                    onChange={(e) => setEditingRoom((current) => (current ? { ...current, total_beds: Number(e.target.value) || 0 } : current))}
                                    onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveHostelRoom(room); if (e.key === 'Escape') setEditingRoom(null); }}
                                    className="w-16 rounded-md border border-slate-300 px-2 py-1 text-sm text-slate-900"
                                  />
                                </label>
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    disabled={savingRoom}
                                    onClick={() => void handleSaveHostelRoom(room)}
                                    className="rounded-lg bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                                  >
                                    {savingRoom ? 'Saving...' : 'Save'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingRoom(null)}
                                    className="rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                            <>
                            <div className="font-semibold text-slate-900">{room.room_number}</div>
                            <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                              <span>
                                {room.occupied_beds}/{room.total_beds}
                              </span>
                              <span className={`rounded-full px-2 py-0.5 font-semibold ${
                                isRoomFull(room) ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'
                              }`}>
                                {isRoomFull(room) ? 'FULL' : `${room.available_beds} free`}
                              </span>
                            </div>
                            <div className="mt-3 flex gap-2">
                              <button
                                type="button"
                                onClick={() => handleEditHostelRoom(hostel.id, room)}
                                className="rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteHostelRoom(hostel.id, room)}
                                className="rounded-lg bg-rose-100 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-200"
                              >
                                Delete
                              </button>
                            </div>
                            </>
                            )}
                          </div>
                        ))}
                      </div>
                      {hostel.rooms.length === 0 ? <p className="text-sm text-slate-500">No rooms added yet.</p> : null}
                      <div className="mt-4 grid gap-2 md:grid-cols-[1fr_120px_auto]">
                        <input
                          value={roomForms[String(hostel.id)]?.room_number || ''}
                          onChange={(e) =>
                            setRoomForms((current) => ({
                              ...current,
                              [String(hostel.id)]: {
                                ...(current[String(hostel.id)] || createInitialRoomForm()),
                                room_number: e.target.value,
                              },
                            }))
                          }
                          placeholder="Add room number"
                          className={inputClass}
                        />
                        <input
                          type="number"
                          min="1"
                          value={roomForms[String(hostel.id)]?.total_beds || 2}
                          onChange={(e) =>
                            setRoomForms((current) => ({
                              ...current,
                              [String(hostel.id)]: {
                                ...(current[String(hostel.id)] || createInitialRoomForm()),
                                total_beds: Number(e.target.value) || 0,
                              },
                            }))
                          }
                          placeholder="Beds"
                          className={inputClass}
                        />
                        <button type="button" onClick={() => handleAddHostelRoom(hostel.id)} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
                          Add Room
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}
              {!loading && hostels.length === 0 ? <p className="text-sm text-slate-500">No hostels created yet.</p> : null}
            </div>
          </section>
        </div>

        <section className="rounded-3xl bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold text-slate-900">Approval Queue</h2>
              <p className="text-sm text-slate-500">Student request approve karte hi seat count auto reduce ho jayega.</p>
            </div>
            <div className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">Pending {pendingRequests.length}</div>
          </div>
          <div className="mt-4 space-y-3">
            {pendingRequests.map((request) => {
              const selection = getMoveSelection(request);
              const selectedHostelId = selection.hostelId || String(request.hostel_id || '');
              const availableRooms = getHostelRooms(selectedHostelId);

              return (
                <div key={request.id} className="rounded-2xl border border-slate-200 p-4">
                  <p className="font-semibold text-slate-900">{request.student_name}</p>
                  <p className="text-sm text-slate-500">
                    Roll: {request.roll_number} | Batch: {request.batch} | Class: {[request.class_name, request.section].filter(Boolean).join(' | ') || '-'}
                  </p>
                  <p className="mt-1 text-sm text-slate-500">Reference: {request.reference_name || 'N/A'} | Contact: {request.reference_number || 'N/A'}</p>
                  {request.reference_remark ? <p className="mt-1 text-sm text-slate-500">Reference Detail: {request.reference_remark}</p> : null}
                  <p className="mt-1 text-sm text-slate-600">Requested Hostel: {request.hostel_name}</p>
                  {request.requested_notes ? <p className="mt-1 text-sm text-slate-500">Note: {request.requested_notes}</p> : null}
                  <div className="mt-3 grid gap-2 md:grid-cols-[1fr_1fr_auto_auto]">
                    <select
                      value={selection.hostelId || String(request.hostel_id)}
                      onChange={(e) => updateMoveSelection(request.id, 'hostelId', e.target.value)}
                      className={inputClass}
                    >
                      {hostels.map((hostel) => (
                        <option key={hostel.id} value={hostel.id}>
                          {hostel.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={selection.roomId}
                      onChange={(e) => updateMoveSelection(request.id, 'roomId', e.target.value)}
                      className={inputClass}
                    >
                      <option value="">Auto room</option>
                      {availableRooms.map((room) => (
                        <option key={room.id} value={room.id}>
                          {room.room_number} ({room.available_beds} free)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={approvingRequestId === request.id}
                      onClick={() => handleApproveRequest(request)}
                      className="rounded-lg bg-green-600 px-3 py-2 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50"
                    >
                      {approvingRequestId === request.id ? 'Allocating...' : 'Allocate'}
                    </button>
                    <button
                      type="button"
                      disabled={approvingRequestId === request.id}
                      onClick={() => handleRejectRequest(request.id)}
                      className="rounded-lg bg-rose-100 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-200 disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </div>
                  {availableRooms.length === 0 ? <p className="mt-3 text-sm text-rose-600">Is hostel me abhi koi room seat available nahi hai.</p> : null}
                </div>
              );
            })}
            {pendingRequests.length === 0 ? <p className="text-sm text-slate-500">{loading ? 'Loading requests...' : 'No pending hostel requests.'}</p> : null}
          </div>
        </section>

        <section className="rounded-3xl bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold text-slate-900">Active Allocations</h2>
              <p className="text-sm text-slate-500">Sirf active hostel allocations yahan dikhengi. Vacated ya rejected requests history me jayengi.</p>
            </div>
            <div className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">Active {activeAllocations.length}</div>
          </div>
          <div className="mt-4 space-y-3">
            {activeAllocations.map((request) => {
              const selection = getMoveSelection(request);
              const selectedHostelId = selection.hostelId || String(request.hostel_id || '');
              const availableRooms = getHostelRooms(selectedHostelId, request.room_id);
              return (
                <div key={request.id} className="rounded-2xl border border-slate-200 p-4">
                  <p className="font-semibold text-slate-900">{request.student_name}</p>
                  <p className="text-sm text-slate-500">
                    Current Hostel: {request.hostel_name} | Room: {request.current_room || request.room_number || 'Not assigned'} | Bed: {request.assigned_bed_label || 'N/A'}
                  </p>
                  <div className="mt-3 grid gap-2 md:grid-cols-[1fr_1fr_auto_auto]">
                    <select
                      value={selection.hostelId || String(request.hostel_id)}
                      onChange={(e) => updateMoveSelection(request.id, 'hostelId', e.target.value)}
                      className={inputClass}
                    >
                      {hostels.map((hostel) => (
                        <option key={hostel.id} value={hostel.id}>
                          {hostel.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={selection.roomId}
                      onChange={(e) => updateMoveSelection(request.id, 'roomId', e.target.value)}
                      className={inputClass}
                    >
                      <option value="">Auto room</option>
                      {availableRooms.map((room) => (
                        <option key={room.id} value={room.id}>
                          {room.room_number} ({room.available_beds} free)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      // Moving to the room the student is already in only rewrites the record.
                      disabled={approvingRequestId === request.id || (selectedHostelId === String(request.hostel_id) && selection.roomId === String(request.room_id || ''))}
                      title={selectedHostelId === String(request.hostel_id) && selection.roomId === String(request.room_id || '') ? 'Pick another hostel or room first' : undefined}
                      onClick={() => handleMoveAllocation(request)}
                      className="rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
                    >
                      {approvingRequestId === request.id ? 'Moving...' : 'Move Student'}
                    </button>
                    <button
                      type="button"
                      disabled={approvingRequestId === request.id}
                      onClick={() => handleVacateAllocation(request.id)}
                      className="rounded-lg bg-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-300 disabled:opacity-50"
                    >
                      Vacate
                    </button>
                  </div>
                </div>
              );
            })}
            {activeAllocations.length === 0 ? <p className="text-sm text-slate-500">{loading ? 'Loading allocations...' : 'No active hostel allocations.'}</p> : null}
          </div>
        </section>

        <section className="rounded-3xl bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold text-slate-900">Allocation History</h2>
              <p className="text-sm text-slate-500">Approved, vacated, aur rejected request trail yahan visible rahega.</p>
            </div>
            <div className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">History {allocationHistory.length}</div>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="text-slate-500">
                <tr>
                  <th className="pb-3 pr-4 font-medium">Student</th>
                  <th className="pb-3 pr-4 font-medium">Hostel</th>
                  <th className="pb-3 pr-4 font-medium">Room</th>
                  <th className="pb-3 pr-4 font-medium">Bed</th>
                  <th className="pb-3 pr-4 font-medium">Status</th>
                  <th className="pb-3 pr-4 font-medium">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {allocationHistory.map((request) => (
                  <tr key={`history-${request.id}`}>
                    <td className="py-3 pr-4">
                      <div className="font-medium text-slate-900">{request.student_name}</div>
                      <div className="text-xs text-slate-500">{request.roll_number || 'No roll number'}</div>
                    </td>
                    <td className="py-3 pr-4 text-slate-700">{request.hostel_name || '-'}</td>
                    <td className="py-3 pr-4 text-slate-700">{request.current_room || request.room_number || '-'}</td>
                    <td className="py-3 pr-4 text-slate-700">{request.assigned_bed_label || '-'}</td>
                    <td className="py-3 pr-4">
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-slate-700">
                        {getHistoryStatusLabel(request)}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-slate-500">
                      {formatDateTime(request.vacated_at || request.reviewed_at || request.requested_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {allocationHistory.length === 0 ? <p className="text-sm text-slate-500">{loading ? 'Loading history...' : 'No allocation history yet.'}</p> : null}
          </div>
        </section>

        <section className="rounded-3xl bg-white p-6 shadow-sm">
          <h2 className="text-xl font-semibold text-slate-900">Reports</h2>
          <p className="text-sm text-slate-500">Hostel occupancy, allocation, aur vacancy reports yahan se dekhein aur export karein.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {(['occupancy', 'allocation', 'vacancy'] as const).map((rt) => (
              <button
                key={rt}
                type="button"
                onClick={() => { setReportType(rt); setReportData(null); setReportError(''); }}
                className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
                  reportType === rt
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {rt === 'occupancy' ? 'Occupancy' : rt === 'allocation' ? 'Allocation' : 'Vacancy'}
              </button>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={handleLoadReport}
              disabled={reportLoading}
              className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {reportLoading ? 'Loading...' : `Load ${reportType.charAt(0).toUpperCase() + reportType.slice(1)} Report`}
            </button>
            <button type="button" onClick={() => handleExportReport('pdf')} className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700">PDF</button>
            <button type="button" onClick={() => handleExportReport('excel')} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700">Excel</button>
            <button type="button" onClick={() => handleExportReport('csv')} className="rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700">CSV</button>
          </div>
          {reportError ? <p className="mt-3 text-sm text-rose-600">{reportError}</p> : null}
          {reportData && reportData.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-slate-500">
                  <tr>
                    {Object.keys(reportData[0]).map((key) => (
                      <th key={key} className="pb-3 pr-4 font-medium capitalize">{key.replace(/_/g, ' ')}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reportData.map((row, idx) => (
                    <tr key={idx} className={String(row.hostel_name) === 'GRAND TOTAL' ? 'bg-slate-100 font-semibold' : ''}>
                      {Object.keys(reportData[0]).map((key) => (
                        <td key={key} className="py-2.5 pr-4 text-slate-700">{String(row[key] ?? '')}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-slate-400">Total records: {reportData.length}</p>
            </div>
          ) : reportData && reportData.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No records found for this report.</p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
