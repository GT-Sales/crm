import type { FlowStepKind } from '@gt-sales/contracts';
import {
  BellIcon,
  ClockIcon,
  ListTodoIcon,
  MailIcon,
  PencilLineIcon,
  SendIcon,
  SplitIcon,
  UserPlusIcon,
  type LucideIcon,
} from 'lucide-react';

export const STEP_ICONS: Readonly<Record<FlowStepKind, LucideIcon>> = {
  send_email: MailIcon,
  notify_staff: BellIcon,
  create_task: ListTodoIcon,
  assign_lead: UserPlusIcon,
  update_lead: PencilLineIcon,
  send_data: SendIcon,
  wait: ClockIcon,
  if_else: SplitIcon,
};
