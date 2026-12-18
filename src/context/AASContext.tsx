import { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo, type ReactNode } from 'react';
import { useApiWrapper } from '@/api/apiWrapper';
import { useSessionContext } from '@/context/SessionContext';
import { useTranslation } from 'react-i18next';
import i18next from 'i18next';
import { enqueueSnackbar } from 'notistack';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material';
import { checkSubmodelAgainstTemplate, findTemplate } from '@/utils/template-registry';

// ═══════════════════════════════════
// TYPES
// ═══════════════════════════════════

export type VersionStatus = 'Draft' | 'Active' | 'Deprecated';
export type AssetKind = 'Instance' | 'Type';
export type ChangeType = 'added' | 'modified' | 'removed';
export type ElementType =
  | 'Property'
  | 'MultiLanguageProperty'
  | 'Range'
  | 'File'
  | 'Blob'
  | 'ReferenceElement'
  | 'RelationshipElement'
  | 'AnnotatedRelationshipElement'
  | 'Entity'
  | 'Operation'
  | 'Capability'
  | 'BasicEventElement'
  | 'SubmodelElementCollection'
  | 'SubmodelElementList';
export type XsdValueType =
  | 'xs:string'
  | 'xs:int'
  | 'xs:double'
  | 'xs:float'
  | 'xs:boolean'
  | 'xs:date'
  | 'xs:dateTime'
  | 'xs:long'
  | 'xs:short'
  | 'xs:byte'
  | 'xs:anyURI'
  | 'xs:duration'
  | 'xs:decimal';

export interface ChangeDetail {
  type: ChangeType;
  target: string;
  name: string;
  desc: string;
}

export interface AASVersion {
  version: string;
  revision: string;
  date: string;
  status: VersionStatus;
  author: string;
  changes: string;
  details: ChangeDetail[];
}

export interface AASModel {
  id: string;
  idShort: string;
  assetId: string;
  description: string;
  assetKind: AssetKind;
  versions: AASVersion[];
  submodels: SubmodelTemplate[];
  isImported?: boolean;
  documentId?: number;
  /** Local working copy has uncommitted edits — must survive a server refresh. */
  dirty?: boolean;
  /** Original JSON from import; the builder writes back everything not edited. */
  raw?: Record<string, unknown>;
  conceptDescriptions?: unknown[];
  /** Server (normalized base URL) whose state raw/importHash reflect: publishing there sends only changes. */
  syncedWith?: string;
  /** Shell submodel references whose submodel was not loaded at import: kept on export and publish. */
  missingSubmodels?: string[];
}

/** IDTA qualifier — `SMT/Cardinality` (One, ZeroToOne, …) drives `required`. */
export interface ElementQualifier {
  type: string;
  valueType?: XsdValueType;
  value?: string;
  kind?: 'ConceptQualifier' | 'TemplateQualifier' | 'ValueQualifier';
}

export interface SubmodelElement {
  idShort: string;
  type: ElementType;
  valueType?: XsdValueType;
  semanticId?: string;
  description?: string;
  required: boolean;
  value?: string | Record<string, string>;
  contentType?: string;                       // File | Blob
  min?: string;                               // Range
  max?: string;                               // Range
  first?: string;                             // RelationshipElement (first key value)
  second?: string;                            // RelationshipElement
  annotations?: SubmodelElement[];            // AnnotatedRelationshipElement
  entityType?: 'CoManagedEntity' | 'SelfManagedEntity'; // Entity
  globalAssetId?: string;                     // Entity
  statements?: SubmodelElement[];             // Entity
  inputVariables?: SubmodelElement[];         // Operation
  outputVariables?: SubmodelElement[];        // Operation
  inoutputVariables?: SubmodelElement[];      // Operation
  direction?: 'input' | 'output';             // BasicEventElement
  state?: 'on' | 'off';                       // BasicEventElement
  messageTopic?: string;                      // BasicEventElement
  observed?: string;                          // BasicEventElement (first key value)
  qualifiers?: ElementQualifier[];
  /** EU regulation article reference (e.g. "EU 2023/1542, Annex XIII"). */
  legalRef?: string;
  children?: SubmodelElement[];               // SEC | SEL
  /** Original JSON from import, without child elements (they carry their own). */
  raw?: Record<string, unknown>;
}

/** Children share the full element shape (nested structures are recursive). */
export type SubmodelElementChild = SubmodelElement;

export interface SubmodelTemplate {
  id: string;
  idShort: string;
  semanticId: string;
  description: string;
  category: string;
  elements: SubmodelElement[];
  /** Original JSON from import, without submodelElements. */
  raw?: Record<string, unknown>;
  /** fingerprint() of the imported submodel: publish sends it only when the build differs. */
  importHash?: string;
}

export interface ValidationFinding {
  path: string;
  msg: string;
  rule: string;
}

