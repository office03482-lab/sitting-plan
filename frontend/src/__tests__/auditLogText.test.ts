import { describe, expect, it } from 'vitest';
import { actionTone, areaLabel, auditDetails, auditSubject, describeAction } from '@/utils/auditLogText';

const log = (action: string, payload: Record<string, unknown> = {}) => ({ action, payload });

describe('audit log text', () => {
  it('uses the saved label when there is one', () => {
    expect(describeAction(log('permission.removed', { action_label: 'Permission Removed' }))).toBe('Permission Removed');
  });
  it('turns action codes into plain words', () => {
    expect(describeAction(log('online_tests.test_questions.soft_deleted'))).toBe('Test question deleted');
    expect(describeAction(log('online_tests.tests.updated'))).toBe('Test updated');
    expect(describeAction(log('online_tests.test_created'))).toBe('Test created');
    expect(describeAction(log('account.created'))).toBe('Account created');
    expect(describeAction(log('platform.onboarding.started'))).toBe('Onboarding started');
  });
  it('colours by what happened', () => {
    expect(actionTone('account.created')).toBe('created');
    expect(actionTone('permission.removed')).toBe('removed');
    expect(actionTone('password.reset')).toBe('security');
    expect(actionTone('online_tests.tests.updated')).toBe('updated');
  });
  it('names the person or record and hides ids', () => {
    const entry = log('permission.removed', {
      entity_name: 'Kushal Verma',
      username: 'STFEMP2500049',
      profile_id: 'bfb07b38-706b-4272-a3b5-3f1c96aa0000',
      permission_key: 'edupay.students',
      action_label: 'Permission Removed',
      is_active: true,
      batch_id: null,
    });
    expect(auditSubject(entry)).toBe('Kushal Verma');
    expect(auditDetails(entry)).toEqual([
      { label: 'Username', value: 'STFEMP2500049' },
      { label: 'Permission key', value: 'edupay.students' },
    ]);
  });
  it('gives areas readable names', () => {
    expect(areaLabel('account_security')).toBe('Accounts & security');
    expect(areaLabel(null)).toBe('General');
    expect(areaLabel('some_new_area')).toBe('Some new area');
  });
});
