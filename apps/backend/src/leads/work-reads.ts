import type { DatabaseClient } from '@gt-sales/db';
import {
  leadTypeEntry,
  type LeadAssigneeFilter,
  type LeadDetail,
  type LeadPropertyFilter,
  type PropertyCatalog,
} from '@gt-sales/contracts';
import type { Scope } from '../tenant-scope.js';
import { loadPropertyCatalog } from '../properties/catalog.js';
import type { LeadFilters } from './lead-filters.js';
import { selectLeadWithWork } from './lead-work-queries.js';
import {
  selectLeadBoard,
  selectLeadDetail,
  selectLeadStats,
  selectLeadSummary,
  selectLeadSources,
  selectUsedProperties,
} from './staff-queries.js';

/** Read paths require only the caller's scoped transaction, never mail or job setup. */
export class LeadReads {
  constructor(protected readonly database: Pick<DatabaseClient, 'withTenantTx'>) {}

  summary(input: Scope & { dueBy?: string; usedProperties?: boolean }) {
    return this.database.withTenantTx(input, async (tx) => {
      if (!input.usedProperties) return selectLeadSummary(tx, input.dueBy);
      const [summary, used, sources] = await Promise.all([
        selectLeadSummary(tx, input.dueBy),
        selectUsedProperties(tx),
        selectLeadSources(tx),
      ]);
      return {
        ...summary,
        types: summary.types.map((entry) => ({
          ...entry,
          usedProperties: used.get(entry.leadType) ?? [],
          sources: sources.get(entry.leadType) ?? [],
        })),
      };
    });
  }

  stats(input: Scope & { leadType: string; days?: number }) {
    const lost = leadTypeEntry(input.leadType)?.outcomes?.lost.stages ?? [];
    return this.database.withTenantTx(input, (tx) =>
      selectLeadStats(tx, { leadType: input.leadType, days: input.days, lost }),
    );
  }

  board(
    input: Scope & {
      leadType: string;
      assignee?: LeadAssigneeFilter;
      search?: string;
      importBatchId?: string;
      where?: readonly LeadPropertyFilter[];
      catalog: PropertyCatalog;
    },
    perStage: number,
  ) {
    const filters: LeadFilters & { leadType: string } = {
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      leadType: input.leadType,
      assignee: input.assignee,
      search: input.search,
      importBatchId: input.importBatchId,
      where: input.where,
      catalog: input.catalog,
    };
    return this.database.withTenantTx(input, (tx) => selectLeadBoard(tx, filters, perStage));
  }

  getLead(input: Scope & { leadId: string; includeWork: boolean; catalog?: PropertyCatalog }) {
    return this.database.withTenantTx(input, async (tx) => {
      // In this transaction rather than one of its own before it, which costs
      // three more round trips to the database (begin, context, commit).
      const catalog = input.catalog ?? (await loadPropertyCatalog(tx));
      if (input.includeWork) {
        return selectLeadWithWork(tx, input.workspaceId, input.leadId, catalog);
      }
      const detail = await selectLeadDetail(tx, input.workspaceId, input.leadId, catalog);
      if (!detail) return undefined;
      // Custom values and the order travel with contact visibility, as the form does.
      const { customValues: _customValues, order: _order, ...rest } = detail;
      const lead: LeadDetail = rest;
      return {
        lead,
        activities: [],
        tasks: [],
        related: [],
        identities: [],
        documents: [],
        changeRequest: null,
      };
    });
  }
}
