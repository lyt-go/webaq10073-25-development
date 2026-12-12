import { canonicalPaths, PATH_EDGES } from '../paths.js';
import { canonicalPaths as traceCanonicalPaths } from '../../trace-paths.js';
import manifest from './overview-materials.json';

// 监测概览路径的实际加载材料模块。
export async function inspect() {
  const route = canonicalPaths(PATH_EDGES, '工作台', '公开样本')
    .find(candidate => candidate[1] === '监测概览');
  const toSample = traceCanonicalPaths(PATH_EDGES, '工作台', '运行样本')
    .find(candidate => candidate[1] === '监测概览');
  return [
    `路径依据：${route.join(' → ')}`,
    `到运行样本的分支：${toSample.join(' → ')}`,
    `材料清单：${manifest.materials.map(item => item.name).join('；')}`,
    `办理窗口：${manifest.window}`,
    ...manifest.checkpoints.map(item => `核对点：${item}`),
  ];
}

export const overviewMaterialManifest = manifest;
