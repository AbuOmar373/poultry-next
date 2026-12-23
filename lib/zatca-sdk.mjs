import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { fail } from './engine.mjs';

const invoke = promisify(execFile);

// Both paths originate exclusively in trusted per-farm server configuration.
// A temporary SDK_CONFIG prevents validation from reading or changing another
// device's previous hash. No key material is copied into invoice storage.
export async function signWithFatoora(xml, sdk, pih) {
  if (!isAbsolute(sdk.command ?? '') || !isAbsolute(sdk.config ?? '') || (sdk.home && !isAbsolute(sdk.home)))
    fail('راجع إعدادات أداة توقيع الفواتير على الخادم.');
  let dir;
  try {
    const config = JSON.parse(await readFile(sdk.config,'utf8'));
    dir = await mkdtemp(join(tmpdir(),'bayyad-fatoora-'));
    const source = join(dir,'source.xml'), signed = join(dir,'signed.xml');
    const file = join(dir,'config.json'), pihPath = join(dir,'pih.txt');
    const write = (path, value) => writeFile(path,value,{mode:0o600});
    await write(source,xml);
    await write(pihPath,pih);
    await write(file,JSON.stringify({...config,pihPath}));
    const options = {
      cwd:dir, timeout:45000, maxBuffer:1024*1024, windowsHide:true,
      env:{
        PATH:process.env.PATH, LANG:'en_US.UTF-8', HOME:dir,
        ...(process.env.JAVA_HOME ? {JAVA_HOME:process.env.JAVA_HOME} : {}),
        FATOORA_HOME:sdk.home || dirname(sdk.command), SDK_CONFIG:file,
      },
    };
    await invoke(sdk.command,['-sign','-invoice',source,'-signedInvoice',signed],options);
    const info = await stat(signed);
    if (!info.isFile() || !info.size || info.size > 512*1024) throw new Error();
    await write(pihPath,pih);
    const {stdout,stderr} = await invoke(sdk.command,['-validate','-invoice',signed],options);
    const log = stdout+'\n'+stderr;
    // The official CLI can exit successfully even when validation failed.
    if (!/GLOBAL VALIDATION RESULT\s*[:=]\s*PASSED\b/i.test(log) ||
        /\bFAILED\b|\[ERROR\]/i.test(log)) throw new Error();
    return await readFile(signed,'utf8');
  } catch {
    // Never return the SDK's errors or XML (which can include private data).
    fail('لم يكتمل توقيع الفاتورة والتحقق منها بأداة الهيئة. راجع إعدادات الجهاز وبيانات الفاتورة.');
  } finally {
    if (dir) await rm(dir,{recursive:true,force:true});
  }
}
