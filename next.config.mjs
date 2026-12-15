const config = {
  poweredByHeader: false,
  serverExternalPackages: ['pg', 'exceljs', 'playwright-core', 'nodemailer'],
  async headers() {
    return [{ source: '/:path*', headers: [
      {key:'X-Content-Type-Options',value:'nosniff'},
      {key:'Referrer-Policy',value:'same-origin'},
      {key:'X-Frame-Options',value:'DENY'}
    ] }];
  }
};
export default config;
