const realFetch=globalThis.fetch;
globalThis.fetch=async (input,options)=>{
  const url=new URL(input.url ?? input);
  if (!url.pathname.startsWith('/api/resource/')) return realFetch(input,options);
  if (url.origin!=='http://127.0.0.1:8080' || options.method!=='GET' ||
     options.headers.Authorization!=='token integration-key:private-secret') return new Response(null,{status:403});
  const data={
    'Custom Field':[{name:'Sales Order-custom_file',dt:'Sales Order',fieldname:'custom_file',
      label:'شهادة الجودة',fieldtype:'Attach'}],
    'Property Setter':[],
    'Custom DocPerm':[{name:'access',role:'Accounts User',parent:'Sales Order',read:1,write:0,permlevel:0}],
  }[decodeURIComponent(url.pathname.split('/')[3])];
  return Response.json({data});
};
