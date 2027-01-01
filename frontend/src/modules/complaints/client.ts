import axios from 'axios';

import { runtimeConfig } from '@lib/runtimeConfig';
import { getRegisteredActiveSessionKey, getStoredDeviceId } from '@services/api';
import { usePlatformAdminSchoolStore } from '@store/platformAdminSchool';
import type {
  AdminTicketListResponse,
  AdminTicketsParams,
  Attachment,
  ComplaintsMeta,
  MessageCreatePayload,
  MessageCreateResponse,
  MyTicketsParams,
  StaffListResponse,
  StaffPermissionResponse,
  TicketCreatePayload,
  TicketDetail,
  TicketListResponse,
} from './types';
import { attachmentFileNameFromDisposition } from './utils';

const readStoredUser = (): Record<string, unknown> | null => {
  try {
    const raw = localStorage.getItem('user');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const resolveSchoolId = (): string | null => {
  try {
    const scoped = usePlatformAdminSchoolStore.getState().activeSchoolId;
    if (typeof scoped === 'string' && scoped.trim()) return scoped.trim();
  } catch {
    // ignore store read failures
  }
  const user = readStoredUser();
  const candidate = String(user?.school_id || user?.default_school_id || '').trim();
  return candidate && candidate !== '1' ? candidate : null;
};

const complaintAxios = axios.create({
  baseURL: runtimeConfig.apiUrl || import.meta.env.VITE_API_URL || '/api',
  timeout: 30000,
});

complaintAxios.interceptors.request.use((config) => {
  const headers = (config.headers ?? {}) as Record<string, unknown>;
  config.headers = headers as typeof config.headers;
  const params =
    config.params && typeof config.params === 'object' && !Array.isArray(config.params)
      ? (config.params as Record<string, unknown>)
      : {};
  config.params = params;

  const token =
    localStorage.getItem('auth_token') ||
    localStorage.getItem('token') ||
    localStorage.getItem('access_token');
  if (token) headers.Authorization = `Bearer ${token}`;
  const activeSessionKey = getRegisteredActiveSessionKey();
  if (activeSessionKey) headers['X-Active-Session'] = activeSessionKey;
  headers['X-Device-Id'] = getStoredDeviceId();

  const resolvedSchoolId = resolveSchoolId();
  if (resolvedSchoolId) {
    params.school_id = resolvedSchoolId;
  } else if (token && String(params.school_id ?? '').trim() === '1') {
    delete params.school_id;
  }
  return config;
});

const compactParams = (params: Record<string, unknown>): Record<string, unknown> => {
  const cleaned: Record<string, unknown> = {};
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    cleaned[key] = value;
  });
  return cleaned;
};

export const complaintApi = {
  async getMeta(): Promise<ComplaintsMeta> {
    const { data } = await complaintAxios.get<ComplaintsMeta>('/complaints/meta');
    return data;
  },

  async createTicket(payload: TicketCreatePayload): Promise<TicketDetail> {
    const { data } = await complaintAxios.post<TicketDetail>('/complaints/tickets', payload);
    return data;
  },

  async listMyTickets(params: MyTicketsParams = {}): Promise<TicketListResponse> {
    const { data } = await complaintAxios.get<TicketListResponse>('/complaints/tickets/mine', {
      params: compactParams({
        ticket_type: params.ticket_type,
        status: params.status,
        search: params.search,
        limit: params.limit,
        offset: params.offset,
      }),
    });
    return data;
  },

  async listAssignedTickets(params: { ticket_type?: string; status?: string } = {}): Promise<TicketListResponse> {
    const { data } = await complaintAxios.get<TicketListResponse>('/complaints/tickets/assigned', {
      params: compactParams({
        ticket_type: params.ticket_type,
        status: params.status,
      }),
    });
    return data;
  },

  async listAdminTickets(params: AdminTicketsParams = {}): Promise<AdminTicketListResponse> {
    const { data } = await complaintAxios.get<AdminTicketListResponse>('/complaints/tickets/admin', {
      params: compactParams({
        ticket_type: params.ticket_type,
        status: params.status,
        category: params.category,
        priority: params.priority,
        role: params.role,
        assigned_to: params.assigned_to,
        unassigned: params.unassigned ? true : undefined,
        overdue: params.overdue ? true : undefined,
        search: params.search,
        date_from: params.date_from,
        date_to: params.date_to,
        limit: params.limit,
        offset: params.offset,
      }),
    });
    return data;
  },

  async getTicket(ticketId: string): Promise<TicketDetail> {
    const { data } = await complaintAxios.get<TicketDetail>(
      `/complaints/tickets/${encodeURIComponent(ticketId)}`
    );
    return data;
  },

  async addMessage(ticketId: string, payload: MessageCreatePayload): Promise<MessageCreateResponse> {
    const { data } = await complaintAxios.post<MessageCreateResponse>(
      `/complaints/tickets/${encodeURIComponent(ticketId)}/messages`,
      payload
    );
    return data;
  },

  async updateStatus(ticketId: string, status: string): Promise<TicketDetail> {
    const { data } = await complaintAxios.post<TicketDetail>(
      `/complaints/tickets/${encodeURIComponent(ticketId)}/status`,
      { status }
    );
    return data;
  },

  async assignTicket(ticketId: string, staffProfileId: string): Promise<TicketDetail> {
    const { data } = await complaintAxios.post<TicketDetail>(
      `/complaints/tickets/${encodeURIComponent(ticketId)}/assign`,
      { staff_profile_id: staffProfileId }
    );
    return data;
  },

  async unassignTicket(ticketId: string): Promise<TicketDetail> {
    const { data } = await complaintAxios.post<TicketDetail>(
      `/complaints/tickets/${encodeURIComponent(ticketId)}/unassign`
    );
    return data;
  },

  async takeOverTicket(ticketId: string): Promise<TicketDetail> {
    const { data } = await complaintAxios.post<TicketDetail>(
      `/complaints/tickets/${encodeURIComponent(ticketId)}/take-over`
    );
    return data;
  },

  async getStaff(): Promise<StaffListResponse> {
    const { data } = await complaintAxios.get<StaffListResponse>('/complaints/admin/staff');
    return data;
  },

  async setStaffPermission(profileId: string, canHandle: boolean): Promise<StaffPermissionResponse> {
    const { data } = await complaintAxios.post<StaffPermissionResponse>(
      `/complaints/admin/staff/${encodeURIComponent(profileId)}/permission`,
      { can_handle: canHandle }
    );
    return data;
  },

  async downloadAttachment(attachment: Attachment): Promise<{ blob: Blob; fileName: string }> {
    const response = await complaintAxios.get<Blob>(
      `/complaints/attachments/${encodeURIComponent(attachment.id)}`,
      { responseType: 'blob' }
    );
    const fileName = attachmentFileNameFromDisposition(
      response.headers['content-disposition'] as string | undefined,
      attachment.file_name
    );
    return { blob: response.data, fileName };
  },
};

export default complaintApi;
