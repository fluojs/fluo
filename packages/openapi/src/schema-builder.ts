import type { Constructor, MetadataPropertyKey } from '@fluojs/core';
import {
  type DtoFieldValidationRule,
  getDtoBindingSchema,
  getDtoValidationSchema,
} from '@fluojs/core/request-pipeline';
import { createHandlerMapping, type HandlerDescriptor, type HandlerSource, type HttpMethod } from '@fluojs/http';
import {
  type ApiParameterMetadata,
  type ApiResponseMetadata,
  getControllerTags,
  getMethodApiMetadata,
  type MethodApiMetadata,
} from './decorators.js';
import {
  type OpenApiOperationMethod,
  type OpenApiPathItemObject,
  resolveDescriptorOperationMethod,
  validateOpenApiPathItemKeys,
} from './path-item.js';

export type { OpenApiPathItemObject } from './path-item.js';

import { normalizeOpenApiDocumentSchemaBounds } from './schema-bounds.js';
import { cloneSnapshotValue } from './snapshot.js';

/**
 * JSON Schema primitive type names accepted by OpenAPI 3.1 schema objects.
 */
export type OpenApiSchemaPrimitiveType = 'array' | 'boolean' | 'integer' | 'null' | 'number' | 'object' | 'string';

/**
 * OpenAPI `info` object emitted in the generated document.
 */
export interface OpenApiInfoObject {
  title: string;
  version: string;
}

/**
 * OpenAPI response object emitted for an operation status code.
 */
export interface OpenApiResponseObject {
  description: string;
  content?: Record<string, OpenApiMediaTypeObject>;
}

/**
 * OpenAPI security requirement object emitted on an operation.
 */
export interface OpenApiSecurityRequirementObject {
  [scheme: string]: string[];
}

/**
 * JSON Schema-compatible OpenAPI schema object used across parameters, bodies, and components.
 */
export interface OpenApiSchemaObject {
  $ref?: string;
  type?: OpenApiSchemaPrimitiveType | readonly OpenApiSchemaPrimitiveType[];
  format?: string;
  description?: string;
  allOf?: OpenApiSchemaObject[];
  oneOf?: OpenApiSchemaObject[];
  anyOf?: OpenApiSchemaObject[];
  not?: OpenApiSchemaObject;
  discriminator?: {
    propertyName: string;
    mapping?: Record<string, string>;
  };
  properties?: Record<string, OpenApiSchemaObject>;
  items?: OpenApiSchemaObject;
  required?: string[];
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
  example?: unknown;
  examples?: unknown[];
  additionalProperties?: boolean | OpenApiSchemaObject;
  deprecated?: boolean;
  readOnly?: boolean;
  writeOnly?: boolean;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  minProperties?: number;
  maxProperties?: number;
}

/**
 * OpenAPI parameter object emitted for path, query, header, or cookie bindings.
 */
export interface OpenApiParameterObject {
  name: string;
  in: 'cookie' | 'header' | 'path' | 'query';
  required?: boolean;
  schema: OpenApiSchemaObject;
  description?: string;
}

/**
 * OpenAPI media-type object wrapping a schema.
 */
export interface OpenApiMediaTypeObject {
  schema: OpenApiSchemaObject;
}

/**
 * OpenAPI request-body object emitted for handler body bindings.
 */
export interface OpenApiRequestBodyObject {
  description?: string;
  content: Record<string, OpenApiMediaTypeObject>;
  required?: boolean;
}

/**
 * OpenAPI security scheme object registered in `components.securitySchemes`.
 */
export interface OpenApiSecuritySchemeObject {
  type: 'apiKey' | 'http' | 'oauth2' | 'openIdConnect';
  description?: string;
  in?: 'cookie' | 'header' | 'query';
  name?: string;
  scheme?: string;
  bearerFormat?: string;
  flows?: {
    implicit?: {
      authorizationUrl: string;
      refreshUrl?: string;
      scopes: Record<string, string>;
    };
    password?: {
      tokenUrl: string;
      refreshUrl?: string;
      scopes: Record<string, string>;
    };
    clientCredentials?: {
      tokenUrl: string;
      refreshUrl?: string;
      scopes: Record<string, string>;
    };
    authorizationCode?: {
      authorizationUrl: string;
      tokenUrl: string;
      refreshUrl?: string;
      scopes: Record<string, string>;
    };
  };
  openIdConnectUrl?: string;
}

/**
 * OpenAPI components object emitted for shared schemas and security schemes.
 */
export interface OpenApiComponentsObject {
  schemas?: Record<string, OpenApiSchemaObject>;
  securitySchemes?: Record<string, OpenApiSecuritySchemeObject>;
}

/**
 * OpenAPI operation object emitted for a single HTTP method on a path.
 */
export interface OpenApiOperationObject {
  operationId: string;
  tags: string[];
  summary?: string;
  description?: string;
  deprecated?: boolean;
  parameters?: OpenApiParameterObject[];
  responses: Record<string, OpenApiResponseObject>;
  requestBody?: OpenApiRequestBodyObject;
  security?: OpenApiSecurityRequirementObject[];
}

/**
 * Root OpenAPI 3.1.0 document produced by `OpenApiDocumentBuilder.build(...)`.
 */
export interface OpenApiDocument {
  openapi: '3.1.0';
  info: OpenApiInfoObject;
  paths: Record<string, OpenApiPathItemObject>;
  components?: OpenApiComponentsObject;
}

/**
 * Input used by `OpenApiDocumentBuilder.build(...)` to assemble an OpenAPI document.
 *
 * @remarks
 * Most applications should prefer `OpenApiModule.forRoot(...)`. Use this lower
 * level builder when tests or custom tooling need a document without mounting
 * the OpenAPI runtime module.
 */
export interface OpenApiDocumentBuilderOptions {
  defaultErrorResponsesPolicy?: DefaultErrorResponsesPolicy;
  descriptors?: readonly HandlerDescriptor[];
  sources?: readonly HandlerSource[];
  operationPathPrefix?: string;
  title: string;
  version: string;
  securitySchemes?: Record<string, OpenApiSecuritySchemeObject>;
  extraModels?: Constructor[];
  documentTransform?: (document: OpenApiDocument) => OpenApiDocument;
}

