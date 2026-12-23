// Isolated CLI protocol double, exclusively for node --test. These documents
// have no valid signature, certificate or fiscal meaning. No network or keys.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function fakeSdk(dir) {
  if (!process.env.NODE_TEST_CONTEXT) throw Error('Only available under node --test');
  const command = join(dir,'mock-fatoora'), config = join(dir,'config.json');
  await writeFile(config,JSON.stringify({pihPath:join(dir,'do-not-write.txt'), testOnly:true}));
  await writeFile(command,`#!/usr/bin/env node
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const args = process.argv.slice(2);
const config = JSON.parse(fs.readFileSync(process.env.SDK_CONFIG,'utf8'));
const input = fs.readFileSync(args[args.indexOf('-invoice')+1],'utf8');
const previous = fs.readFileSync(config.pihPath,'utf8');
if (!config.testOnly || !input.includes(previous) || process.env.DATABASE_URL) process.exit(2);
if (args[0] === '-validate') {
  console.log('GLOBAL VALIDATION RESULT = ' + (config.reject ? 'FAILED' : 'PASSED'));
} else if (args[0] === '-sign') {
  const clean = input.slice(input.indexOf('<Invoice '));
  const hash = createHash('sha256').update(clean).digest('base64');
  const stamp = '<ext:UBLExtensions xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:Signature>' +
    '<ds:SignedInfo><ds:Reference URI=""><ds:DigestValue>'+hash+'</ds:DigestValue></ds:Reference></ds:SignedInfo>' +
    '<ds:SignatureValue>TEST ONLY</ds:SignatureValue><ds:X509Certificate>TEST ONLY</ds:X509Certificate>' +
    '</ds:Signature></ext:UBLExtensions>';
  const fields = ['TEST ONLY','TEST ONLY','TEST ONLY','0','0',hash,'TEST ONLY','TEST ONLY','TEST ONLY'];
  const qr = Buffer.concat(fields.flatMap((s,i)=>[Buffer.from([i+1,s.length]),Buffer.from(s)])).toString('base64');
  const code = '<cac:AdditionalDocumentReference><cbc:ID>QR</cbc:ID><cac:Attachment>' +
    '<cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">'+qr+'</cbc:EmbeddedDocumentBinaryObject>' +
    '</cac:Attachment></cac:AdditionalDocumentReference>';
  const content = input.replace('<cbc:ProfileID>',stamp+'<cbc:ProfileID>')
    .replace('<cac:AccountingSupplierParty>',(config.noQr ? '' : code)+'<cac:Signature/><cac:AccountingSupplierParty>');
  fs.writeFileSync(args[args.indexOf('-signedInvoice')+1],content);
  fs.writeFileSync(config.pihPath,'CHANGED BY MOCK');
} else process.exit(1);
`, {mode:0o700});
  return {command,config};
}
