import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

test('packed entry points resolve for Node, TypeScript and browser bundling', async t => {
  const project = fileURLToPath(new URL('..', import.meta.url));
  const consumer = mkdtempSync(join(project, 'node_modules', '.web-common-package-'));
  t.after(() => rmSync(consumer, { recursive: true, force: true }));
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ private: true }));
  const npm = (args, cwd) =>
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, encoding: 'utf8' });

  const [{ filename }] = JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--pack-destination', consumer], project));
  npm(['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', `./${filename}`], consumer);

  const entries = [
    ['audio', 'AudioLifecycle', 'AudioLifecycleOptions', '/audio/', '/analytics/'],
    ['analytics', 'createAnalytics', 'AnalyticsOptions', '/analytics/', '/audio/'],
    ['', 'AudioLifecycle', 'AudioLifecycleOptions', '/audio/', '/analytics/'],
  ];
  for (const [subpath, exported, exportedType, expected, excluded] of entries) {
    const specifier = ['@akiplaylab/web-common', subpath].filter(Boolean).join('/');
    const entry = `${subpath || 'root'}.mts`;
    writeFileSync(join(consumer, entry), [
      `import { ${exported} } from '${specifier}';`,
      `export type { ${exportedType} } from '${specifier}';`,
      `globalThis.console.log(typeof ${exported});`,
    ].join('\n'));
    const result = await build({
      absWorkingDir: consumer,
      entryPoints: [entry],
      bundle: true,
      platform: 'browser',
      format: 'esm',
      treeShaking: false,
      metafile: true,
      write: false,
    });
    const [output] = Object.values(result.metafile.outputs);
    const modules = Object.keys(output.inputs);
    assert.ok(modules.some(path => path.includes(`/dist${expected}`)));
    assert.ok(modules.every(path => !path.includes(`/dist${excluded}`)));
    execFileSync(process.execPath, [
      join(project, 'node_modules', 'typescript', 'bin', 'tsc'),
      '--noEmit', '--strict', '--target', 'ES2022', '--module', 'NodeNext', entry,
    ], { cwd: consumer });
  }

  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { AudioLifecycle as legacy } from '@akiplaylab/web-common';
    import { AudioLifecycle } from '@akiplaylab/web-common/audio';
    import { createAnalytics } from '@akiplaylab/web-common/analytics';
    assert.equal(legacy, AudioLifecycle);
    assert.equal(typeof AudioLifecycle, 'function');
    assert.equal(await createAnalytics({ enabled: true, measurementId: 'G-TEST123' }).initialize(), false);
  `], { cwd: consumer });
});