/**
 * Controls whether common framework error responses are injected automatically.
 */
export type DefaultErrorResponsesPolicy = 'inject' | 'omit';

function expressPathToOpenApi(path: string): string {
  return path.replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, '{$1}');
}

function resolveControllerTags(descriptor: HandlerDescriptor): string[] {
  const decorated = getControllerTags(descriptor.controllerToken);
  if (decorated && decorated.length > 0) {
    return decorated;
  }
  return [descriptor.controllerToken.name || 'Controller'];
}

function normalizeOperationId(descriptor: HandlerDescriptor): string {
  const tag = resolveControllerTags(descriptor)[0] ?? 'Controller';
  const path = expressPathToOpenApi(descriptor.route.path)
    .replaceAll('/', '_')
    .replaceAll('{', '')
    .replaceAll('}', '')
    .replaceAll('-', '_');

  return `${tag}_${descriptor.methodName}_${descriptor.route.method.toLowerCase()}${path}`;
}

function createOperationDeduplicationKey(descriptor: HandlerDescriptor): string {
  return `${descriptor.route.method.toLowerCase()}:${expressPathToOpenApi(descriptor.route.path)}`;
}

function resolveUniqueOperationId(operationId: string, usedOperationIds: Set<string>): string {
  if (!usedOperationIds.has(operationId)) {
    usedOperationIds.add(operationId);
    return operationId;
  }

  let suffix = 2;
  let candidate = `${operationId}_${suffix}`;

  while (usedOperationIds.has(candidate)) {
    suffix += 1;
    candidate = `${operationId}_${suffix}`;
  }

  usedOperationIds.add(candidate);
  return candidate;
}

function dedupeDescriptorsByOperation(descriptors: readonly HandlerDescriptor[]): HandlerDescriptor[] {
  const descriptorsByOperation = new Map<string, HandlerDescriptor>();

  for (const descriptor of descriptors) {
    descriptorsByOperation.set(createOperationDeduplicationKey(descriptor), descriptor);
  }

  return Array.from(descriptorsByOperation.values());
}

function normalizeOperationPathPrefix(prefix: string | undefined): string {
  return `/${(prefix ?? '').split('/').filter(Boolean).join('/')}`;
}

function prependOperationPath(path: string, prefix: string): string {
  return `/${[prefix, path]
    .flatMap((part) => part.split('/'))
    .filter(Boolean)
    .join('/')}`;
}

function resolveBuilderDescriptors(options: OpenApiDocumentBuilderOptions): HandlerDescriptor[] {
  const sourceDescriptors =
    options.sources && options.sources.length > 0 ? createHandlerMapping([...options.sources]).descriptors : [];
  const prefix = normalizeOperationPathPrefix(options.operationPathPrefix);

  return [...sourceDescriptors, ...(options.descriptors ?? [])].map((descriptor) => ({
    ...descriptor,
    route: {
      ...descriptor.route,
      path: prependOperationPath(descriptor.route.path, prefix),
    },
  }));
}

type DtoBindingEntry = ReturnType<typeof getDtoBindingSchema>[number];
type DtoValidationEntry = ReturnType<typeof getDtoValidationSchema>[number];

interface CollectedDtoEntry {
  binding: DtoBindingEntry | undefined;
  name: string;
  validation: DtoValidationEntry | undefined;
}

interface BuildSchemaContext {
  componentSchemas: Record<string, OpenApiSchemaObject>;
  dtoEntries: WeakMap<Constructor, CollectedDtoEntry[]>;
  dtoSchemaNames: WeakMap<Constructor, Map<string, string>>;
  usedSchemaNames: Set<string>;
}

function propertyName(propertyKey: string | number | symbol): string {
  return typeof propertyKey === 'string' ? propertyKey : String(propertyKey);
}

function collectDtoEntries(dto: Constructor, context: BuildSchemaContext): CollectedDtoEntry[] {
  const cachedEntries = context.dtoEntries.get(dto);

  if (cachedEntries) {
    return cachedEntries;
  }

  const bindingEntries = getDtoBindingSchema(dto);
  const validationEntries = getDtoValidationSchema(dto);
  const bindingMap = new Map(bindingEntries.map((entry: DtoBindingEntry) => [entry.propertyKey, entry]));
  const validationMap = new Map(validationEntries.map((entry: DtoValidationEntry) => [entry.propertyKey, entry]));
  const propertyKeys = new Set<MetadataPropertyKey>([
    ...(Array.from(bindingMap.keys()) as MetadataPropertyKey[]),
    ...(Array.from(validationMap.keys()) as MetadataPropertyKey[]),
  ]);

  const entries = Array.from(propertyKeys).map((propertyKey) => ({
    binding: bindingMap.get(propertyKey),
    name: propertyName(propertyKey),
    validation: validationMap.get(propertyKey),
  }));

  context.dtoEntries.set(dto, entries);
  return entries;
}

function getDtoSchemaName(dto: Constructor, context: BuildSchemaContext, suffix = ''): string {
  let perDto = context.dtoSchemaNames.get(dto);

  if (!perDto) {
    perDto = new Map<string, string>();
    context.dtoSchemaNames.set(dto, perDto);
  }

  const cached = perDto.get(suffix);

  if (cached) {
    return cached;
  }

  const baseName = `${dto.name || 'AnonymousDto'}${suffix}`;
  let candidate = baseName;
  let index = 2;

  while (context.usedSchemaNames.has(candidate)) {
    candidate = `${baseName}_${String(index)}`;
    index++;
  }

  context.usedSchemaNames.add(candidate);
  perDto.set(suffix, candidate);
  return candidate;
}

function createSchemaRef(name: string): OpenApiSchemaObject {
  return {
    $ref: `#/components/schemas/${name}`,
  };
}

