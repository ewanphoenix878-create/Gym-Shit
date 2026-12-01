// Bundles index.html + style.css + app.js into one self-contained page (dist/gym-quest.html)
// for publishing as a single file. Run: node build-page.js
const fs = require('fs');
const path = require('path');

const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const html = read('index.html');
const css = read('style.css');
const js = read('app.js');

const body = html.match(/<body>([\s\S]*)<\/body>/)[1]
  .replace(/<script src="app.js"><\/script>/, () => `<script>\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>`);

const page = `<title>Gym Quest</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>
${css}
</style>
${body.trim()}
`;

fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'gym-quest.html'), page);
console.log('wrote dist/gym-quest.html', page.length, 'bytes');
