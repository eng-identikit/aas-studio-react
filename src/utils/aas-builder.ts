import { SubmodelTemplate, AssetKind, SubmodelElement, ElementQualifier, AASModel } from '@/context/AASContext';
import { fingerprint, isElementArray, mapElement, mapEnvironmentToModel, mapSubmodel, withoutChildren, type Json } from '@/utils/aas-mapper';

export interface IDTAReference {
  type: string;
  keys: Array<{ type: string; value: string }>;
}

export interface IDTAQualifier {
  type: string;
  valueType: string;
  value?: string;
  kind?: string;
}

export interface IDTASubmodelElement {
  idShort?: string;
  modelType: string;
  semanticId?: IDTAReference;
  description?: Array<{ language: string; text: string }>;
  valueType?: string;
  value?: string | unknown[] | IDTAReference;
  contentType?: string;
  min?: string;
  max?: string;
  first?: IDTAReference;
  second?: IDTAReference;
  annotations?: unknown[];
  entityType?: string;
  globalAssetId?: string;
  statements?: unknown[];
  direction?: string;
  state?: string;
  messageTopic?: string;
  observed?: IDTAReference;
  inputVariables?: unknown[];
  outputVariables?: unknown[];
  inoutputVariables?: unknown[];
  qualifiers?: IDTAQualifier[];
  typeValueListElement?: string;
}

export interface IDTASubmodel {
  modelType: 'Submodel';
  id: string;
  idShort: string;
  semanticId?: IDTAReference;
  description?: Array<{ language: string; text: string }>;
  submodelElements?: IDTASubmodelElement[];
}

export interface IDTAShell {
  modelType: 'AssetAdministrationShell';
  id: string;
  idShort: string;
  description?: Array<{ language: string; text: string }>;
  assetInformation: {
    assetKind: AssetKind;
    globalAssetId: string;
  };
  submodels?: IDTAReference[];
}

export interface IDTAEnvironment {
  assetAdministrationShells: IDTAShell[];
  submodels?: IDTASubmodel[];
  conceptDescriptions?: unknown[];
}

function buildReference(value: string): IDTAReference {
  return {
    type: 'ExternalReference',
    keys: [{ type: 'GlobalReference', value }],
  };
}

/** BasicEventElement.observed must be a ModelReference; the first key of a
 * ModelReference must be an Identifiable (AASd-123), so key type is Submodel. */
function buildModelReference(value: string): IDTAReference {
  return {
    type: 'ModelReference',
    keys: [{ type: 'Submodel', value }],
  };
}