function resolveNestedDto(dto: Constructor | (() => Constructor)): Constructor {
  if (typeof dto === 'function' && /^class(?:\s|\/[/*]|\{)/.test(Function.prototype.toString.call(dto))) {
    return dto as Constructor;
  }

  return (dto as () => Constructor)();
}

function inferEnumValueType(value: unknown): 'boolean' | 'null' | 'number' | 'string' {
  if (value === null) {
    return 'null';
  }

  if (typeof value === 'number') {
    return 'number';
  }

  if (typeof value === 'boolean') {
    return 'boolean';
  }

  return 'string';
}

function createEnumSchema(values: readonly unknown[]): OpenApiSchemaObject {
  if (values.length === 0) {
    return { not: {} };
  }

  const deduped = Array.from(new Set(values));
  const typeSet = new Set(deduped.map((value) => inferEnumValueType(value)));

  return {
    enum: [...deduped],
    ...(typeSet.size === 1 && deduped.length > 0 ? { type: inferEnumValueType(deduped[0]) } : {}),
  };
}

function composeNestedTargetsSchema(
  rules: readonly Extract<DtoFieldValidationRule, { kind: 'nested' }>[],
  context: BuildSchemaContext,
  request = false,
): OpenApiSchemaObject | undefined {
  if (rules.length === 0) {
    return undefined;
  }

  const seen = new Set<Constructor>();
  const targets: { dto: Constructor; name: string }[] = [];

  for (const rule of rules) {
    const resolvedDto = resolveNestedDto(rule.dto);
    if (!seen.has(resolvedDto)) {
      seen.add(resolvedDto);
      targets.push({
        dto: resolvedDto,
        name: getDtoSchemaName(
          resolvedDto,
          context,
          request && hasRequestAliases(resolvedDto, context) ? 'Request' : '',
        ),
      });
    }
  }

  if (targets.length === 0) {
    return undefined;
  }

  targets.sort((a, b) => a.name.localeCompare(b.name));

  if (targets.length === 1) {
    return createSchemaRef(targets[0].name);
  }

  const properties: Record<string, OpenApiSchemaObject> = {};
  const allOf = targets.map((target) => {
    const entries = collectDtoEntries(target.dto, context);
    const requestAliases = request && hasRequestAliases(target.dto, context);
    for (const entry of entries) {
      properties[requestAliases ? (entry.binding?.metadata.key ?? entry.name) : entry.name] = {};
    }

    // Only the composition owns the closure over the union of declared fields.
    // Separate named variants preserve standalone closure and recursive refs.
    return ensureComponentSchemaFromEntries(
      getDtoSchemaName(target.dto, context, requestAliases ? 'RequestNestedTarget' : 'NestedTarget'),
      entries,
      context.componentSchemas,
      context,
      requestAliases ? 'request-nested' : 'model',
      true,
    );
  });

  return { additionalProperties: false, allOf, properties };
}

function inferNestedSchema(
  profile: RuleProfile,
  context: BuildSchemaContext,
  request: boolean,
): OpenApiSchemaObject | undefined {
  if (profile.nestedEachRules.length > 0) {
    const itemSchema = composeNestedTargetsSchema(profile.nestedEachRules, context, request);
    return itemSchema ? { items: itemSchema, type: 'array' } : undefined;
  }

  if (profile.nestedRules.length > 0) {
    return composeNestedTargetsSchema(profile.nestedRules, context, request);
  }

  return undefined;
}

interface RuleProfile {
  enumValues: readonly unknown[] | undefined;
  eachProfile?: RuleProfile;
  maxItems: number | undefined;
  hasArrayRule: boolean;
  hasBooleanRule: boolean;
  hasDateRule: boolean;
  hasIntRule: boolean;
  hasNumberRule: boolean;
  hasObjectRule: boolean;
  hasStringRule: boolean;
  maxLength: number | undefined;
  maximum: number | undefined;
  minLength: number | undefined;
  minItems: number | undefined;
  minimum: number | undefined;
  nestedEachRules: readonly Extract<DtoFieldValidationRule, { kind: 'nested' }>[];
  nestedRules: readonly Extract<DtoFieldValidationRule, { kind: 'nested' }>[];
  stringFormat: OpenApiSchemaObject['format'];
}

const ruleProfileCache = new WeakMap<readonly DtoFieldValidationRule[], RuleProfile>();

function resolveValidatorStringFormat(
  validatorRule: Extract<DtoFieldValidationRule, { kind: 'validatorjs' }>,
): OpenApiSchemaObject['format'] {
  if (validatorRule.validator === 'email') {
    return 'email';
  }

  if (validatorRule.validator === 'uuid') {
    return 'uuid';
  }

  if (validatorRule.validator === 'url') {
    return 'uri';
  }

  if (validatorRule.validator === 'dateString' || validatorRule.validator === 'iso8601') {
    return 'date-time';
  }

  return undefined;
}

function createRuleProfile(): RuleProfile {
  return {
    enumValues: undefined,
    maxItems: undefined,
    hasArrayRule: false,
    hasBooleanRule: false,
    hasDateRule: false,
    hasIntRule: false,
    hasNumberRule: false,
    hasObjectRule: false,
    hasStringRule: false,
    maxLength: undefined,
    maximum: undefined,
    minLength: undefined,
    minItems: undefined,
    minimum: undefined,
    nestedEachRules: [],
    nestedRules: [],
    stringFormat: undefined,
  };
}

function intersectEnumValues(current: readonly unknown[] | undefined, next: readonly unknown[]): readonly unknown[] {
  const dedupedNext = Array.from(new Set(next));

  if (current === undefined) {
    return dedupedNext;
  }

  const nextSet = new Set(dedupedNext);
  const result: unknown[] = [];
  const seen = new Set<unknown>();

  for (const value of current) {
    if (nextSet.has(value) && !seen.has(value)) {
      seen.add(value);
      result.push(value);
    }
  }

  return result.sort((a, b) => {
    if (typeof a === 'number' && typeof b === 'number') {
      return a - b;
    }

    const stringComparison = String(a).localeCompare(String(b));
    return stringComparison !== 0 ? stringComparison : typeof a < typeof b ? -1 : typeof a > typeof b ? 1 : 0;
  });
}

function foldNumericBound(current: number | undefined, value: number, combine: typeof Math.max): number {
  // Preserve invalid input for the final schema validation, even if another rule is stronger.
  if (!Number.isFinite(value)) {
    return NaN;
  }

  return current === undefined ? value : combine(current, value);
}

function foldSizeBound(current: number | undefined, value: number, combine: typeof Math.max): number {
  return foldNumericBound(current, Number.isInteger(value) && value >= 0 ? value : NaN, combine);
}

function applyRuleToProfile(profile: RuleProfile, rule: DtoFieldValidationRule): void {
  if (rule.kind === 'nested') {
    if (rule.each) {
      (profile.nestedEachRules as Extract<DtoFieldValidationRule, { kind: 'nested' }>[]).push(rule);
    } else {
      (profile.nestedRules as Extract<DtoFieldValidationRule, { kind: 'nested' }>[]).push(rule);
    }

    return;
  }

  if (rule.kind === 'array') {
    profile.hasArrayRule = true;
    return;
  }

  if (
    rule.each &&
    (rule.kind === 'string' ||
      rule.kind === 'int' ||
      rule.kind === 'number' ||
      rule.kind === 'boolean' ||
      rule.kind === 'min' ||
      rule.kind === 'max' ||
      rule.kind === 'length' ||
      rule.kind === 'minLength' ||
      rule.kind === 'maxLength' ||
      rule.kind === 'enum' ||
      rule.kind === 'in')
  ) {
    profile.eachProfile ??= createRuleProfile();
    applyRuleToProfile(profile.eachProfile, { ...rule, each: false });
  }

  if (rule.kind === 'enum' || rule.kind === 'in') {
    if (!rule.each) {
      profile.enumValues = intersectEnumValues(profile.enumValues, rule.values);
    }

    return;
  }

  if (rule.kind === 'int') {
    profile.hasIntRule = true;
    return;
  }

  if (rule.kind === 'number') {
    profile.hasNumberRule = true;
    return;
  }

  if (rule.kind === 'boolean') {
    profile.hasBooleanRule = true;
    return;
  }

  if (rule.kind === 'date') {
    profile.hasDateRule = true;
    return;
  }

  if (rule.kind === 'object') {
    profile.hasObjectRule = true;
    return;
  }

  if (rule.kind === 'string') {
    profile.hasStringRule = true;
    return;
  }

  if (rule.kind === 'minLength') {
    if (rule.each) {
      return;
    }

    profile.hasStringRule = true;
    profile.minLength = foldSizeBound(profile.minLength, rule.value, Math.max);
    return;
  }

  if (rule.kind === 'maxLength') {
    if (rule.each) {
      return;
    }

    profile.hasStringRule = true;
    profile.maxLength = foldSizeBound(profile.maxLength, rule.value, Math.min);
    return;
  }

  if (rule.kind === 'length' && !rule.each) {
    profile.hasStringRule = true;
    profile.minLength = foldSizeBound(profile.minLength, rule.min, Math.max);

    if (rule.max !== undefined) {
      profile.maxLength = foldSizeBound(profile.maxLength, rule.max, Math.min);
    }

    return;
  }

  if (rule.kind === 'arrayNotEmpty' && !rule.each) {
    profile.hasArrayRule = true;
    profile.minItems = foldSizeBound(profile.minItems, 1, Math.max);
    return;
  }

  if (rule.kind === 'arrayMinSize' && !rule.each) {
    profile.hasArrayRule = true;
    profile.minItems = foldSizeBound(profile.minItems, rule.value, Math.max);
    return;
  }

  if (rule.kind === 'arrayMaxSize' && !rule.each) {
    profile.hasArrayRule = true;
    profile.maxItems = foldSizeBound(profile.maxItems, rule.value, Math.min);
    return;
  }

  if (rule.kind === 'min' && !rule.each) {
    profile.hasNumberRule = true;
    profile.minimum = foldNumericBound(profile.minimum, rule.value, Math.max);
    return;
  }

  if (rule.kind === 'max' && !rule.each) {
    profile.hasNumberRule = true;
    profile.maximum = foldNumericBound(profile.maximum, rule.value, Math.min);
    return;
  }

  if (rule.kind === 'validatorjs') {
    const nextFormat = resolveValidatorStringFormat(rule);

    if (nextFormat) {
      profile.stringFormat = nextFormat;
    }
  }
}

function getRuleProfile(rules: readonly DtoFieldValidationRule[]): RuleProfile {
  const cached = ruleProfileCache.get(rules);

  if (cached) {
    return cached;
  }

  const profile = createRuleProfile();

  for (const rule of rules) {
    applyRuleToProfile(profile, rule);
  }

  ruleProfileCache.set(rules, profile);
  return profile;
}

function inferPrimitiveTypeFromRules(
  rules: readonly DtoFieldValidationRule[],
  context: BuildSchemaContext,
  request = false,
): OpenApiSchemaObject | undefined {
  const profile = getRuleProfile(rules);
  const nestedSchema = inferNestedSchema(profile, context, request);

  if (nestedSchema) {
    return nestedSchema;
  }

  if (profile.hasArrayRule) {
    return { items: inferEachItemSchema(rules, context, profile) ?? {}, type: 'array' };
  }

  return inferScalarSchema(profile);
}

function inferScalarSchema(profile: RuleProfile, target: 'field' | 'item' = 'field'): OpenApiSchemaObject | undefined {
  let schema: OpenApiSchemaObject | undefined;
  if (profile.hasIntRule) {
    schema = { type: 'integer' };
  } else if (profile.hasNumberRule) {
    schema = { type: 'number' };
  } else if (profile.hasBooleanRule) {
    schema = { type: 'boolean' };
  } else if (profile.hasDateRule) {
    schema = { format: 'date-time', type: 'string' };
  } else if (profile.hasObjectRule) {
    schema = { additionalProperties: true, type: 'object' };
  } else if (profile.hasStringRule) {
    schema = { type: 'string' };
  }

  // Only the field itself skips validation for null. An array element must
  // satisfy every applicable each rule, even when its enum contains null.
  const values =
    target === 'item' && schema ? profile.enumValues?.filter((value) => value !== null) : profile.enumValues;
  const enumSchema = values ? createEnumSchema(values) : undefined;
  if (!schema || enumSchema?.not || enumSchema?.type === 'null') {
    return enumSchema;
  }

  const type = schema.type;
  return {
    ...enumSchema,
    ...schema,
    ...(enumSchema?.enum?.includes(null) && typeof type === 'string' && type !== 'null'
      ? { type: [type, 'null'] }
      : {}),
  };
}

function inferEachItemSchema(
  rules: readonly DtoFieldValidationRule[],
  context: BuildSchemaContext,
  profile = getRuleProfile(rules),
): OpenApiSchemaObject | undefined {
  if (profile.nestedEachRules.length > 0) {
    return composeNestedTargetsSchema(profile.nestedEachRules, context);
  }

  if (profile.eachProfile) {
    const inferred = inferScalarSchema(profile.eachProfile, 'item');
    if (inferred) {
      return applyProfileConstraints(inferred, profile.eachProfile);
    }
  }

  if (profile.hasStringRule) {
    return { type: 'string' };
  }

  return undefined;
}

function applyValidationConstraints(
  schema: OpenApiSchemaObject,
  rules: readonly DtoFieldValidationRule[],
): OpenApiSchemaObject {
  return applyProfileConstraints(schema, getRuleProfile(rules));
}

function applyProfileConstraints(schema: OpenApiSchemaObject, profile: RuleProfile): OpenApiSchemaObject {
  const nextSchema: OpenApiSchemaObject = { ...schema };
  const types = Array.isArray(nextSchema.type) ? nextSchema.type : [nextSchema.type];

  if (types.includes('string')) {
    if (profile.minLength !== undefined) {
      nextSchema.minLength = profile.minLength;
    }

    if (profile.maxLength !== undefined) {
      nextSchema.maxLength = profile.maxLength;
    }

    if (profile.stringFormat !== undefined) {
      nextSchema.format = profile.stringFormat;
    }
  }

  if (types.includes('number') || types.includes('integer')) {
    if (profile.minimum !== undefined) {
      nextSchema.minimum = profile.minimum;
    }

    if (profile.maximum !== undefined) {
      nextSchema.maximum = profile.maximum;
    }
  }

  if (types.includes('array')) {
    if (profile.minItems !== undefined) {
      nextSchema.minItems = profile.minItems;
    }

    if (profile.maxItems !== undefined) {
      nextSchema.maxItems = profile.maxItems;
    }
  }

  return nextSchema;
}

function isPropertyRequired(binding: DtoBindingEntry | undefined, validation: DtoValidationEntry | undefined): boolean {
  if (binding?.metadata.optional) {
    return false;
  }

  if (validation?.rules.some((rule: DtoFieldValidationRule) => rule.kind === 'optional')) {
    return false;
  }

  return true;
}

// Nested materialization uses source aliases but retains validation/model
// requiredness. Walk the reachable graph so descendants and cycles participate
// in projection identity without caching a partial traversal as equivalent.
function hasRequestAliases(dto: Constructor, context: BuildSchemaContext, seen = new Set<Constructor>()): boolean {
  if (seen.has(dto)) {
    return false;
  }
  seen.add(dto);

  return collectDtoEntries(dto, context).some((entry) => {
    if (entry.binding?.metadata.key !== undefined && entry.binding.metadata.key !== entry.name) {
      return true;
    }
    const profile = getRuleProfile(entry.validation?.rules ?? []);
    const nested = profile.nestedEachRules.length > 0 ? profile.nestedEachRules : profile.nestedRules;
    return nested.some((rule) => hasRequestAliases(resolveNestedDto(rule.dto), context, seen));
  });
}

function ensureComponentSchemaFromEntries(
  schemaName: string,
  entries: readonly CollectedDtoEntry[],
  componentSchemas: Record<string, OpenApiSchemaObject>,
  context: BuildSchemaContext,
  projection: 'model' | 'request-body' | 'request-nested' = 'model',
  open = false,
): OpenApiSchemaObject {
  if (componentSchemas[schemaName]) {
    return createSchemaRef(schemaName);
  }

  componentSchemas[schemaName] = {
    additionalProperties: open,
    properties: {},
    type: 'object',
  };

  const { properties, required } = buildComponentSchemaShape(entries, componentSchemas, context, projection);

  componentSchemas[schemaName] = {
    additionalProperties: open,
    properties,
    ...(required.length > 0 && { required }),
    type: 'object',
  };

  return createSchemaRef(schemaName);
}

function ensureNestedSchemasFromRules(
  rules: readonly DtoFieldValidationRule[],
  componentSchemas: Record<string, OpenApiSchemaObject>,
  context: BuildSchemaContext,
  request: boolean,
): void {
  for (const rule of rules) {
    if (rule.kind === 'nested') {
      ensureComponentSchema(resolveNestedDto(rule.dto), componentSchemas, context, request);
    }
  }
}

function buildComponentSchemaShape(
  entries: readonly CollectedDtoEntry[],
  componentSchemas: Record<string, OpenApiSchemaObject>,
  context: BuildSchemaContext,
  projection: 'model' | 'request-body' | 'request-nested',
): {
  properties: Record<string, OpenApiSchemaObject>;
  required: string[];
} {
  const properties: Record<string, OpenApiSchemaObject> = {};
  const required: string[] = [];

  for (const entry of entries) {
    const rules = entry.validation?.rules ?? [];
    ensureNestedSchemasFromRules(rules, componentSchemas, context, projection !== 'model');

    const inferred = inferPrimitiveTypeFromRules(rules, context, projection !== 'model') ?? {};
    const name = projection !== 'model' ? (entry.binding?.metadata.key ?? entry.name) : entry.name;
    properties[name] = applyValidationConstraints(inferred, rules);

    if (
      projection === 'request-body'
        ? entry.binding?.metadata.optional !== true
        : isPropertyRequired(entry.binding, entry.validation)
    ) {
      required.push(name);
    }
  }

  return { properties, required };
}

function ensureComponentSchema(
  dto: Constructor,
  componentSchemas: Record<string, OpenApiSchemaObject>,
  context: BuildSchemaContext,
  request = false,
): OpenApiSchemaObject {
  const requestAliases = request && hasRequestAliases(dto, context);
  const schemaName = getDtoSchemaName(dto, context, requestAliases ? 'Request' : '');
  return ensureComponentSchemaFromEntries(
    schemaName,
    collectDtoEntries(dto, context),
    componentSchemas,
    context,
    requestAliases ? 'request-nested' : 'model',
  );
}

function createParameters(
  dto: Constructor | undefined,
  routePath: string,
  context: BuildSchemaContext,
): OpenApiParameterObject[] {
  const entries = dto
    ? collectDtoEntries(dto, context).filter(
        (entry): entry is typeof entry & { binding: DtoBindingEntry } =>
          entry.binding?.metadata.source === 'path' ||
          entry.binding?.metadata.source === 'query' ||
          entry.binding?.metadata.source === 'header' ||
          entry.binding?.metadata.source === 'cookie',
      )
    : [];
  const parameters = entries.map((entry) => {
    const source = entry.binding.metadata.source as 'cookie' | 'header' | 'path' | 'query';
    const rules = entry.validation?.rules ?? [];
    const profile = getRuleProfile(rules);
    // Project nested metadata before model inference can register composition components.
    const inferred: OpenApiSchemaObject =
      profile.nestedEachRules.length > 0
        ? { items: { type: 'string' }, type: 'array' }
        : profile.nestedRules.length > 0
          ? { type: 'string' }
          : (inferPrimitiveTypeFromRules(rules, context) ?? {});
    const schema = alignParameterSchemaWithRuntimeBindingContract(applyValidationConstraints(inferred, rules), source);
    const isRequired = source === 'path' ? true : entry.binding.metadata.optional !== true;

    return {
      in: source,
      name: entry.binding.metadata.key ?? entry.name,
      required: isRequired,
      schema,
    };
  });
  const documentedPathParameters = new Set(
    parameters.filter((parameter) => parameter.in === 'path').map((parameter) => parameter.name),
  );

  for (const match of routePath.matchAll(/:([a-zA-Z_][a-zA-Z0-9_]*)/g)) {
    const name = match[1];

    if (!documentedPathParameters.has(name)) {
      documentedPathParameters.add(name);
      parameters.push({
        in: 'path',
        name,
        required: true,
        schema: { type: 'string' },
      });
    }
  }

  return parameters;
}

function ensureErrorResponseSchema(componentSchemas: Record<string, OpenApiSchemaObject>): OpenApiSchemaObject {
  const schemaName = 'ErrorResponse';

  if (!componentSchemas[schemaName]) {
    componentSchemas[schemaName] = {
      additionalProperties: false,
      properties: {
        error: {
          additionalProperties: false,
          properties: {
            code: { type: 'string' },
            details: {
              items: {
                additionalProperties: false,
                properties: {
                  code: { type: 'string' },
                  field: { type: 'string' },
                  message: { type: 'string' },
                  source: {
                    enum: ['path', 'query', 'header', 'cookie', 'body', 'files'],
                    type: 'string',
                  },
                },
                required: ['code', 'message'],
                type: 'object',
              },
              type: 'array',
            },
            message: { type: 'string' },
            meta: {
              additionalProperties: true,
              type: 'object',
            },
            requestId: { type: 'string' },
            status: { type: 'integer' },
          },
          required: ['code', 'status', 'message'],
          type: 'object',
        },
      },
      required: ['error'],
      type: 'object',
    };
  }

  return createSchemaRef(schemaName);
}

function addDefaultErrorResponses(
  responses: Record<string, OpenApiResponseObject>,
  componentSchemas: Record<string, OpenApiSchemaObject>,
): void {
  const errorSchema = ensureErrorResponseSchema(componentSchemas);
  const defaultErrorResponses: Record<string, string> = {
    '400': 'Bad Request',
    '401': 'Unauthorized',
    '403': 'Forbidden',
    '404': 'Not Found',
    '500': 'Internal Server Error',
  };

  for (const [status, description] of Object.entries(defaultErrorResponses)) {
    if (responses[status]) {
      continue;
    }

    responses[status] = {
      content: {
        'application/json': {
          schema: errorSchema,
        },
      },
      description,
    };
  }
}

function createRequestBody(
  dto: Constructor | undefined,
  componentSchemas: Record<string, OpenApiSchemaObject>,
  context: BuildSchemaContext,
): OpenApiRequestBodyObject | undefined {
  if (!dto) {
    return undefined;
  }

  const dtoEntries = collectDtoEntries(dto, context);
  const entries = dtoEntries.filter((entry) => entry.binding?.metadata.source === 'body');

  if (entries.length === 0) {
    return undefined;
  }

  const schemaName =
    entries.length === dtoEntries.length &&
    entries.every((entry) => entry.binding?.metadata.key === undefined || entry.binding.metadata.key === entry.name) &&
    entries.every(
      (entry) => (entry.binding?.metadata.optional !== true) === isPropertyRequired(entry.binding, entry.validation),
    ) &&
    !hasRequestAliases(dto, context)
      ? getDtoSchemaName(dto, context)
      : getDtoSchemaName(dto, context, 'RequestBody');
  ensureComponentSchemaFromEntries(schemaName, entries, componentSchemas, context, 'request-body');

  return {
    content: {
      'application/json': {
        schema: createSchemaRef(schemaName),
      },
    },
    ...(entries.some((entry) => entry.binding?.metadata.optional !== true) ? { required: true } : {}),
  };
}

function scalarizeArraySchemaItems(items: OpenApiSchemaObject | undefined): OpenApiSchemaObject {
  if (
    !items ||
    items.$ref !== undefined ||
    items.type === undefined ||
    items.type === 'array' ||
    items.type === 'object'
  ) {
    return { type: 'string' };
  }

  return {
    type: items.type,
    ...(items.format !== undefined && { format: items.format }),
    ...(items.enum !== undefined && { enum: items.enum }),
  };
}

function alignParameterSchemaWithRuntimeBindingContract(
  schema: OpenApiSchemaObject,
  source: 'cookie' | 'header' | 'path' | 'query',
): OpenApiSchemaObject {
  let aligned = schema;

  if (aligned.$ref !== undefined) {
    aligned = { type: 'string' };
  }

  if (aligned.type === 'object') {
    aligned = { type: 'string' };
  }

  if (aligned.type === 'array' && aligned.items) {
    if (aligned.items.$ref !== undefined || aligned.items.type === 'object') {
      aligned = {
        ...aligned,
        items: { type: 'string' },
      };
    }
  }

  if ((source === 'path' || source === 'cookie') && aligned.type === 'array') {
    return scalarizeArraySchemaItems(aligned.items);
  }

  return aligned;
}

function createExplicitParameter(parameter: ApiParameterMetadata): OpenApiParameterObject {
  const source = parameter.in;
  const schema = alignParameterSchemaWithRuntimeBindingContract(parameter.schema ?? { type: 'string' }, source);
  const isRequired = source === 'path' ? true : parameter.required;

  return {
    in: source,
    name: parameter.name,
    ...(parameter.description !== undefined ? { description: parameter.description } : {}),
    ...(isRequired !== undefined ? { required: isRequired } : {}),
    schema,
  };
}

function mergeOperationParameters(
  inferred: OpenApiParameterObject[],
  explicit: ApiParameterMetadata[] | undefined,
): OpenApiParameterObject[] {
  if (!explicit || explicit.length === 0) {
    return inferred;
  }

  const merged = new Map<string, OpenApiParameterObject>();

  for (const parameter of inferred) {
    merged.set(`${parameter.in}:${parameter.name}`, parameter);
  }

  for (const parameter of explicit) {
    const explicitParameter = createExplicitParameter(parameter);
    merged.set(`${explicitParameter.in}:${explicitParameter.name}`, explicitParameter);
  }

  return Array.from(merged.values());
}

function mergeOperationRequestBody(
  inferred: OpenApiRequestBodyObject | undefined,
  methodMeta: MethodApiMetadata | undefined,
): OpenApiRequestBodyObject | undefined {
  const metadata = methodMeta?.requestBody;

  if (!inferred) {
    if (!metadata?.content) {
      return undefined;
    }

    return {
      content: metadata.content,
      ...(metadata.description !== undefined && { description: metadata.description }),
      ...(metadata.required !== undefined && { required: metadata.required }),
    };
  }

  return {
    ...inferred,
    ...(metadata?.content !== undefined && { content: metadata.content }),
    ...(metadata?.description !== undefined && { description: metadata.description }),
    ...(metadata?.required !== undefined && { required: metadata.required }),
  };
}

function createResponseObject(
  response: ApiResponseMetadata,
  mediaTypes: readonly string[],
  componentSchemas: Record<string, OpenApiSchemaObject>,
  context: BuildSchemaContext,
): OpenApiResponseObject {
  const schema = response.schema
    ? response.schema
    : response.type
      ? ensureComponentSchema(response.type, componentSchemas, context)
      : undefined;

  return {
    description: response.description ?? 'OK',
    ...(schema
      ? {
          content: Object.fromEntries(
            mediaTypes.map((mediaType) => [
              mediaType,
              {
                schema,
              } satisfies OpenApiMediaTypeObject,
            ]),
          ),
        }
      : {}),
  };
}

function resolveDocumentedDefaultSuccessStatus(method: HttpMethod): number {
  return method === 'POST' ? 201 : 200;
}

function createOperationResponses(
  descriptor: HandlerDescriptor,
  methodMeta: MethodApiMetadata | undefined,
  componentSchemas: Record<string, OpenApiSchemaObject>,
  defaultErrorResponsesPolicy: DefaultErrorResponsesPolicy,
  context: BuildSchemaContext,
): Record<string, OpenApiResponseObject> {
  const responses: Record<string, OpenApiResponseObject> = {};
  const responseMediaTypes = descriptor.route.produces?.length ? descriptor.route.produces : ['application/json'];

  if (methodMeta?.responses && methodMeta.responses.length > 0) {
    for (const response of methodMeta.responses) {
      responses[String(response.status)] = createResponseObject(
        response,
        responseMediaTypes,
        componentSchemas,
        context,
      );
    }
  } else {
    responses[
      String(descriptor.route.successStatus ?? resolveDocumentedDefaultSuccessStatus(descriptor.route.method))
    ] = {
      description: 'OK',
    };
  }

  if (defaultErrorResponsesPolicy === 'inject') {
    addDefaultErrorResponses(responses, componentSchemas);
  }

  return responses;
}

function createOperationSecurity(
  methodMeta: MethodApiMetadata | undefined,
): OpenApiSecurityRequirementObject[] | undefined {
  if (methodMeta?.securityRequirements && methodMeta.securityRequirements.length > 0) {
    const mergedRequirements = new Map<string, string[]>();

    for (const requirement of methodMeta.securityRequirements) {
      for (const [scheme, scopes] of Object.entries(requirement)) {
        const existingScopes = mergedRequirements.get(scheme) ?? [];

        for (const scope of scopes) {
          if (!existingScopes.includes(scope)) {
            existingScopes.push(scope);
          }
        }

        mergedRequirements.set(scheme, existingScopes);
      }
    }

    return Array.from(mergedRequirements.entries()).map(([scheme, scopes]) => ({ [scheme]: scopes }));
  }

  if (!methodMeta?.security || methodMeta.security.length === 0) {
    return undefined;
  }

  return methodMeta.security.map((scheme) => ({ [scheme]: [] }));
}

function hasBearerAuthRequirement(security: OpenApiSecurityRequirementObject[] | undefined): boolean {
  return Boolean(security?.some((requirement) => Object.keys(requirement).includes('bearerAuth')));
}

function createOperationObject(
  descriptor: HandlerDescriptor,
  methodMeta: MethodApiMetadata | undefined,
  responses: Record<string, OpenApiResponseObject>,
  componentSchemas: Record<string, OpenApiSchemaObject>,
  security: OpenApiSecurityRequirementObject[] | undefined,
  context: BuildSchemaContext,
  usedOperationIds: Set<string>,
): OpenApiOperationObject {
  const parameters = mergeOperationParameters(
    createParameters(descriptor.route.request, descriptor.route.path, context),
    methodMeta?.parameters,
  );
  const requestBody = mergeOperationRequestBody(
    createRequestBody(descriptor.route.request, componentSchemas, context),
    methodMeta,
  );

  return {
    operationId: resolveUniqueOperationId(normalizeOperationId(descriptor), usedOperationIds),
    responses,
    tags: resolveControllerTags(descriptor),
    ...(methodMeta?.operation?.summary !== undefined && { summary: methodMeta.operation.summary }),
    ...(methodMeta?.operation?.description !== undefined && { description: methodMeta.operation.description }),
    ...(methodMeta?.operation?.deprecated !== undefined && { deprecated: methodMeta.operation.deprecated }),
    ...(parameters.length > 0 && { parameters }),
    ...(requestBody !== undefined && { requestBody }),
    ...(security !== undefined && { security }),
  };
}

interface BuiltOperationEntry {
  method: OpenApiOperationMethod;
  openApiPath: string;
  operation: OpenApiOperationObject;
  requiresBearerAuth: boolean;
}

function buildOperationEntry(
  descriptor: HandlerDescriptor,
  componentSchemas: Record<string, OpenApiSchemaObject>,
  defaultErrorResponsesPolicy: DefaultErrorResponsesPolicy,
  context: BuildSchemaContext,
  usedOperationIds: Set<string>,
): BuiltOperationEntry | undefined {
  const openApiPath = expressPathToOpenApi(descriptor.route.path);
  const methodMeta = getMethodApiMetadata(descriptor.controllerToken, descriptor.methodName);

  if (methodMeta?.excludeEndpoint === true) {
    return undefined;
  }

  const method = resolveDescriptorOperationMethod(descriptor.route.method, openApiPath);
  const responses = createOperationResponses(
    descriptor,
    methodMeta,
    componentSchemas,
    defaultErrorResponsesPolicy,
    context,
  );
  const security = createOperationSecurity(methodMeta);
  const operation = createOperationObject(
    descriptor,
    methodMeta,
    responses,
    componentSchemas,
    security,
    context,
    usedOperationIds,
  );

  return {
    method,
    openApiPath,
    operation,
    requiresBearerAuth: hasBearerAuthRequirement(security),
  };
}

function createOpenApiComponents(
  componentSchemas: Record<string, OpenApiSchemaObject>,
  hasBearerAuth: boolean,
  configuredSecuritySchemes: Record<string, OpenApiSecuritySchemeObject> | undefined,
): OpenApiComponentsObject {
  const securitySchemes = {
    ...(configuredSecuritySchemes ? cloneSnapshotValue(configuredSecuritySchemes) : {}),
    ...(hasBearerAuth && !(configuredSecuritySchemes && 'bearerAuth' in configuredSecuritySchemes)
      ? {
          bearerAuth: {
            bearerFormat: 'JWT',
            scheme: 'bearer',
            type: 'http',
          } satisfies OpenApiSecuritySchemeObject,
        }
      : {}),
  };

  return {
    ...(Object.keys(componentSchemas).length > 0 && { schemas: componentSchemas }),
    ...(Object.keys(securitySchemes).length > 0 && { securitySchemes }),
  };
}

function registerExtraModels(
  extraModels: readonly Constructor[] | undefined,
  componentSchemas: Record<string, OpenApiSchemaObject>,
  context: BuildSchemaContext,
): void {
  for (const model of extraModels ?? []) {
    ensureComponentSchema(model, componentSchemas, context);
  }
}

/**
 * Static offline OpenAPI 3.1 document builder.
 *
 * Application routes, Swagger UI, and status ownership remain with
 * `OpenApiModule.forRoot(...)` and `OpenApiModule.forRootAsync(...)`.
 */
export class OpenApiDocumentBuilder {
  /**
   * Build an OpenAPI 3.1 document from discovered Fluo HTTP handler descriptors.
   *
   * @param options Document assembly options, descriptors, and optional schema transforms.
   * @returns A fully normalized OpenAPI document ready to serve or snapshot in tests.
   *
   * @example
   * ```ts
   * const document = OpenApiDocumentBuilder.build({
   *   descriptors,
   *   title: 'Public API',
   *   version: '1.0.0',
   * });
   * ```
   */
  static build(options: OpenApiDocumentBuilderOptions): OpenApiDocument {
    const paths: Record<string, OpenApiPathItemObject> = {};
    const componentSchemas: Record<string, OpenApiSchemaObject> = {};
    const defaultErrorResponsesPolicy = options.defaultErrorResponsesPolicy ?? 'inject';
    const context: BuildSchemaContext = {
      componentSchemas,
      dtoEntries: new WeakMap(),
      dtoSchemaNames: new WeakMap(),
      usedSchemaNames: new Set(defaultErrorResponsesPolicy === 'inject' ? ['ErrorResponse'] : []),
    };
    let hasBearerAuth = false;
    const usedOperationIds = new Set<string>();

    registerExtraModels(options.extraModels, componentSchemas, context);

    for (const descriptor of dedupeDescriptorsByOperation(resolveBuilderDescriptors(options))) {
      const entry = buildOperationEntry(
        descriptor,
        componentSchemas,
        defaultErrorResponsesPolicy,
        context,
        usedOperationIds,
      );

      if (!entry) {
        continue;
      }

      const { method, openApiPath, operation, requiresBearerAuth } = entry;

      if (requiresBearerAuth) {
        hasBearerAuth = true;
      }

      const pathItem = paths[openApiPath] ?? {};
      pathItem[method] = operation;
      paths[openApiPath] = pathItem;
    }

    const components = createOpenApiComponents(componentSchemas, hasBearerAuth, options.securitySchemes);

    const document: OpenApiDocument = {
      ...(Object.keys(components).length > 0 && { components }),
      info: {
        title: options.title,
        version: options.version,
      },
      openapi: '3.1.0',
      paths,
    };

    const transformedDocument = options.documentTransform ? options.documentTransform(document) : document;
    validateOpenApiPathItemKeys(transformedDocument.paths);
    return normalizeOpenApiDocumentSchemaBounds(transformedDocument);
  }
}
