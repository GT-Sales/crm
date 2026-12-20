'use client';

import { ReportSettings } from '../../../components/report-settings';
import { useStaffSession } from '../../../components/staff-session-provider';

export default function CentralSettingsPage() {
  const { accessToken } = useStaffSession();
  return accessToken ? <ReportSettings token={accessToken} /> : null;
}
