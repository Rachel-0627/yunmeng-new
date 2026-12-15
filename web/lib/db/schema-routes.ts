import { pgTable,uuid,text,integer,jsonb,timestamp,uniqueIndex } from 'drizzle-orm/pg-core'
import { models,productGroupSettings } from './schema-models'
import { modelPublishChecks } from './schema-publish'
import type { RouteConfig } from '../gateway/route-types'
/** 每个模型与产品分组仅一条当前绑定；历史配置版本只追加。 */
export const modelRoutes=pgTable('model_routes',{
 id:uuid('id').primaryKey().defaultRandom(),
 modelRowId:uuid('model_row_id').notNull().references(()=>models.id),
 productGroup:text('product_group').notNull().references(()=>productGroupSettings.groupId),
 revision:integer('revision').notNull().default(1),
 priceVersion:integer('price_version').notNull(),
 config:jsonb('config').$type<RouteConfig>().notNull(),
 checkId:uuid('check_id').references(()=>modelPublishChecks.id),
 status:text('status').notNull().default('draft'),
 actorId:text('actor_id').notNull(),
 updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex('model_routes_model_group_uq').on(t.modelRowId,t.productGroup)])
export const modelRouteHistory=pgTable('model_route_history',{
 id:uuid('id').primaryKey().defaultRandom(),
 bindingId:uuid('binding_id').notNull().references(()=>modelRoutes.id),
 revision:integer('revision').notNull(),
 priceVersion:integer('price_version').notNull(),
 config:jsonb('config').$type<RouteConfig>().notNull(),
 checkId:uuid('check_id'),
 status:text('status').notNull(),
 actorId:text('actor_id').notNull(),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex('model_route_history_version_uq').on(t.bindingId,t.revision)])