export interface ValidationResult {
  errors: ValidationFinding[];
  warnings: ValidationFinding[];
  infos: ValidationFinding[];
  valid: boolean;
}

// ═══════════════════════════════════
// SUBMODEL CATALOG
// ═══════════════════════════════════

export const SM_CATALOG: SubmodelTemplate[] = [
  {
    id: 'smt-nameplate', idShort: 'Nameplate',
    semanticId: 'urn:idta:aas:submodel:Nameplate:1:0',
    description: 'Identificazione produttore IEC 61406', category: 'Identification',
    elements: [
      { idShort: 'ManufacturerName', type: 'MultiLanguageProperty', semanticId: '0173-1#02-AAO677#002', required: true },
      { idShort: 'ManufacturerProductDesignation', type: 'MultiLanguageProperty', semanticId: '0173-1#02-AAW338#001', required: true },
      { idShort: 'SerialNumber', type: 'Property', valueType: 'xs:string', semanticId: '0173-1#02-AAM556#002', required: false },
      { idShort: 'YearOfConstruction', type: 'Property', valueType: 'xs:string', semanticId: '0173-1#02-AAP906#001', required: false },
    ],
  },
  {
    id: 'smt-identification', idShort: 'Identification',
    semanticId: 'urn:idta:aas:submodel:Identification:1:0',
    description: 'Dati identificazione ECLASS', category: 'Identification',
    elements: [
      { idShort: 'ManufacturerId', type: 'Property', valueType: 'xs:string', semanticId: '0173-1#02-AAO677#002', required: true },
      { idShort: 'AssetId', type: 'Property', valueType: 'xs:string', semanticId: 'urn:idta:id:AssetId', required: true },
      { idShort: 'ProductType', type: 'Property', valueType: 'xs:string', semanticId: '0173-1#02-AAO057#002', required: false },
    ],
  },
  {
    id: 'smt-techdata', idShort: 'TechnicalData',
    semanticId: 'urn:idta:aas:submodel:TechnicalData:1:2',
    description: 'Proprietà tecniche IEC 61360', category: 'Technical',
    elements: [
      {
        idShort: 'GeneralInformation', type: 'SubmodelElementCollection', semanticId: 'urn:idta:td:GeneralInfo', required: true,
        children: [
          { idShort: 'ManufacturerName', type: 'Property', valueType: 'xs:string', required: true },
          { idShort: 'ProductArticleNumber', type: 'Property', valueType: 'xs:string', required: false },
        ],
      },
      { idShort: 'TechnicalProperties', type: 'SubmodelElementCollection', semanticId: 'urn:idta:td:TechProps', required: true, children: [] },
    ],
  },
  {
    id: 'smt-documentation', idShort: 'HandoverDocumentation',
    semanticId: 'urn:idta:aas:submodel:HandoverDocumentation:1:2',
    description: 'Documentazione tecnica', category: 'Documentation',
    elements: [
      {
        idShort: 'DocumentationCollection', type: 'SubmodelElementCollection', semanticId: 'urn:idta:doc:Collection', required: true,
        children: [
          { idShort: 'DocumentId', type: 'Property', valueType: 'xs:string', required: true },
          { idShort: 'DocumentTitle', type: 'MultiLanguageProperty', required: true },
          { idShort: 'DocumentFile', type: 'File', required: true },
        ],
      },
    ],
  },
  {
    id: 'smt-opdata', idShort: 'OperationalData',
    semanticId: 'urn:idta:aas:submodel:OperationalData:1:0',
    description: 'Dati operativi real-time', category: 'Operational',
    elements: [
      { idShort: 'OperatingHours', type: 'Property', valueType: 'xs:double', semanticId: '0173-1#02-AAV184#001', required: false },
      { idShort: 'CycleCount', type: 'Property', valueType: 'xs:int', semanticId: 'urn:idta:op:CycleCount', required: false },
      { idShort: 'CurrentTemperature', type: 'Property', valueType: 'xs:double', semanticId: '0173-1#02-AAV232#001', required: false },
    ],
  },
  {
    id: 'smt-maintenance', idShort: 'PredictiveMaintenance',
    semanticId: 'urn:idta:aas:submodel:PredictiveMaintenance:1:0',
    description: 'Manutenzione predittiva', category: 'Maintenance',
    elements: [
      {
        idShort: 'MaintenanceSchedule', type: 'SubmodelElementCollection', semanticId: 'urn:idta:pm:Schedule', required: true,
        children: [
          { idShort: 'NextMaintenanceDate', type: 'Property', valueType: 'xs:date', required: true },
          { idShort: 'MaintenanceInterval', type: 'Property', valueType: 'xs:duration', required: false },
        ],
      },
      { idShort: 'RemainingUsefulLife', type: 'Property', valueType: 'xs:double', semanticId: 'urn:idta:pm:RUL', required: false },
      { idShort: 'HealthIndex', type: 'Property', valueType: 'xs:double', semanticId: 'urn:idta:pm:HealthIndex', required: false },
    ],
  },
  {
    id: 'smt-carbonfoot', idShort: 'CarbonFootprint',
    semanticId: 'urn:idta:aas:submodel:CarbonFootprint:1:0',
    description: 'PCF Catena-X', category: 'Sustainability',
    elements: [
      {
        idShort: 'PCFCalculation', type: 'SubmodelElementCollection', semanticId: 'urn:idta:cf:PCF', required: true,
        children: [
          { idShort: 'CO2EquivalentTotal', type: 'Property', valueType: 'xs:double', required: true },
          { idShort: 'ReferenceUnit', type: 'Property', valueType: 'xs:string', required: true },
        ],
      },
    ],
  },
  {
    id: 'smt-bom', idShort: 'BillOfMaterial',
    semanticId: 'urn:idta:aas:submodel:BOM:1:0',
    description: 'Distinta base (BOM)', category: 'Structure',
    elements: [
      {
        idShort: 'BOMEntries', type: 'SubmodelElementCollection', semanticId: 'urn:idta:bom:Entries', required: true,
        children: [
          { idShort: 'PartNumber', type: 'Property', valueType: 'xs:string', required: true },
          { idShort: 'Quantity', type: 'Property', valueType: 'xs:int', required: true },
          { idShort: 'PartReference', type: 'ReferenceElement', required: false },
        ],
      },
    ],
  },
];

