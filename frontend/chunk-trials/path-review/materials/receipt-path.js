import { canonicalPaths, PATH_EDGES } from '../paths.js';
import { canonicalPaths as traceCanonicalPaths } from '../../trace-paths.js';
import manifest from './receipt-materials.json';

// 签发回执路径的实际加载材料模块。
// 静态引入路径模型与规范化引擎，这些模块本身也会出现在真实资源加载记录里。
export async function inspect() {
  const route = canonicalPaths(PATH_EDGES, '工作台', '公开样本')
    .find(candidate => candidate[1] === '签发回执');
  const toSample = traceCanonicalPaths(PATH_EDGES, '工作台', '运行样本')
    .find(candidate => candidate[1] === '签发回执');
  return [
    `路径依据：${route.join(' → ')}`,
    `到运行样本的分支：${toSample.join(' → ')}`,
    `材料清单：${manifest.materials.map(item => item.name).join('；')}`,
    `办理窗口：${manifest.window}`,
    ...manifest.checkpoints.map(item => `核对点：${item}`),
  ];
}

export const receiptMaterialManifest = manifest;