function buildQualifiers(qualifiers: ElementQualifier[] | undefined): IDTAQualifier[] | undefined {
  if (!qualifiers?.length) return undefined;
  return qualifiers
    .filter((q) => q.type)
    .map((q) => ({
      type: q.type,
      valueType: q.valueType ?? 'xs:string',
      ...(q.value != null && q.value !== '' ? { value: q.value } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
    }));
}

/** Operation variables are wrapped: [{ value: <element> }]. */
function buildOperationVars(els: SubmodelElement[] | undefined): unknown[] | undefined {
  if (!els?.length) return undefined;
  return els.map((e) => ({ value: mapSubmodelElement(e) }));
}

const OWNED_FIELDS = ['idShort', 'semanticId', 'description', 'qualifiers', 'valueType', 'value', 'contentType',
  'min', 'max', 'first', 'second', 'entityType', 'globalAssetId', 'direction', 'state', 'messageTopic', 'observed'];

/** Unchanged languages keep their entry, edited ones get the new text, emptied ones go, new ones are appended. */
function mergeLangs(list: Json[], value: Json): Json[] | undefined {
  const filled = (l: unknown) => String(value[String(l)] ?? '').trim() !== '';
  const out = list.flatMap((e) =>
    value[String(e.language)] === e.text ? [e] : filled(e.language) ? [{ ...e, text: value[String(e.language)] }] : []);
  for (const l of Object.keys(value)) if (filled(l) && !list.some((e) => e.language === l)) out.push({ language: l, text: value[l] });
  return out.length ? out : undefined;
}

/**
 * Lossless build: start from the imported JSON. A field whose internal value still equals what the
 * mapper extracts from `raw` (`orig`) keeps raw's form; child element arrays come from the rebuilt children.
 */
function mergeRaw<T>(raw: Json, fresh: T, now: object, orig: object, fields: string[]): T {
  const out = structuredClone(raw), f = fresh as Json, n = now as Json, o = orig as Json;
  const put = (k: string, v: unknown) => { if (v === undefined) delete out[k]; else out[k] = v; };
  for (const k of fields) {
    if (JSON.stringify(n[k]) === JSON.stringify(o[k])) continue;
    if (k === 'description') {
      // The editor holds only the first described language.
      const list = (raw.description ?? []) as Json[];
      const lang = String(list.find((d) => 'text' in d)?.language ?? 'en');
      put(k, mergeLangs(list, { ...Object.fromEntries(list.map((d) => [d.language, d.text])), [lang]: n.description ?? '' }));
    } else if (k === 'value' && n.value && typeof n.value === 'object') put(k, mergeLangs((raw.value ?? []) as Json[], n.value as Json));
    else put(k, f[k]);
  }
  for (const [k, v] of Object.entries(f)) if (isElementArray(v)) out[k] = v;
  return out as T;
}

function mapSubmodelElement(el: SubmodelElement): IDTASubmodelElement {
  const fresh = buildElement(el);
  // No raw (created in Studio, old data) or type changed in the form: build as before.
  return el.raw?.modelType === el.type ? mergeRaw(el.raw, fresh, el, mapElement(el.raw), OWNED_FIELDS) : fresh;
}

function buildElement(el: SubmodelElement): IDTASubmodelElement {
  const base: Partial<IDTASubmodelElement> = {
    idShort: el.idShort,
    semanticId: el.semanticId ? buildReference(el.semanticId) : undefined,
  };
  if (el.description) base.description = [{ language: 'en', text: el.description }];
  const qualifiers = buildQualifiers(el.qualifiers);
  if (qualifiers) base.qualifiers = qualifiers;

  switch (el.type) {
    case 'Property':
      return {
        ...base,
        modelType: 'Property',
        valueType: el.valueType || 'xs:string',
        value: el.value !== undefined && el.value !== '' ? String(el.value) : undefined,
      };
    case 'MultiLanguageProperty': {
      // Omit when MLP value is empty
      const langs = el.value && typeof el.value === 'object' && !Array.isArray(el.value)
        ? Object.entries(el.value as Record<string, string>)
            .filter(([, text]) => typeof text === 'string' && text.trim() !== '')
            .map(([language, text]) => ({ language, text }))
        : [];
      return {
        ...base,
        modelType: 'MultiLanguageProperty',
        ...(langs.length ? { value: langs } : {}),
      };
    }
    case 'SubmodelElementCollection': {
      const children = (el.children || []).map((child) => mapSubmodelElement(child as SubmodelElement));
      return {
        ...base,
        modelType: 'SubmodelElementCollection',
        ...(children.length ? { value: children } : {}),
      };
    }
    case 'SubmodelElementList': {
      // Items have no idShort (AASd-120). typeValueListElement is required; derive
      // it from the items, falling back to Property for an empty list.
      const items = (el.children || []).map((child) => {
        const { idShort: _drop, ...rest } = mapSubmodelElement(child as SubmodelElement);
        return rest;
      });
      return {
        ...base,
        modelType: 'SubmodelElementList',
        typeValueListElement: items[0]?.modelType ?? 'Property',
        ...(items[0]?.modelType === 'Property' || items[0]?.modelType === 'Range' ? { valueTypeListElement: items[0].valueType } : {}),
        ...(items.length ? { value: items } : {}),
      };
    }
    case 'Range':
      return {
        ...base,
        modelType: 'Range',
        valueType: el.valueType || 'xs:double',
        ...(el.min !== undefined && el.min !== '' ? { min: el.min } : {}),
        ...(el.max !== undefined && el.max !== '' ? { max: el.max } : {}),
      };
    case 'File':
      // File.value is optional but must be non-empty when present: omit blanks.
      return {
        ...base,
        modelType: 'File',
        ...(typeof el.value === 'string' && el.value !== '' ? { value: el.value } : {}),
        contentType: el.contentType || 'application/octet-stream',
      };
    case 'Blob':
      return {
        ...base,
        modelType: 'Blob',
        contentType: el.contentType || 'application/octet-stream',
        ...(typeof el.value === 'string' && el.value !== '' ? { value: el.value } : {}),
      };
    case 'ReferenceElement':
      return {
        ...base,
        modelType: 'ReferenceElement',
        ...(typeof el.value === 'string' && el.value !== '' ? { value: buildReference(el.value) } : {}),
      };
    case 'RelationshipElement':
    case 'AnnotatedRelationshipElement': {
      // first/second are plain References: an ExternalReference is always
      // valid, while a single-key ModelReference would violate AASd-123.
      const rel: IDTASubmodelElement = {
        ...base,
        modelType: el.type,
        first: buildReference(el.first ?? ''),
        second: buildReference(el.second ?? ''),
      };
      if (el.type === 'AnnotatedRelationshipElement' && el.annotations?.length) {
        rel.annotations = el.annotations.map(mapSubmodelElement);
      }
      return rel;
    }
    case 'Entity':
      return {
        ...base,
        modelType: 'Entity',
        entityType: el.entityType ?? 'SelfManagedEntity',
        ...(el.entityType !== 'CoManagedEntity' && el.globalAssetId ? { globalAssetId: el.globalAssetId } : {}),
        ...(el.statements?.length ? { statements: el.statements.map(mapSubmodelElement) } : {}),
      };
    case 'Operation':
      return {
        ...base,
        modelType: 'Operation',
        ...(buildOperationVars(el.inputVariables) ? { inputVariables: buildOperationVars(el.inputVariables) } : {}),
        ...(buildOperationVars(el.outputVariables) ? { outputVariables: buildOperationVars(el.outputVariables) } : {}),
        ...(buildOperationVars(el.inoutputVariables) ? { inoutputVariables: buildOperationVars(el.inoutputVariables) } : {}),
      };
    case 'Capability':
      return {
        ...base,
        modelType: 'Capability',
      };
    case 'BasicEventElement':
      return {
        ...base,
        modelType: 'BasicEventElement',
        observed: buildModelReference(el.observed ?? ''),
        direction: el.direction ?? 'output',
        state: el.state ?? 'on',
        ...(el.messageTopic ? { messageTopic: el.messageTopic } : {}),
      };
    default:
      return {
        ...base,
        modelType: el.type,
      };
  }
}

/** Submodel references keep their original form and order: removed ones dropped (unless never loaded), new ones appended. */
function mergeShell(raw: Json, fresh: IDTAShell, now: Pick<AASModel, 'idShort' | 'description' | 'assetId' | 'assetKind' | 'missingSubmodels'>): IDTAShell {
  const orig = mapEnvironmentToModel({ shell: raw, submodels: [] });
  const out = mergeRaw(raw, fresh, now, orig, ['idShort', 'description']) as unknown as Json;
  const info = (out.assetInformation ??= {}) as Json;
  if (now.assetId !== orig.assetId) info.globalAssetId = fresh.assetInformation.globalAssetId;
  if (now.assetKind !== orig.assetKind) info.assetKind = fresh.assetInformation.assetKind;
  const rawRefs = (raw.submodels ?? []) as IDTAReference[];
  const rawIds = rawRefs.map((r) => r.keys.at(-1)?.value);
  const ids = [...(fresh.submodels?.map((r) => r.keys[0].value) ?? []), ...(now.missingSubmodels ?? [])];
  const refs = [...rawRefs.filter((_, i) => ids.includes(rawIds[i] ?? '')), ...(fresh.submodels ?? []).filter((r) => !rawIds.includes(r.keys[0].value))];
  if (refs.length) out.submodels = refs; else delete out.submodels;
  return out as unknown as IDTAShell;
}

export function buildAasEnvironment(
  aasIdShort: string,
  aasAssetId: string,
  aasDescription: string,
  assetKind: AssetKind,
  submodels: SubmodelTemplate[],
  /** The model's own AAS id: kept when it is a global id (urn:/http(s):), so a
   *  shell imported from a server is published back under the same id. */
  aasId?: string,
  source?: Pick<AASModel, 'raw' | 'conceptDescriptions' | 'missingSubmodels'>
): IDTAEnvironment {
  const mappedSubmodels: IDTASubmodel[] = submodels.map((sm) => {
    const isStandardId = sm.id.startsWith('urn:') || sm.id.startsWith('https:');
    const submodelElements = (sm.elements || []).map(mapSubmodelElement).filter(Boolean) as IDTASubmodelElement[];
    const fresh: IDTASubmodel = {
      modelType: 'Submodel',
      id: isStandardId || sm.raw ? sm.id : `https://aas-studio.local/submodels/${sm.id}`,
      idShort: sm.idShort,
      semanticId: sm.semanticId ? buildReference(sm.semanticId) : undefined,
      description: sm.description ? [{ language: 'en', text: sm.description }] : undefined,
      ...(submodelElements.length ? { submodelElements } : {}),
    };
    return sm.raw ? mergeRaw(sm.raw, fresh, sm, mapSubmodel(sm.raw), ['id', 'idShort', 'semanticId', 'description']) : fresh;
  });

  const submodelRefs: IDTAReference[] = mappedSubmodels.map((sm) => ({
    type: 'ModelReference',
    keys: [{ type: 'Submodel', value: sm.id }],
  }));

  const shell: IDTAShell = {
    modelType: 'AssetAdministrationShell',
    id: aasId && /^(urn:|https?:)/.test(aasId)
      ? aasId
      : `https://aas-studio.local/shells/${aasIdShort || 'default'}`,
    idShort: aasIdShort,
    description: aasDescription ? [{ language: 'en', text: aasDescription }] : undefined,
    assetInformation: {
      assetKind: assetKind || 'Instance',
      globalAssetId: aasAssetId || 'https://aas-studio.local/assets/default',
    },
    ...(submodelRefs.length ? { submodels: submodelRefs } : {}),
  };

  return {
    assetAdministrationShells: [source?.raw
      ? mergeShell(source.raw, shell, { idShort: aasIdShort, description: aasDescription, assetId: aasAssetId, assetKind, missingSubmodels: source.missingSubmodels })
      : shell],
    ...(mappedSubmodels.length ? { submodels: mappedSubmodels } : {}),
    ...(source?.conceptDescriptions?.length ? { conceptDescriptions: source.conceptDescriptions } : {}),
  };
}

/** Imported values of the elements still in the model, mirroring its tree (null = added in Studio). */
const baselineOf = (el: SubmodelElement): Json | null => el.raw?.modelType !== el.type ? null : {
  ...el.raw,
  ...(el.children && { value: el.children.map(baselineOf) }),
  ...(el.statements && { statements: el.statements.map(baselineOf) }),
  ...(el.annotations && { annotations: el.annotations.map(baselineOf) }),
};

export const serverKey = (url = '') => url.trim().replace(/\/+$/, '');

/** What to publish where. A server the model is in sync with (syncedWith) gets only what changed since then
 *  (new or different submodels, the shell if new or changed); any other server gets everything. Each sent
 *  submodel carries its imported values, so the server keeps live values the user did not edit. */
export function publishPlan(model: AASModel, env: IDTAEnvironment) {
  const shell = env.assetAdministrationShells[0];
  const built = model.submodels.map((sm, i) => ({ sm, b: env.submodels![i] }));
  const changed = new Set(built.filter(({ sm, b }) => fingerprint(b) !== sm.importHash).map(({ b }) => b.id));
  const shellChanged = !model.raw || fingerprint(shell) !== fingerprint(model.raw);
  const baselines = new Map(built.filter(({ sm }) => sm.raw).map(({ sm, b }) => [b.id, { submodelElements: sm.elements.map(baselineOf) }]));
  const forTarget = (target: string) => {
    const synced = !!model.syncedWith && serverKey(target) === model.syncedWith;
    const submodels = (env.submodels ?? []).filter((b) => !synced || changed.has(b.id));
    return {
      synced,
      environment: { ...env, assetAdministrationShells: !synced || shellChanged ? [shell] : [], submodels },
      baselines: Object.fromEntries(submodels.filter((b) => baselines.has(b.id)).map((b) => [b.id, baselines.get(b.id)])),
    };
  };
  return { shell, total: model.submodels.length, syncedWith: model.syncedWith, forTarget };
}

export type PublishPlan = ReturnType<typeof publishPlan>;

const KIDS = [['children', 'value'], ['statements', 'statements'], ['annotations', 'annotations'],
  ['inputVariables', 'inputVariables'], ['outputVariables', 'outputVariables'], ['inoutputVariables', 'inoutputVariables']] as const;

/** The element with raw taken from its built JSON `j` (same tree shape), children included. */
function rebase(el: SubmodelElement, j: Json | undefined): SubmodelElement {
  if (!j) return el;
  const out: SubmodelElement = { ...el, raw: withoutChildren(j) };
  for (const [k, jk] of KIDS) {
    const kids = j[jk] as Json[] | undefined;
    if (el[k]) out[k] = el[k]!.map((c, i) => rebase(c, k.endsWith('Variables') ? kids?.[i]?.value as Json : kids?.[i]));
  }
  return out;
}

/** After a fully successful publish, what was sent becomes the reference for the next publish to `target`.
 *  `env` is the full build of `model`, `sent` the part of it that was published. */
export function syncedAfterPublish(model: AASModel, env: IDTAEnvironment, sent: IDTAEnvironment, target: string): Partial<AASModel> {
  const sentIds = new Set((sent.submodels ?? []).map((b) => b.id));
  return {
    syncedWith: serverKey(target),
    ...(sent.assetAdministrationShells.length ? { raw: env.assetAdministrationShells[0] as unknown as Json } : {}),
    submodels: model.submodels.map((sm, i) => {
      const b = env.submodels![i];
      if (!sentIds.has(b.id)) return sm;
      const raw = b as unknown as Json;
      return { ...sm, id: b.id, raw: withoutChildren(raw), importHash: fingerprint(raw),
        elements: sm.elements.map((el, k) => rebase(el, b.submodelElements?.[k] as unknown as Json)) };
    }),
  };
}