// ═══════════════════════════════════
// API → MODEL MAPPER
// ═══════════════════════════════════

const SNAPSHOT_KEYS = ['submodels', 'idShort', 'assetId', 'description', 'assetKind', 'raw', 'conceptDescriptions', 'syncedWith', 'missingSubmodels'] as const;

/** Model fields a commit snapshot carries. Older snapshots lack some: callers fall back. */
export const snapshotOf = (src: unknown): Partial<AASModel> => {
  const o = (src ?? {}) as Record<string, unknown>;
  return Object.fromEntries(SNAPSHOT_KEYS.filter(k => o[k] != null).map(k => [k, o[k]]));
};

/** Document row + HEAD snapshot → model; the row holds only the header as first created. */
export function mapDocumentToModel(doc: any, content: unknown = null): AASModel {
  const head = doc.head;
  return {
    id: doc.aas_id,
    documentId: doc.document_id,
    idShort: doc.id_short,
    assetId: doc.asset_id,
    description: doc.description || '',
    assetKind: doc.asset_kind as AssetKind,
    versions: head ? [{
      version: head.version,
      revision: head.revision,
      date: head.createdAt,
      status: head.status as VersionStatus,
      author: head.author
        ? `${head.author.user?.name ?? ''} ${head.author.user?.surname ?? ''}`.trim()
        : '',
      changes: head.message,
      details: (head.diffs ?? []).map((d: any) => ({
        type: d.change_type as ChangeType,
        target: d.target,
        name: d.name,
        desc: d.description ?? '',
      })),
    }] : [],
    submodels: [],
    ...snapshotOf(content),
  };
}

// kept for legacy reference only — removed from runtime use
// (was: MOCK_AAS_DB — now seeded via aas-studio-api/scripts/seed-mock-data.js)

// placeholder so the old export still type-checks if referenced elsewhere
export const MOCK_AAS_DB: AASModel[] = [];


// ═══════════════════════════════════
// VALIDATION ENGINE
// ═══════════════════════════════════

