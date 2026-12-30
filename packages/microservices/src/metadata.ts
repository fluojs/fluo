import { type MetadataPropertyKey } from '@fluojs/core';
import { ensureSymbolMetadataPolyfill, getStandardConstructorMetadataBag } from '@fluojs/core/internal';

import type { HandlerMetadata } from './types.js';

void ensureSymbolMetadataPolyfill();

const standardMicroserviceMetadataKey = Symbol.for('fluo.microservices.standard.handler');
const handlerMetadataStore = new WeakMap<object, Map<MetadataPropertyKey, HandlerMetadata[]>>();

function cloneHandlerMetadata(metadata: HandlerMetadata): HandlerMetadata {
  return {
    kind: metadata.kind,
    pattern: metadata.pattern,
  };
}

function getStandardHandlerMap(target: object): Map<MetadataPropertyKey, HandlerMetadata[]> | undefined {
  return getStandardConstructorMetadataBag(target)?.[standardMicroserviceMetadataKey] as
    | Map<MetadataPropertyKey, HandlerMetadata[]>
    | undefined;
}

function getOrCreateHandlerMap(target: object): Map<MetadataPropertyKey, HandlerMetadata[]> {
  let map = handlerMetadataStore.get(target);

  if (!map) {
    map = new Map<MetadataPropertyKey, HandlerMetadata[]>();
    handlerMetadataStore.set(target, map);
  }

  return map;
}

/**
 * Define handler metadata.
 *
 * @param target The target.
 * @param propertyKey The property key.
 * @param metadata The metadata.
 */
export function defineHandlerMetadata(
  target: object,
  propertyKey: MetadataPropertyKey,
  metadata: HandlerMetadata,
): void {
  const map = getOrCreateHandlerMap(target);
  const current = map.get(propertyKey) ?? [];
  current.push(cloneHandlerMetadata(metadata));
  map.set(propertyKey, current);
}

/**
 * Get handler metadata entries.
 *
 * @param target The target.
 * @returns The get handler metadata entries result.
 */
export function getHandlerMetadataEntries(
  target: object,
): Array<{ metadata: HandlerMetadata; propertyKey: MetadataPropertyKey }> {
  const stored = handlerMetadataStore.get(target) ?? new Map<MetadataPropertyKey, HandlerMetadata[]>();
  const standard = getStandardHandlerMap(target) ?? new Map<MetadataPropertyKey, HandlerMetadata[]>();
  const keys = new Set<MetadataPropertyKey>([...stored.keys(), ...standard.keys()]);
  const entries: Array<{ metadata: HandlerMetadata; propertyKey: MetadataPropertyKey }> = [];

  for (const propertyKey of keys) {
    const metadataList = [...(stored.get(propertyKey) ?? []), ...(standard.get(propertyKey) ?? [])];

    for (const metadata of metadataList) {
      entries.push({
        metadata: cloneHandlerMetadata(metadata),
        propertyKey,
      });
    }
  }

  return entries;
}

/**
 * Provides the microservice metadata symbol value.
 */
export const microserviceMetadataSymbol = standardMicroserviceMetadataKey;
