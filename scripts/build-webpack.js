const fs = require('node:fs');
const path = require('node:path');
const webpack = require('webpack');
const WebpackConfigGenerator = require('@electron-forge/plugin-webpack/dist/WebpackConfig').default;

const projectDir = path.resolve(__dirname, '..');
const forgeConfig = require(path.join(projectDir, 'forge.config.js'));
const webpackPlugin = forgeConfig.plugins.find((plugin) => plugin.name === '@electron-forge/plugin-webpack');

if (!webpackPlugin) {
  throw new Error('Unable to find @electron-forge/plugin-webpack config in forge.config.js');
}

const outputRoot = path.join(projectDir, '.webpack', 'x64');
const mainOutput = path.join(outputRoot, 'main');
const rendererOutput = path.join(outputRoot, 'renderer');

function assertInsideProject(targetPath) {
  const relative = path.relative(projectDir, targetPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Refusing to write outside project: ${targetPath}`);
  }
}

function runWebpack(configs) {
  return new Promise((resolve, reject) => {
    webpack(configs, (error, stats) => {
      if (error) {
        reject(error);
        return;
      }

      if (stats) {
        console.log(stats.toString({
          colors: true,
          chunks: false,
          modules: false,
          children: true,
        }));

        if (stats.hasErrors()) {
          reject(new Error('Webpack compilation failed.'));
          return;
        }
      }

      resolve();
    });
  });
}

async function build() {
  assertInsideProject(outputRoot);
  fs.rmSync(outputRoot, { recursive: true, force: true });

  const generator = new WebpackConfigGenerator(webpackPlugin.config, projectDir, true, 3000);
  const mainConfig = await generator.getMainConfig();
  mainConfig.output.path = mainOutput;

  const rendererOptions = Array.isArray(webpackPlugin.config.renderer)
    ? webpackPlugin.config.renderer
    : [webpackPlugin.config.renderer];

  const rendererConfigs = [];
  for (const rendererOption of rendererOptions) {
    const configs = await generator.getRendererConfig(rendererOption);
    for (const config of configs) {
      config.output.path = rendererOutput;
      rendererConfigs.push(config);
    }
  }

  await runWebpack(mainConfig);
  await runWebpack(rendererConfigs);
}

build().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
