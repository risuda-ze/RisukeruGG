/**
 * 動画依頼の Functions のテスト用の、インメモリの Firestore（Admin SDK の使っている範囲だけ）。
 * トランザクションは書き込みをためて最後にまとめて反映し、書き込みの後の読み込みは実物と同じく失敗させる。
 */
import { defined } from '../../helpers/defined';

type Data = Record<string, unknown>;
type Write = { op: 'set' | 'update' | 'delete'; path: string; data?: Data };
type Filter = (d: Data) => boolean;

export const store = new Map<string, Data>();
/** 次のトランザクションの反映を失敗させる回数 */
export const failures = { commits: 0 };
let autoId = 0;

export function resetFakeFirestore(): void {
  store.clear();
  failures.commits = 0;
  autoId = 0;
}

function getPath(data: Data | undefined, field: string): unknown {
  return field.split('.').reduce<unknown>((v, key) => (v as Data | null | undefined)?.[key], data);
}

function setPath(data: Data, field: string, value: unknown): Data {
  const [head, ...rest] = field.split('.');
  if (rest.length === 0) return { ...data, [head]: value };
  return {
    ...data,
    [head]: setPath((data[head] as Data | undefined) ?? {}, rest.join('.'), value),
  };
}

function apply({ op, path, data }: Write): void {
  if (op === 'delete') store.delete(path);
  else if (op === 'set') store.set(path, { ...data });
  else {
    const current = store.get(path);
    if (!current) throw new Error(`No document to update: ${path}`);
    store.set(
      path,
      Object.entries(defined(data)).reduce((d, [k, v]) => setPath(d, k, v), current)
    );
  }
}

function snap(path: string) {
  return {
    id: defined(path.split('/').pop()),
    ref: docRef(path),
    exists: store.has(path),
    data: () => store.get(path),
    get: (field: string) => getPath(store.get(path), field),
  };
}

function docRef(path: string) {
  const parentPath = path.split('/').slice(0, -1).join('/');
  return {
    path,
    id: defined(path.split('/').pop()),
    // 再帰する型を避けるため、使っている範囲（チームの ID をたどる）だけを返す
    get parent(): { parent: { id: string; path: string } | null } {
      return collectionRef(parentPath);
    },
    collection: (name: string) => collectionRef(`${path}/${name}`),
    get: async () => snap(path),
    update: async (data: Data) => apply({ op: 'update', path, data }),
  };
}

function query(path: string, filters: Filter[] = [], max = Infinity) {
  return {
    where: (field: string, op: '==' | 'in' | 'array-contains', value: unknown) =>
      query(
        path,
        [
          ...filters,
          (d) =>
            op === '=='
              ? d[field] === value
              : op === 'in'
                ? (value as unknown[]).includes(d[field])
                : Array.isArray(d[field]) && (d[field] as unknown[]).includes(value),
        ],
        max
      ),
    limit: (n: number) => query(path, filters, n),
    get: async () => {
      const docs = [...store.keys()]
        .filter((p) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'))
        .filter((p) => filters.every((f) => f(defined(store.get(p)))))
        .slice(0, max)
        .map(snap);
      return { docs, size: docs.length, empty: docs.length === 0 };
    },
  };
}

function collectionRef(path: string) {
  const parentPath = path.split('/').slice(0, -1).join('/');
  return {
    ...query(path),
    path,
    get parent(): { id: string; path: string } | null {
      return parentPath ? docRef(parentPath) : null;
    },
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${++autoId}`}`),
  };
}

export const db = {
  doc: docRef,
  collection: collectionRef,
  batch: () => {
    const writes: Write[] = [];
    const w = (op: Write['op']) => (ref: { path: string }, data?: Data) =>
      void writes.push({ op, path: ref.path, data });
    return {
      set: w('set'),
      update: w('update'),
      delete: w('delete'),
      commit: async () => writes.forEach(apply),
    };
  },
  runTransaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
    const writes: Write[] = [];
    const w = (op: Write['op']) => (ref: { path: string }, data?: Data) =>
      void writes.push({ op, path: ref.path, data });
    const result = await fn({
      get: async (target: { get: () => Promise<unknown> }) => {
        if (writes.length > 0)
          throw new Error(
            'Firestore transactions require all reads to be executed before all writes.'
          );
        return target.get();
      },
      set: w('set'),
      update: w('update'),
      delete: w('delete'),
    });
    if (failures.commits > 0) {
      failures.commits -= 1;
      throw new Error('commit failed');
    }
    // 存在しないドキュメントの更新は、何も反映せずに失敗させる
    for (const write of writes)
      if (write.op === 'update' && !store.has(write.path))
        throw new Error(`No document to update: ${write.path}`);
    writes.forEach(apply);
    return result;
  },
};

/** コレクション直下のドキュメントを { id, ...data } で返す */
export function docsIn(path: string): Array<Data & { id: string }> {
  return [...store.keys()]
    .filter((p) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'))
    .map((p) => ({ id: defined(p.split('/').pop()), ...defined(store.get(p)) }));
}
