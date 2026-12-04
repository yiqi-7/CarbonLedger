const AdmZip = require('adm-zip')
const zip = new AdmZip('.tmp-layout/report.xlsx')
const sheet = process.argv[2] || 'sheet7'
const xml = zip.readAsText(`xl/worksheets/${sheet}.xml`)
const rows = xml.match(/<row [\s\S]*?<\/row>/g) || []
for (const row of rows) {
  const r = /r="(\d+)"/.exec(row)[1]
  const cells = [...row.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)]
    .map(([, ref, attrs, body]) => `${ref} s=${(/s="(\d+)"/.exec(attrs) || [])[1]}${/t="s"/.test(attrs) ? ' str' : ' num'}${body ? '' : ' empty'}`)
  console.log(`row ${r}: ${cells.join(' | ')}`)
}
console.log('--- merges ---')
console.log((xml.match(/<mergeCells[\s\S]*?<\/mergeCells>/) || ['none'])[0])