export function validateAAS(
  aas: { idShort: string; assetId: string },
  sms: SubmodelTemplate[]
): ValidationResult {
  const errors: ValidationFinding[] = [];
  const warnings: ValidationFinding[] = [];
  const infos: ValidationFinding[] = [];

  const addFinding = (collection: ValidationFinding[], path: string, msg: string, rule: string) => {
    collection.push({ path, msg, rule });
  };

  const validateIdShort = (idShort: string | undefined, path: string, emptyRule: string, formatRule: string) => {
    if (!idShort?.trim()) {
      addFinding(errors, path, 'idShort obbligatorio', emptyRule);
    } else if (!/^[a-zA-Z_]\w*$/.test(idShort)) {
      addFinding(errors, path, `"${idShort}" non valido`, formatRule);
    }
  };

  validateIdShort(aas.idShort, 'AAS', 'AAS-001', 'AAS-002');

  if (!aas.assetId?.trim()) addFinding(errors, 'AAS.assetId', 'globalAssetId obbligatorio', 'AAS-003');
  else if (!aas.assetId.startsWith('urn:')) addFinding(warnings, 'AAS.assetId', 'Formato URN raccomandato', 'W001');

  if (!sms.length) addFinding(warnings, 'AAS', 'Nessun submodel', 'W002');

  const sIds = new Set<string>();
  sms.forEach((s, i) => {
    const p = `SM[${i}] "${s.idShort || '?'}"`;
    validateIdShort(s.idShort, p, 'SM-001', 'SM-002');

    if (s.idShort && sIds.has(s.idShort)) addFinding(errors, p, `"${s.idShort}" duplicato`, 'SM-003');
    if (s.idShort) sIds.add(s.idShort);

    if (!s.semanticId?.trim()) addFinding(warnings, p, 'semanticId mancante', 'SW001');
    if (!s.elements?.length) addFinding(infos, p, 'Submodel vuoto', 'SI001');

    // Template cross-check: if this submodel's semanticId matches a known
    // template (built-in catalog or IDTA registry), flag mandatory template
    // elements that are missing and type mismatches.
    const tpl = findTemplate(s.semanticId, SM_CATALOG);
    if (tpl && tpl !== s) {
      const tplRes = checkSubmodelAgainstTemplate(s, tpl, p);
      errors.push(...tplRes.errors);
      warnings.push(...tplRes.warnings);
    }

    // Recursive walk: containers (SEC/SEL), Entity statements, ARE annotations
    // and Operation variables all get the same per-element rules.
    const walkElement = (el: SubmodelElement, ep: string, listItem: boolean) => {
      // AASd-120: list items must NOT have an idShort.
      if (!listItem) validateIdShort(el.idShort, ep, 'EL-001', 'EL-002');
      else if (el.idShort) addFinding(warnings, ep, 'Gli item di una SubmodelElementList non dovrebbero avere idShort (AASd-120)', 'EL-120');

      if (el.type === 'Property') {
        if (!el.valueType) addFinding(errors, ep, 'valueType obbligatorio', 'EL-004');
        const v = typeof el.value === 'string' ? el.value : '';
        if (v) {
          if (el.valueType === 'xs:int' && isNaN(parseInt(v))) addFinding(errors, ep, `"${v}" non intero`, 'EL-005');
          if ((el.valueType === 'xs:double' || el.valueType === 'xs:float') && isNaN(parseFloat(v))) addFinding(errors, ep, `"${v}" non numero`, 'EL-006');
          if (el.valueType === 'xs:boolean' && !['true', 'false', '0', '1'].includes(v.toLowerCase())) addFinding(errors, ep, `"${v}" non booleano`, 'EL-007');
        }
      }
      if (el.type === 'Range') {
        if (!el.valueType) addFinding(errors, ep, 'valueType obbligatorio', 'EL-004');
        const min = el.min?.trim(), max = el.max?.trim();
        if (min && isNaN(parseFloat(min))) addFinding(errors, ep, `min "${min}" non numerico`, 'EL-010');
        if (max && isNaN(parseFloat(max))) addFinding(errors, ep, `max "${max}" non numerico`, 'EL-010');
        if (min && max && !isNaN(parseFloat(min)) && !isNaN(parseFloat(max)) && parseFloat(min) > parseFloat(max))
          addFinding(errors, ep, `min (${min}) > max (${max})`, 'EL-010');
      }
      if (el.type === 'RelationshipElement' || el.type === 'AnnotatedRelationshipElement') {
        if (!el.first?.trim()) addFinding(errors, ep, 'Riferimento "first" obbligatorio', 'EL-011');
        if (!el.second?.trim()) addFinding(errors, ep, 'Riferimento "second" obbligatorio', 'EL-011');
      }
      if (el.type === 'BasicEventElement' && !el.observed?.trim())
        addFinding(errors, ep, 'Riferimento "observed" obbligatorio', 'EL-012');
      if (el.type === 'Entity' && el.entityType !== 'CoManagedEntity' && !el.globalAssetId?.trim())
        addFinding(warnings, ep, 'globalAssetId raccomandato per SelfManagedEntity', 'EW001');
      if (el.type === 'SubmodelElementList') {
        const kinds = new Set((el.children || []).map(c => c.type));
        if (kinds.size > 1) addFinding(errors, ep, 'Gli item di una lista devono essere tutti dello stesso tipo (AASd-108)', 'EL-013');
      }

      if (!el.semanticId) addFinding(infos, ep, 'semanticId mancante', 'EI001');

      const VALUE_TYPES: ElementType[] = ['Property', 'MultiLanguageProperty', 'File', 'Blob', 'ReferenceElement'];
      if (el.required && VALUE_TYPES.includes(el.type)) {
        const isEmpty = el.value === undefined || el.value === ''
          || (typeof el.value === 'object' && Object.keys(el.value).length === 0);
        if (isEmpty) addFinding(errors, ep, 'Campo required vuoto', 'EL-008');
      }
      if (el.required && el.type === 'Range' && !el.min?.trim() && !el.max?.trim())
        addFinding(errors, ep, 'Campo required vuoto', 'EL-008');

      const walkGroup = (items: SubmodelElement[] | undefined, label: string, asListItems = false) => {
        if (!items?.length) return;
        const dup = new Set<string>();
        items.forEach((c, ci) => {
          const cp = `${ep} → ${label}${c.idShort || `[${ci}]`}`;
          if (c.idShort && dup.has(c.idShort)) addFinding(errors, cp, `"${c.idShort}" duplicato`, 'EL-003');
          if (c.idShort) dup.add(c.idShort);
          walkElement(c, cp, asListItems);
        });
      };
      if (el.type === 'SubmodelElementCollection') walkGroup(el.children, '');
      if (el.type === 'SubmodelElementList') walkGroup(el.children, '', true);
      walkGroup(el.statements, 'stmt ');
      walkGroup(el.annotations, 'ann ');
      walkGroup(el.inputVariables, 'in ');
      walkGroup(el.outputVariables, 'out ');
      walkGroup(el.inoutputVariables, 'inout ');
    };

    const eIds = new Set<string>();
    (s.elements || []).forEach((el, ei) => {
      const ep = `${p} → ${el.idShort || `[${ei}]`}`;
      if (el.idShort && eIds.has(el.idShort)) addFinding(errors, ep, `"${el.idShort}" duplicato`, 'EL-003');
      if (el.idShort) eIds.add(el.idShort);
      walkElement(el, ep, false);
    });
  });

  return { errors, warnings, infos, valid: errors.length === 0 };
}

