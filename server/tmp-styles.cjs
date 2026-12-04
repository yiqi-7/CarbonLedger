const AdmZip = require('adm-zip')
const zip = new AdmZip('.tmp-layout/report.xlsx')
const styles = zip.readAsText('xl/styles.xml')
const block = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)
const xfs = [...block[1].matchAll(/<xf [^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map(([xf], index) => {
  const alignment = /<alignment ([^>]*)\/>/.exec(xf)
  return { index, alignment: alignment ? alignment[1] : '(none)' }
})
for (const xf of xfs) console.log(xf.index, xf.alignment)