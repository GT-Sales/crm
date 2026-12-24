import { Suspense } from 'react';

import { CentralStaffActivity } from '../../../../components/central-staff-activity';

export default function CentralStaffActivityPage() {
  return (
    <Suspense>
      <CentralStaffActivity />
    </Suspense>
  );
}
