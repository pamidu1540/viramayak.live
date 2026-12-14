// SPDX-License-Identifier: MPL-2.0
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'backend/viramayak-backbone/node_modules/typescript'));
const filter = fs.readFileSync(path.join(root, 'services/viramayak-observability/src/browser-notice-filter.js'), 'utf8');
const marker = '// BEGIN GENERATED NOTICE FILTER';
const end = '// END GENERATED NOTICE FILTER';
for (const name of [
  'src/layouts/Layout.astro',
  'src/pages/tickets/print.astro',
  'backend/viramayak-ops/src/cockpit.html',
  'backend/viramayak-ops/src/pos.html',
  'backend/viramayak-ops/src/pages/index.astro',
]) {
  const file = path.join(root, name);
  let html = fs.readFileSync(file, 'utf8');
  html = html.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/g, (whole, start, code, close) => {
    if (!code.includes('Honeybadger.configure(')) return whole;
    if (code.includes(marker)) code = code.slice(0, code.indexOf(marker)) + code.slice(code.indexOf(end) + end.length);
    code = code.trimStart();
    const source = ts.createSourceFile('telemetry.js', code, ts.ScriptTarget.Latest, true);
    const edits = [];
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        if (node.expression.name.text === 'configure' && node.arguments[0] && ts.isObjectLiteralExpression(node.arguments[0])) {
          for (const property of node.arguments[0].properties) {
            if (property.name?.getText(source) === 'beforeNotify') {
              let until = property.end; if(code[until] === ',') until++;
              edits.push({ start: property.getStart(source), end: until, value: '' });
            }
          }
          if (!code.includes('Honeybadger.beforeNotify(')) edits.push({ start: node.parent.end, end: node.parent.end, value: '\n window.Honeybadger.beforeNotify(filterViramayakNotice);' });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    for(const edit of edits.sort((a,b)=>b.start-a.start)) code=code.slice(0,edit.start)+edit.value+code.slice(edit.end);
    if(name.endsWith('Layout.astro') && !code.includes('return filterViramayakNotice(notice);')) {
      const from=code.indexOf('// 1. Ignore benign');
      const to=code.indexOf('return true;',from);
      if(from<0||to<0)throw Error('Cannot locate storefront filter');
      code=code.slice(0,from)+'return filterViramayakNotice(notice);'+code.slice(to+'return true;'.length);
    }
    return start+'\n'+marker+'\n'+filter+end+'\n'+code+close;
  });
  html=html.replace('email: email || undefined,','email: undefined,').replace('if (window.Honeybadger && userId) {','if (window.Honeybadger) {').replace('user_id: userId,','user_id: userId || null,').replace('function (userId, email)', 'function (userId, _email)');
  fs.writeFileSync(file,html);
  console.log('Updated '+name);
}
