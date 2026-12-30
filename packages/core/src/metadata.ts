export {
  getClassDiMetadata,
  getClassDiMetadataVersion,
  getInheritedClassDiMetadata,
  getOwnClassDiMetadata,
  defineClassDiMetadata,
} from './metadata/class-di.js';
export {
  defineFrameworkServiceIdentity,
  FrameworkService,
  getFrameworkServiceIdentity,
  getFrameworkServiceIdentityVersion,
  normalizeFrameworkServiceToken,
} from './metadata/framework-service.js';
export {
  defineControllerMetadata,
  defineRouteMetadata,
  getControllerMetadata,
  getRouteMetadata,
} from './metadata/controller-route.js';
export { defineInjectionMetadata, getInjectionSchema } from './metadata/injection.js';
export { defineModuleMetadata, getModuleMetadata, getModuleMetadataVersion } from './metadata/module.js';
export {
  ensureMetadataSymbol,
  getOwnStandardConstructorMetadataBag,
  getStandardConstructorMetadataBag,
  getStandardMetadataBag,
  getGlobalMetadataWeakMap,
  metadataKeys,
  metadataSymbol,
} from './metadata/shared.js';
export { ensureSymbolMetadataPolyfill } from './metadata/symbol-metadata-polyfill.js';
export {
  appendClassValidationRule,
  appendDtoFieldValidationRule,
  defineDtoFieldBindingMetadata,
  getClassValidationRules,
  getDtoBindingSchema,
  getDtoFieldBindingMetadata,
  getDtoFieldValidationRules,
  getDtoValidationSchema,
} from './metadata/validation.js';
export type {
  ClassDiMetadata,
  ClassValidationRule,
  ConditionalFieldValidator,
  ControllerMetadata,
  CustomClassValidator,
  CustomFieldValidationContext,
  CustomFieldValidator,
  CustomValidationDecoratorOptions,
  DtoBindingSchemaEntry,
  DtoFieldBindingMetadata,
  DtoFieldValidationRule,
  DtoValidationSchemaEntry,
  InjectionMetadata,
  InjectionSchemaEntry,
  MetadataCollection,
  ModuleMetadata,
  RouteHeader,
  RouteMetadata,
  RouteRedirect,
  ValidationDecoratorOptions,
  ValidationIssueMetadata,
  ValidationRuleResult,
} from './metadata/types.js';
