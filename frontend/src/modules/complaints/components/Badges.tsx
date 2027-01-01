import { priorityBadgeClass, priorityLabel, statusBadgeClass, statusLabel, ticketTypeLabel, typeBadgeClass } from '../utils';

type BadgeProps = {
  value: string | null | undefined;
};

export function TicketTypeBadge({ value }: BadgeProps) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${typeBadgeClass(value)}`}>
      {ticketTypeLabel(value)}
    </span>
  );
}

export function TicketStatusBadge({ value }: BadgeProps) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(value)}`}>
      {statusLabel(value)}
    </span>
  );
}

export function TicketPriorityBadge({ value }: BadgeProps) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${priorityBadgeClass(value)}`}>
      {priorityLabel(value)}
    </span>
  );
}
