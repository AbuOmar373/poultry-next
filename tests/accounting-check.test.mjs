import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fakeSdk} from './fixtures/zatca.mjs';

test('Offline accounting setup check detects conflicts and unavailable tools without revealing settings',async t=>{
  const dir = await mkdtemp(join(tmpdir(),'bayyad-check-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const sdk = await fakeSdk(dir);
  const scope = {tenant:'private-tenant',mode:'live'};
  const bank = {...scope,provider:'plaid',cashAccount:'111',clientId:'client',clientSecret:'private-secret',
    accountId:'private-bank',accessToken:'private-token'};
  const unit = {...scope,environment:'core',sdk,deviceId:'private-device',initialCounter:0,
    binarySecurityToken:'private-certificate',secret:'private-secret',
    issuer:{name:'private-name',vat:'310000000000003',crn:'1234567890',street:'test',building:'1234',
      district:'test',city:'test',postalCode:'13200'}};
  const check = (banks,units,expected)=>{
    const {status,stdout,stderr} = spawnSync(process.execPath,['scripts/accounting-check.mjs'],{
      env:{FARM_BANK_CONNECTIONS:JSON.stringify(banks),FARM_ZATCA_UNITS:JSON.stringify(units)},encoding:'utf8'});
    assert.equal(status,expected);
    assert.doesNotMatch(stdout+stderr,/private-|mock-fatoora|config\.json|310000000000003/);
  };
  check([bank],[unit],0);
  check([bank,bank],[unit],1);
  const wallet = {...bank,cashAccount:undefined,fxAccount:'111',accountId:'private-wallet',currency:'KWD',precision:3};
  const second = {...wallet,fxAccount:'private-wallet-reference',accountId:'private-wallet-two',currency:'JPY',precision:0};
  check([bank,wallet,second],[],0);
  check([bank,wallet,{...second,precision:undefined}],[],1);
  check([wallet,{...second,fxAccount:'111'}],[],1);
  check([wallet,{...second,cashAccount:'111'}],[],1);
  check([wallet,{...second,currency:'SAR'}],[],1);
  check([wallet,{...second,accountId:wallet.accountId}],[],1);
  check([],[{...unit,sdk:{...sdk,command:join(dir,'missing')}}],1);
  check([],[{...unit,environment:'simulation'}],1);
  check([{...bank,mode:'demo'}],[],1);
  check([],[{...unit,mode:'demo'}],1);
  check('private-setting',[],1);
});
