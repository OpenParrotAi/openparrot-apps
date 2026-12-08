import Base from '@pdfmake-source/base';
import OutputDocument from '@pdfmake-source/OutputDocument';
import { Buffer } from 'buffer';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import profile from './font-profile.json';

class RobotoRuntime extends Base {
  constructor() {
    super();
    this.fonts = { Roboto: {
      normal: 'Roboto-Regular.ttf', bold: 'Roboto-Medium.ttf',
      italics: 'Roboto-Italic.ttf', bolditalics: 'Roboto-MediumItalic.ttf',
    } };
    this.setUrlAccessPolicy(() => false);
    this.localAccessPolicy = () => false;
  }
  _transformToDocument(promise) { return new OutputDocument(promise); }
}

const runtime = new RobotoRuntime();
function addVirtualFileSystem(files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)
      || Object.keys(files).sort().join('\n') !== Object.keys(profile.fonts).sort().join('\n')) {
    throw new Error('Only the four reviewed Roboto fonts are supported');
  }
  const verified = [];
  for (const [name, expected] of Object.entries(profile.fonts)) {
    const value = files[name];
    const encoded = typeof value === 'string' ? value : value?.data;
    if (typeof encoded !== 'string' || (typeof value !== 'string' && value.encoding !== 'base64')) {
      throw new Error('Invalid Roboto font data');
    }
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.subarray(0, 4).toString('hex') !== '00010000'
        || bytesToHex(sha256(bytes)) !== expected.sha256) {
      throw new Error('Changed Roboto font data');
    }
    verified.push([name, bytes]);
  }
  for (const [name, bytes] of verified) runtime.virtualfs.writeFileSync(name, bytes);
}

export default Object.freeze({
  addVirtualFileSystem,
  setUrlAccessPolicy: () => runtime.setUrlAccessPolicy(() => false),
  createPdf: runtime.createPdf.bind(runtime),
});
