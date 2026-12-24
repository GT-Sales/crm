import { CentralPlans } from '../../../components/central-plans';

/** `?show=unpriced` (the overview links with it) opens on active plans without a price. */
export default async function CentralPlansPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string | string[] }>;
}) {
  return <CentralPlans unpriced={(await searchParams).show === 'unpriced'} />;
}
