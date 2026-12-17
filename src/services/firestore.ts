import {
  getFirestore,
  collection,
  doc,
  setDoc,
  deleteDoc,
  getDocs,
  getDoc,
  onSnapshot,
  query,
  orderBy,
  writeBatch
} from 'firebase/firestore';
import { app, auth } from './firebaseAuth';
import firebaseConfig from '../../firebase-applet-config.json';
import { InventoryItem, GoogleSheetConfig } from '../types/inventory';

export const db = getFirestore(app, (firebaseConfig as any).firestoreDatabaseId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errMsg = error instanceof Error ? error.message : String(error);

  // Safe developer logging without leaking PII (email, tenant, tokens)
  if (import.meta.env.DEV) {
    console.error(`[Firestore Error - ${operationType}] Path: ${path || 'unknown'} - Message:`, errMsg);
  }

  // User-facing sanitized error to prevent leaking internal database schemas or identity details
  throw new Error(`Falha na operação (${operationType}). Verifique sua conexão e permissões.`);
}

// Subscribe to real-time inventory updates
export function subscribeToInventory(
  onData: (items: InventoryItem[]) => void,
  onError?: (err: Error) => void
) {
  const path = 'inventory';
  const q = query(collection(db, path), orderBy('itemNumber', 'asc'));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: InventoryItem[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as InventoryItem;
        items.push({
          ...data,
          id: docSnap.id
        });
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e: any) {
        if (onError) onError(e);
      }
    }
  );
}

// Helper to strip undefined fields so Firestore doesn't reject writes
export function sanitizeForFirestore<T extends Record<string, any>>(obj: T): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val !== undefined) {
      clean[key] = val;
    }
  }
  return clean;
}

// Save or Update single inventory item
export async function saveInventoryItemFirestore(item: InventoryItem): Promise<void> {
  const path = `inventory/${item.id}`;
  try {
    await setDoc(doc(db, 'inventory', item.id), sanitizeForFirestore(item), { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Delete inventory item
export async function deleteInventoryItemFirestore(itemId: string): Promise<void> {
  const path = `inventory/${itemId}`;
  try {
    await deleteDoc(doc(db, 'inventory', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function normalizeForFirestoreRules(item: InventoryItem): InventoryItem {
  const termoUpper = String(item.termoAssinado || '').trim().toUpperCase();
  const validTermo =
    termoUpper === 'SIM' || termoUpper === 'PENDENTE' || termoUpper === 'NO'
      ? (termoUpper as InventoryItem['termoAssinado'])
      : 'NÃO';

  return {
    ...item,
    itemNumber: Number(item.itemNumber) || 0,
    setor: String(item.setor || '-').slice(0, 100),
    serial: String(item.serial || '-').slice(0, 150),
    marca: String(item.marca || '-').slice(0, 100),
    modelo: String(item.modelo || '-').slice(0, 100),
    responsavel: String(item.responsavel || '').slice(0, 200),
    observacoes: String(item.observacoes || '').slice(0, 2000),
    termoAssinado: validTermo
  };
}

// Batch save multiple inventory items (e.g., seeding or Excel import)
export async function batchSaveInventoryFirestore(items: InventoryItem[], merge = true): Promise<void> {
  const path = 'inventory';
  try {
    // Firestore batches have max 500 operations
    const chunks: InventoryItem[][] = [];
    for (let i = 0; i < items.length; i += 400) {
      chunks.push(items.slice(i, i + 400));
    }

    for (const chunk of chunks) {
      const batch = writeBatch(db);
      chunk.forEach((item) => {
        const normalized = normalizeForFirestoreRules(item);
        batch.set(doc(db, 'inventory', normalized.id), sanitizeForFirestore(normalized), { merge });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Save Google Sheets link configuration to Firestore
export async function saveSettingsFirestore(settings: GoogleSheetConfig): Promise<void> {
  const path = 'settings/googleSheets';
  try {
    await setDoc(doc(db, 'settings', 'googleSheets'), sanitizeForFirestore(settings), { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Retrieve shared Google Sheets settings
export async function getSettingsFirestore(): Promise<GoogleSheetConfig | null> {
  const path = 'settings/googleSheets';
  try {
    const snap = await getDoc(doc(db, 'settings', 'googleSheets'));
    if (snap.exists()) {
      return snap.data() as GoogleSheetConfig;
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// Safely replace all inventory items in Firestore (write new items first, then remove stale IDs)
export async function resetInventoryFirestore(newItems: InventoryItem[]): Promise<void> {
  const path = 'inventory';
  try {
    const snap = await getDocs(collection(db, path));
    const newIds = new Set(newItems.map((i) => i.id));
    const staleDocs = snap.docs.filter((d) => !newIds.has(d.id));

    await batchSaveInventoryFirestore(newItems, false);

    for (let i = 0; i < staleDocs.length; i += 400) {
      const chunk = staleDocs.slice(i, i + 400);
      const batch = writeBatch(db);
      chunk.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Get and set dataset version in settings/datasetVersion
export async function getDatasetVersionFirestore(): Promise<string | null> {
  const path = 'settings/datasetVersion';
  try {
    const snap = await getDoc(doc(db, 'settings', 'datasetVersion'));
    if (snap.exists()) {
      return (snap.data() as { version?: string })?.version || null;
    }
    return null;
  } catch (error) {
    if (import.meta.env.DEV) console.warn('Erro ao obter versão do dataset:', error);
    return null;
  }
}

export async function setDatasetVersionFirestore(version: string): Promise<void> {
  const path = 'settings/datasetVersion';
  try {
    await setDoc(doc(db, 'settings', 'datasetVersion'), { version, updatedAt: new Date().toISOString() }, { merge: true });
  } catch (error) {
    if (import.meta.env.DEV) console.warn('Erro ao atualizar versão do dataset:', error);
  }
}
