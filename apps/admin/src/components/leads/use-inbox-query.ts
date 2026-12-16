'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { CUSTOM_PROPERTY_KEY_PREFIX } from '@gt-sales/contracts';

import { LEAD_SEARCH_OPENED, peekLeadSearch, takeLeadSearch } from '../../lib/lead-search-handoff';
import type { usePropertyModel } from '../properties/use-property-model';
import { legacySearchParam, parseInboxQuery, type InboxQuery } from './inbox-query';
import { useStableValue } from './inbox-url';

export function useInboxQuery(properties: ReturnType<typeof usePropertyModel>) {
  const searchParams = useSearchParams();
  const urlKey = searchParams.toString();
  const catalog = properties.catalog;
  const parsedQuery = useMemo(
    () => parseInboxQuery(new URLSearchParams(urlKey), catalog),
    [urlKey, catalog],
  );
  // Every parse builds new `where` and `cols` arrays; keep the old ones while
  // their content is the same, so opening a panel does not reload the list.
  const where = useStableValue(parsedQuery.where);
  const columns = useStableValue(parsedQuery.columns);
  // The search is page state, never in the address (#83). It starts from a
  // search handed over by Ctrl/Cmd K, or from an old link's `?q=`, which the
  // effect below takes out of the address.
  const [searchTerm, setSearchTerm] = useState<string | undefined>(
    () => peekLeadSearch() ?? legacySearchParam(searchParams),
  );
  useEffect(() => {
    const opened = () => {
      const term = takeLeadSearch();
      if (term !== undefined) setSearchTerm(term.trim().slice(0, 100) || undefined);
    };
    opened();
    window.addEventListener(LEAD_SEARCH_OPENED, opened);
    return () => window.removeEventListener(LEAD_SEARCH_OPENED, opened);
  }, []);
  const query = useMemo<InboxQuery>(
    () => ({ ...parsedQuery, where, columns, ...(searchTerm ? { q: searchTerm } : {}) }),
    [parsedQuery, where, columns, searchTerm],
  );
  // A link naming a custom property can only be read once the site's
  // catalogue is here; until then the list waits rather than load without it.
  const catalogSettled = properties.model !== undefined || properties.error !== undefined;
  const waitingForCatalog =
    !catalogSettled &&
    ['where', 'cols', 'columns', 'sort'].some((name) =>
      (searchParams.get(name) ?? '').includes(CUSTOM_PROPERTY_KEY_PREFIX),
    );

  return { query, urlKey, catalogSettled, waitingForCatalog, setSearchTerm };
}
