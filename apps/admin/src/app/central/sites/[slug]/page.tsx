import { CentralSites } from '../../../../components/central-sites';

export default async function SiteDetail({ params }: { params: Promise<{ slug: string }> }) {
  return <CentralSites slug={(await params).slug} />;
}