// ═══════════════════════════════════
// CONTEXT
// ═══════════════════════════════════

interface AASContextType {
  selectedModelId: string;
  setSelectedModelId: (id: string) => void;
  availableModels: AASModel[];
  currentModel: AASModel;
  currentVersion: AASVersion;
  loading: boolean;
  createModel: (data: { idShort: string; assetId: string; description: string; assetKind: AssetKind }) => void;
  deleteModel: () => void;
  updateCurrentModel: (patch: Partial<AASModel>) => void;
  updateVersionStatus: (status: VersionStatus) => void;
  addSubmodel: (sm: SubmodelTemplate) => void;
  removeSubmodel: (id: string) => void;
  updateSubmodel: (smId: string, patch: Partial<SubmodelTemplate>) => void;
  updateElement: (smId: string, elIdx: number, field: string, value: string | Record<string, string>) => void;
  updateChild: (smId: string, elIdx: number, path: number[], field: string, value: string) => void;
  /** Append `el` to the submodel root (parentPath []) or to a container's children. */
  addElementAt: (smId: string, parentPath: number[], el: SubmodelElement) => void;
  /** Replace the element addressed by `path` (root index + child indices). */
  replaceElementAt: (smId: string, path: number[], el: SubmodelElement) => void;
  /** Remove the element addressed by `path`. */
  removeElementAt: (smId: string, path: number[]) => void;
  importAas: (model: AASModel) => void;
  setSubmodels: (sms: SubmodelTemplate[]) => void;
  /** Reload from the server. Pass the id of a just-committed model so its
   *  local working copy is replaced by the server snapshot (drops dirty). */
  refreshModels: (committedId?: string) => Promise<void>;
  clearDirty: (id: string) => void;
}

const AASContext = createContext<AASContextType | null>(null);

