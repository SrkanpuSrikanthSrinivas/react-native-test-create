const { parse } = require('@babel/parser');

/**
 * Parse a React Native source file (JS/TS/JSX/TSX) into a Babel AST.
 */
function parseSource(code) {
  return parse(code, {
    sourceType: 'module',
    plugins: [
      'jsx',
      'typescript',
      'classProperties',
      'objectRestSpread',
      ['decorators', { decoratorsBeforeExport: true }],
    ],
  });
}

module.exports = { parseSource };
