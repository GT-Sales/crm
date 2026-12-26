import type { FlowStepKind } from '@gt-sales/contracts';
import {
  ArrowRightLeftIcon,
  BellIcon,
  CalendarClockIcon,
  ClockIcon,
  HourglassIcon,
  ListTodoIcon,
  MailIcon,
  MailPlusIcon,
  PencilLineIcon,
  SendIcon,
  SplitIcon,
  UserPlusIcon,
  type LucideIcon,
} from 'lucide-react';

export const STEP_ICONS: Readonly<Record<FlowStepKind, LucideIcon>> = {
  write_email: MailPlusIcon,
  send_email: MailIcon,
  notify_staff: BellIcon,
  create_task: ListTodoIcon,
  assign_lead: UserPlusIcon,
  update_lead: PencilLineIcon,
  send_data: SendIcon,
  wait: ClockIcon,
  wait_until: CalendarClockIcon,
  wait_for: HourglassIcon,
  move_campaign: ArrowRightLeftIcon,
  if_else: SplitIcon,
};
