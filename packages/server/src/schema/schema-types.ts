export interface SchemaWarning {
  code: 'MISSING_FK_INDEX';
  table: string;
  columns: string[];
  referencedTable: string;
  message: string;
}

export interface ColumnSchema {
  name: string;
  dataType: string; // information_schema / pg_type category e.g. 'bigint', 'integer', 'text', 'jsonb', 'timestamp with time zone', 'USER-DEFINED'
  udtName: string; // e.g. 'int8', 'int4', 'varchar', 'uuid', 'timestamptz', 'jsonb', 'geometry'
  jsonType: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array';
  isNullable: boolean;
  hasDefault: boolean;
  isPrimaryKey: boolean;
  isSystem?: boolean;
  isEnum: boolean;
  enumValues?: string[];
  isLargeInteger: boolean; // true for int8 / bigserial / numeric integers serialized as string
}

export interface ForeignKeyMetadata {
  constraintName: string;
  columns: string[];
  referencedTable: string;
  referencedColumns: string[];
  hasCoveringIndex: boolean;
}

export type RelationKind = 'many-to-one' | 'one-to-many' | 'many-to-many' | 'polymorphic';

export interface ManyToOneRelation {
  kind: 'many-to-one';
  name: string;
  sourceTable: string;
  sourceColumn: string;
  targetTable: string;
  targetColumn: string;
}

export interface OneToManyRelation {
  kind: 'one-to-many';
  name: string;
  sourceTable: string;
  sourceColumn: string;
  targetTable: string;
  targetColumn: string;
}

export interface ManyToManyRelation {
  kind: 'many-to-many';
  name: string;
  sourceTable: string;
  sourceColumn: string;
  junctionTable: string;
  junctionSourceColumn: string;
  junctionTargetColumn: string;
  targetTable: string;
  targetColumn: string;
}

export interface PolymorphicRelation {
  kind: 'polymorphic';
  name: string;
  sourceTable: string;
  typeColumn: string;
  keyColumn: string;
  allowedTables: string[];
}

export interface PolymorphicRelationConfig {
  name: string;
  sourceTable: string;
  typeColumn?: string;
  keyColumn?: string;
  allowedTables: string[];
}

export type RelationSchema =
  ManyToOneRelation | OneToManyRelation | ManyToManyRelation | PolymorphicRelation;

export interface TableSchema {
  name: string;
  schemaName: string;
  routePath: string; // e.g. '/posts' or '/system/users'
  routeSlug: string; // e.g. 'posts' or 'users' (under /system)
  isSystem: boolean;
  isView: boolean;
  isInternal: boolean; // true for system_sessions, system_password_resets, system_identities, system_auth_codes, system_relations
  websocketsEnabled?: boolean;
  primaryKey: string[];
  columns: ReadonlyMap<string, ColumnSchema>;
  foreignKeys: ForeignKeyMetadata[];
  relations: ReadonlyMap<string, RelationSchema>;
}

export interface SchemaRegistry {
  schemaName: string;
  tables: ReadonlyMap<string, TableSchema>;
  userRouteMap: ReadonlyMap<string, TableSchema>; // slug -> TableSchema for /<slug>
  systemRouteMap: ReadonlyMap<string, TableSchema>; // slug -> TableSchema for /system/<slug>
  warnings: SchemaWarning[];
  refreshedAt: string;
}
