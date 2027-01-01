// Preloaded only in the browser fixture's disposable server. Do not forward
// unrecognised requests to a live provider, including error cases.
const originalFetch=globalThis.fetch;
const shipment={id:'shp_ui',mode:'test'};
const rate={id:'rate_ups',carrier:'UPS',service:'Ground',shipment_id:shipment.id,rate:'10.99',currency:'USD',delivery_days:2};
const booked={...shipment,tracking_code:'TRACK-1',selected_rate:rate,
  postage_label:{label_url:'https://easypost-files.s3.us-west-2.amazonaws.com/files/postage_label/ui.png'},
  tracker:{tracking_code:'TRACK-1',status:'unknown',public_url:'https://track.easypost.com/ui'}};
let stage='';
globalThis.fetch=async(input,options)=>{
  const url=new URL(input instanceof Request?input.url:input);
  if (['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return originalFetch(input,options);
  if (url.origin!=='https://api.easypost.com') throw Error('Unexpected external request');
  const path='/v2/shipments';
  const body=options.body && JSON.parse(options.body);
  if (!stage && url.pathname===path && options.method==='POST' &&
      body?.shipment?.from_address?.country==='US' && body.shipment.to_address?.zip==='94103' &&
      body.shipment.parcel?.length===10) {
    stage='quoted';
    return Response.json({...shipment,rates:[{...rate,id:'rate_other',carrier:'FedEx',rate:'15.50'},rate]});
  }
  if (stage==='quoted' && url.pathname===path+'/shp_ui/buy' && options.method==='POST' && body?.rate?.id===rate.id) {
    stage='booked';
    return Response.json(booked);
  }
  if (stage==='booked' && url.pathname===path+'/shp_ui' && options.method==='GET') {
    stage='synced';
    return Response.json({...booked,tracker:{...booked.tracker,status:'pre_transit'}});
  }
  if (stage==='synced' && url.pathname===path+'/shp_ui/refund' && options.method==='POST') {
    stage='refunded';
    return Response.json({...booked,refund_status:'refunded'});
  }
  return Response.json({error:'Unexpected shipping request'},{status:422});
};
