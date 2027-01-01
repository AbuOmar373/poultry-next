// Preloaded only in the browser fixture's disposable server. Do not forward
// unrecognised requests to a live provider, including error cases.
const originalFetch=globalThis.fetch;
const shipment={id:'shp_ui',mode:'test'};
const rate={id:'rate_ups',carrier:'UPS',service:'Ground',shipment_id:shipment.id,rate:'10.99',currency:'USD',delivery_days:2};
const booked={...shipment,tracking_code:'TRACK-1',selected_rate:rate,
  postage_label:{label_url:'https://easypost-files.s3.us-west-2.amazonaws.com/files/postage_label/ui.png'},
  tracker:{tracking_code:'TRACK-1',status:'unknown',public_url:'https://track.easypost.com/ui'}};
const parts=['shp_p1','shp_p2'].map(id=>({id,mode:'test'}));
const orderRate={...rate,id:'rate_both',shipment_id:'shp_p1',rate:'42.35',service:'Express'};
const order={id:'order_boxes',mode:'test',rates:[orderRate],shipments:parts};
const purchased=parts.map(({id},i)=>({...booked,id,tracking_code:'BOX-'+(i+1),
  tracker:{shipment_id:id,status:'pre_transit',public_url:'https://track.easypost.com/'+id},
  selected_rate:{...orderRate,id:'rate_box'+i,shipment_id:id},
  postage_label:{label_url:'https://easypost-files.s3.us-west-2.amazonaws.com/files/postage_label/'+id+'.png'}}));
let stage='';
let pickup;
globalThis.fetch=async(input,options)=>{
  const url=new URL(input instanceof Request?input.url:input);
  if (['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return originalFetch(input,options);
  if (url.origin!=='https://api.easypost.com') throw Error('Unexpected external request');
  const path='/v2/shipments';
  if (url.pathname===path && options.method==='GET' && url.searchParams.get('page_size')==='1')
    return Response.json({shipments:[]});
  const body=options.body && JSON.parse(options.body);
  if (!stage && url.pathname==='/v2/orders' && options.method==='POST' &&
      body.order?.to_address.country==='CA' && body.order.shipments?.length===2 &&
      body.order.shipments.every(p=>p.customs_info?.customs_certify && p.customs_info.customs_items[0].quantity===1)) {
    stage='order';
    return Response.json(order);
  }
  if (stage==='order' && url.pathname==='/v2/orders/order_boxes/buy' && options.method==='POST' &&
      body?.carrier==='UPS' && body?.service==='Express') {
    stage='bought';
    return Response.json({...order,shipments:[...purchased].reverse()});
  }
  if (stage==='bought' && url.pathname==='/v2/shipments/shp_p2/refund' && options.method==='POST') {
    stage='returned';
    return Response.json({...purchased[1],refund_status:'refunded'});
  }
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
    return Response.json({...booked,tracker:{...booked.tracker,id:'trk_ui',status:'pre_transit',
      est_delivery_date:'2027-04-03T19:00:00Z',updated_at:'2027-04-01T09:00:00Z',
      tracking_details:[{datetime:'2027-04-01T08:32:00Z',status:'pre_transit',message:'Label ready',
        tracking_location:{city:'Oakland',state:'CA',country:'US'}}]}});
  }
  if (stage==='booked' && url.pathname==='/v2/pickups' && options.method==='POST') {
    const p=body?.pickup;
    if (p?.shipment===shipment.id && p.address?.street1==='1 First Rd' && p.is_account_address===true &&
        p.instructions==='Front desk' && Date.parse(p.max_datetime)-Date.parse(p.min_datetime)===10800000) {
      pickup={id:'pickup_ui',mode:'test',status:'unknown',confirmation:null,shipment_id:shipment.id,
        min_datetime:p.min_datetime,max_datetime:p.max_datetime,pickup_rates:['Standard','Rush'].map((service,i)=>({
          id:'pickuprate_'+service.toLowerCase(),mode:'test',pickup_id:'pickup_ui',
          carrier:'UPS',service,currency:'USD',rate:i?'7.25':'4.50',
        }))};
      return Response.json(pickup);
    }
  }
  if (stage==='booked' && pickup && url.pathname==='/v2/pickups/pickup_ui/buy' && options.method==='POST' &&
      pickup.status==='unknown' && body?.carrier==='UPS' && body.service==='Standard') {
    pickup={...pickup,status:'scheduled',confirmation:'UPS-CONF-2048'};
    return Response.json(pickup);
  }
  if (stage==='booked' && pickup && url.pathname==='/v2/pickups/pickup_ui' && options.method==='GET')
    return Response.json(pickup);
  if (stage==='booked' && pickup?.status==='scheduled' && url.pathname==='/v2/pickups/pickup_ui/cancel' && options.method==='POST') {
    pickup={...pickup,status:'canceled'};
    return Response.json(pickup);
  }
  if (stage==='synced' && url.pathname===path+'/shp_ui/refund' && options.method==='POST') {
    stage='refunded';
    return Response.json({...booked,refund_status:'refunded'});
  }
  return Response.json({error:'Unexpected shipping request'},{status:422});
};
