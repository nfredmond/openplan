import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { readFileSync } from 'node:fs';

const appPackage = JSON.parse(readFileSync(path.join(process.env.NATIVE_REPO_ROOT!,'openplan/package.json'),'utf8'));

// No default application setup or .env loading. The controller supplies paths.
export default defineConfig({
  root:process.env.NATIVE_PACKET_ROOT!,
  cacheDir:process.env.NATIVE_CACHE_ROOT!,
  envDir:process.env.NATIVE_PRIVATE_ROOT!,
  server:{ fs:{ allow:[process.env.NATIVE_REPO_ROOT!,process.env.NATIVE_PRIVATE_ROOT!,
    '/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules'] } },
  resolve:{ dedupe:Object.keys({ ...appPackage.dependencies,...appPackage.devDependencies }),alias:{
    '@':path.join(process.env.NATIVE_REPO_ROOT!,'openplan/src'),
    'native-candidate-route':path.join(process.env.NATIVE_PRIVATE_ROOT!,'candidate/route.ts'),
  } },
  test:{ environment:'node',include:['native-route.test.ts'],setupFiles:[],
    globals:false,fileParallelism:false,maxWorkers:1,minWorkers:1,
    testTimeout:90000,hookTimeout:10000,disableConsoleIntercept:true },
});
