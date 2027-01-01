import axios from 'axios';

import { runtimeConfig } from '@lib/runtimeConfig';
import { getRegisteredActiveSessionKey, getStoredDeviceId } from '@services/api';
import { usePlatformAdminSchoolStore } from '@store/platformAdminSchool';
import type {
  AudienceOptionsResponse,
  AuditLogResponse,
  Campaign,
  CampaignListResponse,
  CampaignPayload,
  EventPayload,
  InboxResponse,
  MeResponse,
  PreferencesResponse,
  PushPublicKeyResponse,
  PushSubscriptionPayload,
  TemplateItem,
  TemplatePayload,
} from './types';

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

const notificationAxios = axios.create({
  baseURL: runtimeConfig.apiUrl || import.meta.env.VITE_API_URL || '/api',
  timeout: 30000,
});

notificationAxios.interceptors.request.use((config) => {
  const headers = (config.headers ?? {}) as Record<string, unknown>;
  config.headers = headers as typeof config.headers;
  const params =
    config.params && typeof config.params === 'object' && !Array.isArray(config.params)
      ? (config.params as Record<string, unknown>)
      : {};
  config.params = params;

  const token =
    localStorage.getItem('auth_token')
    || localStorage.getItem('token')
    || localStorage.getItem('access_token');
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

export const notificationApi = {
  async getMe(): Promise<MeResponse> {
    const { data } = await notificationAxios.get<MeResponse>('/notifications/me');
    return data;
  },

  async getInbox(params: { limit?: number; before?: string | null; unread_only?: boolean } = {}): Promise<InboxResponse> {
    const { data } = await notificationAxios.get<InboxResponse>('/notifications/inbox', {
      params: {
        limit: params.limit ?? 20,
        before: params.before || undefined,
        unread_only: params.unread_only ? true : undefined,
      },
    });
    return data;
  },

  async getUnreadCount(): Promise<{ unread_count: number }> {
    const { data } = await notificationAxios.get<{ unread_count: number }>('/notifications/inbox/unread-count');
    return data;
  },

  async markRead(recipientId: string): Promise<{ updated: boolean; unread_count: number }> {
    const { data } = await notificationAxios.post<{ updated: boolean; unread_count: number }>(
      `/notifications/inbox/${encodeURIComponent(recipientId)}/read`
    );
    return data;
  },

  async markAllRead(): Promise<{ updated: number; unread_count: number }> {
    const { data } = await notificationAxios.post<{ updated: number; unread_count: number }>(
      '/notifications/inbox/read-all'
    );
    return data;
  },

  async getPreferences(): Promise<PreferencesResponse> {
    const { data } = await notificationAxios.get<PreferencesResponse>('/notifications/preferences');
    return data;
  },

  async updatePreferences(
    preferences: Array<{ category: string; in_app_enabled: boolean; push_enabled: boolean }>
  ): Promise<PreferencesResponse> {
    const { data } = await notificationAxios.put<PreferencesResponse>('/notifications/preferences', {
      preferences,
    });
    return data;
  },

  async getPushPublicKey(): Promise<PushPublicKeyResponse> {
    const { data } = await notificationAxios.get<PushPublicKeyResponse>('/notifications/push/public-key');
    return data;
  },

  async savePushSubscription(payload: PushSubscriptionPayload): Promise<Record<string, unknown>> {
    const { data } = await notificationAxios.post<Record<string, unknown>>(
      '/notifications/push/subscriptions',
      payload
    );
    return data;
  },

  async unsubscribePush(endpoint: string): Promise<Record<string, unknown>> {
    const { data } = await notificationAxios.post<Record<string, unknown>>(
      '/notifications/push/subscriptions/unsubscribe',
      { endpoint }
    );
    return data;
  },

  async listCampaigns(params: { status?: string; limit?: number; offset?: number } = {}): Promise<CampaignListResponse> {
    const { data } = await notificationAxios.get<CampaignListResponse>('/notifications/campaigns', {
      params: {
        status: params.status || undefined,
        limit: params.limit ?? 20,
        offset: params.offset ?? 0,
      },
    });
    return data;
  },

  async getCampaign(campaignId: string): Promise<Campaign> {
    const { data } = await notificationAxios.get<Campaign>(
      `/notifications/campaigns/${encodeURIComponent(campaignId)}`
    );
    return data;
  },

  async createCampaign(payload: CampaignPayload): Promise<Campaign> {
    const { data } = await notificationAxios.post<Campaign>('/notifications/campaigns', payload);
    return data;
  },

  async updateCampaign(campaignId: string, payload: Partial<CampaignPayload>): Promise<Campaign> {
    const { data } = await notificationAxios.patch<Campaign>(
      `/notifications/campaigns/${encodeURIComponent(campaignId)}`,
      payload
    );
    return data;
  },

  async publishCampaign(campaignId: string): Promise<Campaign> {
    const { data } = await notificationAxios.post<Campaign>(
      `/notifications/campaigns/${encodeURIComponent(campaignId)}/publish`
    );
    return data;
  },

  async cancelCampaign(campaignId: string): Promise<Campaign> {
    const { data } = await notificationAxios.post<Campaign>(
      `/notifications/campaigns/${encodeURIComponent(campaignId)}/cancel`
    );
    return data;
  },

  async retryCampaign(campaignId: string): Promise<Campaign> {
    const { data } = await notificationAxios.post<Campaign>(
      `/notifications/campaigns/${encodeURIComponent(campaignId)}/retry`
    );
    return data;
  },

  async getAudienceOptions(): Promise<AudienceOptionsResponse> {
    const { data } = await notificationAxios.get<AudienceOptionsResponse>('/notifications/recipients/options');
    return data;
  },

  async listTemplates(): Promise<{ items: TemplateItem[] }> {
    const { data } = await notificationAxios.get<{ items: TemplateItem[] }>('/notifications/templates');
    return data;
  },

  async createTemplate(payload: TemplatePayload): Promise<TemplateItem> {
    const { data } = await notificationAxios.post<TemplateItem>('/notifications/templates', payload);
    return data;
  },

  async updateTemplate(templateId: string, payload: Partial<TemplatePayload>): Promise<TemplateItem> {
    const { data } = await notificationAxios.put<TemplateItem>(
      `/notifications/templates/${encodeURIComponent(templateId)}`,
      payload
    );
    return data;
  },

  async listAuditLogs(params: { action?: string; limit?: number; offset?: number } = {}): Promise<AuditLogResponse> {
    const { data } = await notificationAxios.get<AuditLogResponse>('/notifications/audit-logs', {
      params: {
        action: params.action || undefined,
        limit: params.limit ?? 50,
        offset: params.offset ?? 0,
      },
    });
    return data;
  },

  async ingestEvent(payload: EventPayload): Promise<Record<string, unknown>> {
    const { data } = await notificationAxios.post<Record<string, unknown>>('/notifications/events', payload);
    return data;
  },
};

export default notificationApi;
