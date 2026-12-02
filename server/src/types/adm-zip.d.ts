declare module 'adm-zip' {
  class AdmZip {
    addFile(path: string, data: Buffer): void
    toBuffer(): Buffer
  }
  export = AdmZip
}
