// Preloaded only by the isolated browser test. No external requests or real keys.
import {fakeSdk} from './zatca.mjs';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';

if (!process.env.NODE_TEST_CONTEXT || process.env.FARM_BANK_CONNECTIONS || process.env.FARM_ZATCA_UNITS)
  throw Error('Only run in an isolated accounting test');
const sdk = await fakeSdk(await mkdtemp(join(process.env.FARM_DATA_DIR,'sdk-')));
const scope = {tenant:'integration-demo',mode:'demo'};
const issuer = {name:'مزرعة الاختبار',street:'طريق السلام',building:'1234',district:'السلام',city:'الرياض',
  postalCode:'13200',crn:'1234512345',vat:'310000000000003'};
process.env.FARM_ZATCA_UNITS = JSON.stringify([{...scope,issuer,sdk,environment:'simulation',deviceId:'test-egs',
  initialCounter:0,binarySecurityToken:'test-certificate',secret:'test-secret'}]);
const plaid = {...scope,provider:'plaid',clientId:'test-client',clientSecret:'test-secret',accessToken:'test-access'};
process.env.FARM_BANK_CONNECTIONS = JSON.stringify([{...plaid,cashAccount:'111',accountId:'test-account'},
  {...plaid,fxAccount:'EUR-W',currency:'EUR',precision:2,accountId:'test-eur'}]);

const original = globalThis.fetch;
let cashReads = 0;
globalThis.fetch = async (input,options) => {
  const url = new URL(input.url ?? input);
  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return original(input,options);
  if (url.origin === 'https://api.frankfurter.dev' && url.pathname === '/v2/rates') {
    const day = {date:url.searchParams.get('to'),base:'USD'};
    return Response.json([{...day,quote:'SAR',rate:3.75},{...day,quote:'KWD',rate:0.3}]);
  }
  if (url.href === 'https://sandbox.plaid.com/transactions/get') {
    const body = JSON.parse(options.body);
    if (body.options.account_ids[0] === 'test-eur') {
      const entries = [['MULTI-P-EUR',4.50],['MULTI-S-EUR',-10],['EUR-REMIT',0.50]];
      return Response.json({total_transactions:entries.length,transactions:entries.map(([name,amount])=>({
        account_id:'test-eur', transaction_id:'bank-'+name, pending:false, amount,
        iso_currency_code:'EUR',date:body.end_date,name,
      }))});
    }
    const receipt = {account_id:'test-account',transaction_id:'test-movement',
      pending:false,amount:-46,iso_currency_code:'SAR',date:body.end_date,name:'متحصلات التجربة'};
    const transactions = [receipt];
    if (++cashReads > 1) transactions.push({...receipt,transaction_id:'additional',amount:-20,name:'إيداع آخر'});
    return Response.json({total_transactions:transactions.length,transactions});
  }
  if (url.href === 'https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation/invoices/reporting/single')
    return Response.json({validationResults:{status:'PASS',errorMessages:[]},reportingStatus:'REPORTED'});
  throw Error('Unexpected external request in isolated test');
};
