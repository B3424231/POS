const path = require('node:path');
const rules = require('./webpack.rules');

rules.push({
  test: /\.css$/,
  use: [{ loader: 'style-loader' }, { loader: 'css-loader' }],
});

rules.push({
  test: /\.html$/,
  exclude: [path.resolve(__dirname, 'src/index.html')],
  type: 'asset/source',
});

rules.push({
  test: /\.(png|jpe?g|gif|webp|ico)$/i,
  type: 'asset/resource',
  generator: {
    filename: 'assets/[name][ext]',
  },
});

module.exports = {
  // Electron Forge's development server uses webpack's default "eval"
  // source maps unless this is overridden. The app deliberately blocks
  // eval in its Content Security Policy, which otherwise leaves npm start
  // displaying an empty white window.
  devtool: 'source-map',
  // Put your normal webpack config below here
  module: {
    rules,
  },
};
