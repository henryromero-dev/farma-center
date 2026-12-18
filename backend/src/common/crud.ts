import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Type } from '@nestjs/common';
import { z } from 'zod';
import { assertBranch, auth, branchWhere, db, must, page } from './db.js';
import { id, paging, Perm } from './http.js';

export interface CrudConfig {
  path: string;
  model: string;
  permission: string;
  shape: z.ZodRawShape;
  search?: string[];
  filters?: string[];
  refs?: Record<string, string>;
  branchScoped?: boolean;
  include?: object;
  beforeCreate?: (data: any) => Promise<void>;
  beforeUpdate?: (data: any, row: any) => Promise<void>;
  beforeDelete?: (row: any) => Promise<void>;
}

export function crudController(config: CrudConfig): Type<unknown> {
  const { model, branchScoped } = config;
  const read = `${config.permission}:read`;
  const write = `${config.permission}:write`;
  const create = z.strictObject(config.shape);
  const update = create.partial();
  const query = z.object({
    ...paging,
    q: z.string().trim().max(100).optional(),
    ...Object.fromEntries((config.filters ?? []).map((f) => [f, id.optional()])),
  });
  const table = () => (db() as any)[model];

  async function checkRefs(data: Record<string, any>) {
    for (const [column, target] of Object.entries(config.refs ?? {})) {
      if (data[column]) await must(target, data[column], true);
    }
  }

  async function load(rowId: string) {
    const row = await must(model, rowId);
    if (branchScoped) assertBranch(row.branch_id);
    return row;
  }

  @Controller(config.path)
  class CrudController {
    @Get()
    @Perm(read, { anyBranch: true })
    list(@Query({ schema: query }) params: any) {
      const where: any = { deleted_at: null };
      for (const f of config.filters ?? []) if (params[f]) where[f] = params[f];
      if (branchScoped) where.branch_id = branchWhere(params.branch_id);
      if (params.q && config.search) {
        where.OR = config.search.map((f) => ({ [f]: { contains: params.q, mode: 'insensitive' } }));
      }
      return page(model, where, params, config.include && { include: config.include });
    }

    @Get(':id')
    @Perm(read, { anyBranch: true })
    get(@Param('id', ParseUUIDPipe) rowId: string) {
      return load(rowId);
    }

    @Post()
    @Perm(write, { anyBranch: branchScoped })
    async create(@Body({ schema: create }) data: any) {
      if (branchScoped) assertBranch(data.branch_id);
      await checkRefs(data);
      await config.beforeCreate?.(data);
      return table().create({ data: { ...data, tenant_id: auth().tenantId } });
    }

    @Patch(':id')
    @Perm(write, { anyBranch: branchScoped })
    async update(@Param('id', ParseUUIDPipe) rowId: string, @Body({ schema: update }) data: any) {
      const row = await load(rowId);
      if (branchScoped && data.branch_id) assertBranch(data.branch_id);
      await checkRefs(data);
      await config.beforeUpdate?.(data, row);
      return table().update({ where: { id: rowId }, data });
    }

    @Delete(':id')
    @HttpCode(204)
    @Perm(write, { anyBranch: branchScoped })
    async remove(@Param('id', ParseUUIDPipe) rowId: string) {
      const row = await load(rowId);
      await config.beforeDelete?.(row);
      await table().update({ where: { id: rowId }, data: { deleted_at: new Date() } });
    }
  }

  Object.defineProperty(CrudController, 'name', { value: `${model}_controller` });
  return CrudController;
}
