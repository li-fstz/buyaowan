/**
 * AST 的通用遍历与改写。
 *
 * 引擎里 AST 有好几处独立的递归实现（解析、打印、校验、找引用、求值……），
 * 每加一种 AST 操作就要再写一遍递归骨架——那是纯样板。
 *
 * 这里把骨架收成一处：
 *   walk      只看不改（遍历）
 *   transform 改写子树（替换节点）
 *   collect   收集符合条件的值
 *
 * 遍历顺序一律**先序**（父节点先于子节点），
 * 「父节点在 path 里」——改写类操作常常需要知道上下文。
 */

export type Ast = string | number | Ast[];

/** 访问器：node 是当前节点，path 是从根到当前节点的祖先链（不含自己） */
export type Visitor = (node: Ast, path: Ast[]) => void;

/** 改写器：返回新节点替换当前节点，返回 null 表示保持原样 */
export type Rewriter = (node: Ast, path: Ast[]) => Ast | null;

/**
 * 深度优先遍历（先序）。
 *
 * **只遍历操作数，不遍历函数名**——数组节点的第 0 个元素是操作符
 * （`diff` / `weekday` / …），不是操作数。
 *
 * 这么定的原因：绝大多数操作关心的是「哪些名字/数字出现在表达式里」，
 * 把操作符也算进去会让 `collectRefs` 之类把函数名误当成规则集引用。
 * 要看函数名用 `headOf`。
 */
export function walk(node: Ast, visit: Visitor, path: Ast[] = []): void {
  visit(node, path);
  if (typeof node === 'string' || typeof node === 'number') return;
  for (const arg of node.slice(1)) walk(arg, visit, [...path, node]);
}

/**
 * 改写子树。
 *
 * 先序：改写器先看到当前节点；返回非 null 就**整棵替换**，
 * 不再递归进去（替换的内容已经是最终形态）。
 *
 * 注意：改写器看到的是**整个调用节点**，所以要改函数名得自己构造新数组——
 * 例如 `transform(n, (x) => (Array.isArray(x) && x[0] === 'diff' ? ['except', ...x.slice(1)] : null))`。
 */
export function transform(node: Ast, rewrite: Rewriter, path: Ast[] = []): Ast {
  const replaced = rewrite(node, path);
  if (replaced !== null) return replaced;
  if (typeof node === 'string' || typeof node === 'number') return node;
  let changed = false;
  const next = node.map((arg) => {
    const out = transform(arg, rewrite, [...path, node]);
    if (out !== arg) changed = true;
    return out;
  });
  return changed ? (next as Ast) : node;
}

/** 收集符合条件的值（pick 返回 null 表示不要这个节点） */
export function collect<T>(node: Ast, pick: (node: Ast, path: Ast[]) => T | null): T[] {
  const out: T[] = [];
  walk(node, (n, path) => {
    const value = pick(n, path);
    if (value !== null) out.push(value);
  });
  return out;
}

/** 数组节点的参数（跳过第 0 个——那是函数名） */
export function argsOf(node: Ast): Ast[] {
  return Array.isArray(node) ? node.slice(1) : [];
}

/** 是不是「调用」节点（数组且非空） */
export function isCall(node: Ast): node is Ast[] {
  return Array.isArray(node) && node.length > 0;
}

/** 调用节点的函数名（非调用节点返回 null） */
export function headOf(node: Ast): string | null {
  if (!isCall(node)) return null;
  const head = node[0];
  return typeof head === 'string' ? head : null;
}

/**
 * 找出所有「规则集名字」的候选。
 *
 * 判定「这个名字是规则集引用而不是记号」需要知道记号表——
 * 那是引擎的事，所以这里由调用方给一个判定函数。
 */
export function collectRefs(
  node: Ast,
  isRef: (name: string) => boolean,
): string[] {
  const found = new Set<string>();
  walk(node, (n) => {
    if (typeof n !== 'string') return;
    if (isRef(n)) found.add(n);
  });
  return [...found];
}
