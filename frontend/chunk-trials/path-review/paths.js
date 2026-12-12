// 依赖路径核对页的路径模型。
// 拓扑与 chunk-trials/recipes.js 中“依赖路径核对”场景使用同一张边表，
// 这里把两条分支补全到共同终点“公开样本”，便于完整复核整条依赖链。

export const PATH_EDGES = [
  ['工作台', '监测概览'], ['监测概览', '运行样本'], ['工作台', '签发回执'],
  ['签发回执', '运行样本'], ['运行样本', '归属表'], ['归属表', '公开样本'],
];

export const ANNOTATION_FILE_URL = './owner-annotations.json';

export function canonicalPaths(edges, source, target) {
  const follow = path => {
    const last = path.at(-1);
    if (last === target) return [path];
    return edges
      .filter(([from, to]) => from === last && !path.includes(to))
      .flatMap(([, to]) => follow([...path, to]));
  };
  return follow([source]);
}

const fullRoutes = canonicalPaths(PATH_EDGES, '工作台', '公开样本');

function describePath(id, node, title, materialModule) {
  const route = fullRoutes.find(candidate => candidate[1] === node);
  return {
    id,
    node,
    label: `${node}路径`,
    title,
    route,
    // 归属注解 JSON 以分支节点名作为键：owner-annotations.json
    annotationKey: node,
    materialModule,
  };
}

// 一次显示的两条路径：签发回执路径、监测概览路径。
export const REVIEW_PATHS = [
  describePath(
    'receipt',
    '签发回执',
    '签发回执路径',
    () => import('./materials/receipt-path.js'),
  ),
  describePath(
    'overview',
    '监测概览',
    '监测概览路径',
    () => import('./materials/overview-path.js'),
  ),
];

export function getPath(id) {
  return REVIEW_PATHS.find(path => path.id === id) ?? null;
}

export function routeText(route) {
  return route.join(' → ');
}