export function AASProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const api = useApiWrapper();
  const { operator } = useSessionContext();
  // useApiWrapper returns a fresh object every render; route calls through a ref
  // so the callbacks below stay referentially stable.
  const apiRef = useRef(api);
  apiRef.current = api;

  const [loading, setLoading] = useState(true);
  const [availableModels, setAvailableModels] = useState<AASModel[]>(() => {
    const saved = localStorage.getItem('aas_studio_models');
    return saved ? JSON.parse(saved) : [];
  });
  const [selectedModelId, setSelectedModelId] = useState(() => {
    const saved = localStorage.getItem('aas_studio_models');
    const models: AASModel[] = saved ? JSON.parse(saved) : [];
    return models[0]?.id || '';
  });

  // ── Write-through localStorage cache ──────────────────────────────────────
  // Keep a ref mirroring state so refreshModels can merge against the latest
  // working copy without re-subscribing on every change.
  const availableModelsRef = useRef(availableModels);
  // Serializing every model on every keystroke froze typing on large AAS trees;
  // debounce the write and flush on unload / unmount so nothing is lost.
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const storageFailed = useRef(false);
  // Storage full (QuotaExceededError): the in-memory copy is intact, warn once per failure streak.
  const saveModels = useCallback((models: AASModel[]) => {
    try {
      localStorage.setItem('aas_studio_models', JSON.stringify(models));
      storageFailed.current = false;
    } catch {
      if (!storageFailed.current) enqueueSnackbar(i18next.t('editor.storageFull'), { variant: 'error', persist: true });
      storageFailed.current = true;
    }
  }, []);
  const persistNow = useCallback(() => {
    if (persistTimer.current) {
      clearTimeout(persistTimer.current);
      persistTimer.current = null;
    }
    saveModels(availableModelsRef.current);
  }, [saveModels]);
  useEffect(() => {
    availableModelsRef.current = availableModels;
    if (!loading) {
      if (persistTimer.current) clearTimeout(persistTimer.current);
      persistTimer.current = setTimeout(persistNow, 300);
    }
  }, [availableModels, loading, persistNow]);
  useEffect(() => {
    window.addEventListener('beforeunload', persistNow);
    return () => {
      window.removeEventListener('beforeunload', persistNow);
      if (persistTimer.current) persistNow();
    };
  }, [persistNow]);

  // ── Load from API ──────────────────────────────────────────────────────────
  const refreshModels = useCallback(async (committedId?: string) => {
    setLoading(true);
    try {
      const listRes = await apiRef.current.get<{ total: number; documents: any[] }>('/v1/aas');
      // apiWrapper never throws: on 401/refresh-failure/network error it returns
      // an { status: 'Error' } envelope. Treat that as "could not load" and bail
      // WITHOUT touching state or localStorage — otherwise a transient auth/network
      // failure would overwrite the cached list with an empty one and make a
      // populated DB look empty.
      if (listRes.status === 'Error' || (listRes.statusCode ?? 0) >= 400) return;
      const documents: any[] = listRes.data?.documents ?? [];

      const serverModels = await Promise.all(
        documents.map(async (doc) => {
          let content: unknown = null;
          try {
            const ckRes = await apiRef.current.get<{ content: unknown }>(`/v1/aas/${doc.document_id}/checkout`);
            content = ckRes.data?.content ?? null;
          } catch { /* snapshot missing — show empty submodels */ }
          return mapDocumentToModel(doc, content);
        })
      );

      // Non-destructive merge: never clobber the user's working copy.
      //  • dirty models (uncommitted editor changes) are kept as-is, only their
      //    server-side metadata (documentId, versions) is synced.
      //  • locally created models not yet saved to the server are preserved.
      const prev = availableModelsRef.current;
      const serverById = new Map(serverModels.map(m => [m.id, m]));
      const preserved = prev
        // A just-committed model (committedId) is intentionally NOT preserved:
        // adopt the server snapshot so it reflects the persisted state.
        .filter(lm => lm.id !== committedId && (lm.dirty || (!lm.documentId && !serverById.has(lm.id))))
        .map(lm => {
          const s = serverById.get(lm.id);
          return s ? { ...lm, documentId: s.documentId, versions: s.versions } : lm;
        });
      const preservedIds = new Set(preserved.map(m => m.id));
      const fresh = serverModels.filter(m => !preservedIds.has(m.id));
      const merged = [...fresh, ...preserved];

      setAvailableModels(merged);
      if (merged.length > 0) {
        setSelectedModelId(prevId => merged.find(m => m.id === prevId) ? prevId : merged[0].id);
      }
      saveModels(merged);
    } catch {
      // API unreachable — keep whatever is in localStorage (already in state)
    } finally {
      setLoading(false);
    }
  }, [saveModels]);

  // Load the list only once the session is authenticated. AASProvider mounts at
  // the app root (above the login flow), so firing on bare mount could hit /v1/aas
  // with no/expired token and get a silent failure. Re-runs on login and on token
  // refresh; when there is no token, stop the initial spinner instead of hanging.
  const authToken = operator.auth_token;
  useEffect(() => {
    if (authToken) refreshModels();
    else setLoading(false);
  }, [authToken, refreshModels]);

  const currentModel = availableModels.find(m => m.id === selectedModelId) || availableModels[0];

  const currentVersion = useMemo<AASVersion>(() => currentModel?.versions?.[0] || {
    version: '1.0.0', revision: 'A', date: new Date().toISOString(), status: 'Draft',
    author: 'System', changes: 'Model state', details: []
  }, [currentModel]);

  const createModel = useCallback((data: { idShort: string; assetId: string; description: string; assetKind: AssetKind }) => {
    const id = `aas-${data.idShort.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}`;
    const newModel: AASModel = {
      id,
      idShort: data.idShort,
      assetId: data.assetId,
      description: data.description,
      assetKind: data.assetKind,
      versions: [{ version: '1.0.0', revision: 'A', date: new Date().toISOString(), status: 'Draft', author: 'User', changes: 'Initial creation', details: [] }],
      submodels: [],
      // Not persisted server-side yet: show "Non salvato" and survive refresh merges.
      dirty: true,
    };
    setAvailableModels(prev => [...prev, newModel]);
    setSelectedModelId(id);
  }, []);

  // Delete only the currently selected model. Removes it locally (and from the
  // server if it was committed) and selects the next remaining model.
  const deleteModel = useCallback(async () => {
    const models = availableModelsRef.current;
    const target = models.find(m => m.id === selectedModelId);
    if (!target) return;
    const next = models.filter(m => m.id !== target.id);
    setAvailableModels(next);
    setSelectedModelId(next[0]?.id ?? '');
    if (target.documentId) {
      try { await apiRef.current.delete(`/v1/aas/${target.documentId}`); } catch { /* local removal stands */ }
    }
  }, [selectedModelId]);

  const updateCurrentModel = useCallback((patch: Partial<AASModel>) => {
    setAvailableModels(prev => prev.map(m =>
      m.id === selectedModelId ? { ...m, ...patch, dirty: true } : m
    ));
  }, [selectedModelId]);

  const clearDirty = useCallback((id: string) => {
    setAvailableModels(prev => prev.map(m => m.id === id ? { ...m, dirty: false } : m));
  }, []);

  const setSubmodels = useCallback((sms: SubmodelTemplate[]) => {
    updateCurrentModel({ submodels: sms });
  }, [updateCurrentModel]);

  const addSubmodel = useCallback((sm: SubmodelTemplate) => {
    setAvailableModels(prev => prev.map(m =>
      m.id === selectedModelId ? { ...m, submodels: [...m.submodels, sm], dirty: true } : m
    ));
  }, [selectedModelId]);

  const removeSubmodel = useCallback((id: string) => {
    setAvailableModels(prev => prev.map(m =>
      m.id === selectedModelId ? { ...m, submodels: m.submodels.filter(s => s.id !== id), dirty: true } : m
    ));
  }, [selectedModelId]);

  const updateSubmodel = useCallback((smId: string, patch: Partial<SubmodelTemplate>) => {
    setAvailableModels(prev => prev.map(m => {
      if (m.id !== selectedModelId) return m;
      return { ...m, dirty: true, submodels: m.submodels.map(s => s.id === smId ? { ...s, ...patch } : s) };
    }));
  }, [selectedModelId]);

  const updateElement = useCallback((smId: string, elIdx: number, field: string, value: string | Record<string, string>) => {
    setAvailableModels(prev => prev.map(m => {
      if (m.id !== selectedModelId) return m;
      return {
        ...m,
        dirty: true,
        submodels: m.submodels.map(s => {
          if (s.id !== smId) return s;
          const elements = [...s.elements];
          elements[elIdx] = { ...elements[elIdx], [field]: value };
          return { ...s, elements };
        })
      };
    }));
  }, [selectedModelId]);

  const updateChild = useCallback((smId: string, elIdx: number, path: number[], field: string, value: string) => {
    // Recursively rebuild the children chain along `path` touching only nodes on that path.
    const setIn = (children: SubmodelElementChild[], [head, ...rest]: number[]): SubmodelElementChild[] => {
      const next = [...children];
      next[head] = rest.length === 0
        ? { ...next[head], [field]: value }
        : { ...next[head], children: setIn(next[head].children || [], rest) };
      return next;
    };
    setAvailableModels(prev => prev.map(m => {
      if (m.id !== selectedModelId) return m;
      return {
        ...m,
        dirty: true,
        submodels: m.submodels.map(s => {
          if (s.id !== smId) return s;
          const elements = [...s.elements];
          elements[elIdx] = { ...elements[elIdx], children: setIn(elements[elIdx].children || [], path) };
          return { ...s, elements };
        })
      };
    }));
  }, [selectedModelId]);

  // Structural mutations for the element editor. `path`: first index addresses
  // the root element, the rest descend through `children`.
  const mutateElements = useCallback((smId: string, fn: (elements: SubmodelElement[]) => SubmodelElement[]) => {
    setAvailableModels(prev => prev.map(m => {
      if (m.id !== selectedModelId) return m;
      return {
        ...m,
        dirty: true,
        submodels: m.submodels.map(s => (s.id === smId ? { ...s, elements: fn(s.elements || []) } : s)),
      };
    }));
  }, [selectedModelId]);

  const addElementAt = useCallback((smId: string, parentPath: number[], el: SubmodelElement) => {
    const appendIn = (list: SubmodelElement[], [head, ...rest]: number[]): SubmodelElement[] => {
      if (head === undefined) return [...list, el];
      const next = [...list];
      next[head] = { ...next[head], children: appendIn(next[head].children || [], rest) };
      return next;
    };
    mutateElements(smId, (elements) => appendIn(elements, parentPath));
  }, [mutateElements]);

  const replaceElementAt = useCallback((smId: string, path: number[], el: SubmodelElement) => {
    const setIn = (list: SubmodelElement[], [head, ...rest]: number[]): SubmodelElement[] => {
      const next = [...list];
      next[head] = rest.length === 0 ? el : { ...next[head], children: setIn(next[head].children || [], rest) };
      return next;
    };
    if (!path.length) return;
    mutateElements(smId, (elements) => setIn(elements, path));
  }, [mutateElements]);

  const removeElementAt = useCallback((smId: string, path: number[]) => {
    const dropIn = (list: SubmodelElement[], [head, ...rest]: number[]): SubmodelElement[] => {
      if (rest.length === 0) return list.filter((_, i) => i !== head);
      const next = [...list];
      next[head] = { ...next[head], children: dropIn(next[head].children || [], rest) };
      return next;
    };
    if (!path.length) return;
    mutateElements(smId, (elements) => dropIn(elements, path));
  }, [mutateElements]);

  const updateVersionStatus = useCallback((status: VersionStatus) => {
    // 1. Aggiorna subito localStorage/stato locale
    setAvailableModels(prev => prev.map(m => {
      if (m.id !== selectedModelId) return m;
      const versions = [...m.versions];
      versions[0] = { ...versions[0], status, date: new Date().toISOString() };
      return { ...m, versions };
    }));

    // 2. Se il modello è collegato al DB, sincronizza lo stato del commit HEAD
    const model = availableModelsRef.current.find(m => m.id === selectedModelId);
    if (model?.documentId) {
      (async () => {
        try {
          const docRes = await apiRef.current.get<{ document: any; head: { commit_id: number } | null; refs: any[] }>(
            `/v1/aas/${model.documentId}`
          );
          const headCommitId = docRes.data?.head?.commit_id;
          if (headCommitId) {
            await apiRef.current.put(`/v1/aas/${model.documentId}/commits/${headCommitId}/status`, { status });
          }
        } catch {
          // Fallback silenzioso — lo stato è già salvato in localStorage
        }
      })();
    }
  }, [selectedModelId]);

  // Same id already loaded: ask (open it, or replace the working copy keeping its documentId so
  // the next commit goes to the same document instead of failing on the unique aas_id).
  const [pendingImport, setPendingImport] = useState<AASModel | null>(null);
  const lastPending = useRef<AASModel | null>(null);
  lastPending.current = pendingImport ?? lastPending.current; // keeps the text during the close animation
  const pendingExisting = availableModels.find(m => m.id === lastPending.current?.id);
  const importAas = useCallback((model: AASModel) => {
    const imported = { ...model, isImported: true };
    if (availableModelsRef.current.some(m => m.id === imported.id)) setPendingImport(imported);
    else {
      setAvailableModels(prev => [...prev, imported]);
      setSelectedModelId(imported.id);
    }
  }, []);
  const resolveImport = (replace: boolean) => {
    if (!pendingImport) return;
    if (replace) setAvailableModels(prev => prev.some(m => m.id === pendingImport.id)
      ? prev.map(m => m.id === pendingImport.id ? { ...pendingImport, documentId: m.documentId, versions: m.versions } : m)
      : [...prev, pendingImport]);
    setSelectedModelId(pendingImport.id);
    setPendingImport(null);
  };

  const value = useMemo(() => ({
    selectedModelId,
    setSelectedModelId,
    availableModels,
    currentModel,
    currentVersion,
    loading,
    createModel,
    deleteModel,
    updateCurrentModel,
    updateVersionStatus,
    addSubmodel,
    removeSubmodel,
    updateSubmodel,
    updateElement,
    updateChild,
    addElementAt,
    replaceElementAt,
    removeElementAt,
    importAas,
    setSubmodels,
    refreshModels,
    clearDirty,
  }), [
    selectedModelId, availableModels, currentModel, currentVersion, loading,
    createModel, deleteModel, updateCurrentModel, updateVersionStatus,
    addSubmodel, removeSubmodel, updateSubmodel, updateElement, updateChild,
    addElementAt, replaceElementAt, removeElementAt,
    importAas, setSubmodels, refreshModels, clearDirty,
  ]);

  return (
    <AASContext.Provider value={value}>
      {children}
      <Dialog open={!!pendingImport} onClose={() => resolveImport(false)}>
        <DialogTitle>{t('importExists.title')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('importExists.text', { name: lastPending.current?.idShort })}</DialogContentText>
          {pendingExisting?.dirty && <Alert severity="warning" sx={{ mt: 2 }}>{t('importExists.dirty')}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button color={pendingExisting?.dirty ? 'warning' : 'primary'} onClick={() => resolveImport(true)}>
            {t('importExists.replace')}
          </Button>
          <Button variant="contained" autoFocus onClick={() => resolveImport(false)}>{t('importExists.open')}</Button>
        </DialogActions>
      </Dialog>
    </AASContext.Provider>
  );
}

export function useAASContext(): AASContextType {
  const ctx = useContext(AASContext);
  if (!ctx) throw new Error('useAASContext must be used within AASProvider');
  return ctx;
}
