import {
  noAnswerCampaign,
  offerCampaign,
  untilInstalledCampaign,
  type FlowCatalogResponse,
} from '@gt-sales/contracts';
import { PhoneMissedIcon, TagIcon, TruckIcon } from 'lucide-react';

import { catalogLeadTypes, usedLeadTypes } from './lead-type-choices';
import type { Recipe } from './recipes';

/** The website's lead types that have `stage`; the ones it gets first. */
function typesWith(catalog: FlowCatalogResponse | undefined, stage: string) {
  const used = usedLeadTypes(catalog);
  return catalogLeadTypes(catalog)
    .filter((type) => !used || used.includes(type.key))
    .filter((type) => type.stages.some((entry) => entry.key === stage));
}
const stageOf = (types: ReturnType<typeof typesWith>, stage: string) =>
  types[0]?.stages.find((entry) => entry.key === stage)?.key ?? null;

/** Every lead type the website gets: a tag says itself which leads it is for. */
const siteTypes = (catalog: FlowCatalogResponse | undefined) => {
  const used = usedLeadTypes(catalog);
  return catalogLeadTypes(catalog)
    .map((type) => type.key)
    .filter((key) => !used || used.includes(key));
};

/** The website's date detail whose name says `word`: "Delivery date", "Installation date". */
const dateNamed = (catalog: FlowCatalogResponse | undefined, word: RegExp) =>
  catalog?.properties.find((entry) => entry.kind === 'date' && word.test(entry.label))?.key ?? null;

/** Ready-made email sequences. Everything can be changed before it is turned on. */
export const CAMPAIGN_RECIPES: readonly Recipe[] = [
  {
    id: 'campaign-no-answer',
    icon: PhoneMissedIcon,
    title: 'Didn’t answer',
    hint: 'Starts with the tag “No answer”: 4 emails over 10 days for customers you could not reach, then a call task.',
    build: (catalog) => noAnswerCampaign({ leadTypes: siteTypes(catalog) }),
  },
  {
    id: 'campaign-until-installed',
    icon: TruckIcon,
    title: 'Converted until installed',
    hint: 'Sign the agreement, then emails around the delivery or installation date.',
    fits: (catalog) => typesWith(catalog, 'installed').length > 0,
    build: (catalog) => {
      const types = typesWith(catalog, 'installed');
      return untilInstalledCampaign({
        leadType: types[0]?.key ?? null,
        wonStage: stageOf(types, 'won'),
        installedStage: stageOf(types, 'installed'),
        deliveryKey: dateNamed(catalog, /deliver/i),
        installationKey: dateNamed(catalog, /install/i),
      });
    },
  },
  {
    id: 'campaign-offer',
    icon: TagIcon,
    title: 'Offer',
    hint: 'Starts with the tag “Offer”: one email, which you write.',
    build: (catalog) => offerCampaign({ leadTypes: siteTypes(catalog) }),
  },
];
